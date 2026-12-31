package app.carrete.android

import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.ConnectivityManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.util.Log
import androidx.core.app.NotificationCompat
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.ForegroundInfo
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.File
import java.util.concurrent.TimeUnit

/**
 * Cola de subida en segundo plano: WorkManager + servicio en primer plano. Sigue con la pantalla
 * apagada, sobrevive a reinicios, reintenta con espera creciente y reanuda por trozos. Los vídeos
 * esperan a una red sin límite de datos si así está configurado (por defecto, sí).
 *
 * Desde Android 12, un reintento que arranca con la app cerrada no puede abrir el servicio en primer
 * plano (``ForegroundServiceStartNotAllowedException``). Antes eso tumbaba el trabajo y la cola no
 * seguía hasta volver a abrir la app; ahora sigue como trabajo normal en segundo plano. Si el sistema
 * lo para al rato, WorkManager lo vuelve a lanzar y la subida tus continúa donde iba. Además,
 * [ResumeWorker] mira cada 15 minutos si quedó algo pendiente.
 */
class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val settings = AppSettings(context)
    private val notifications = context.getSystemService(NotificationManager::class.java)

    // De una en una: la cola normal y la que espera al wifi podrían coincidir y subir lo mismo a la vez.
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        running.withLock {
            try {
                work()
            } finally {
                progress = null
            }
        }
    }

    private suspend fun work(): Result {
        val server = settings.server ?: return Result.failure()
        val token = settings.token ?: return Result.failure()
        val store = queueStore(applicationContext)
        val metered = applicationContext.getSystemService(ConnectivityManager::class.java).isActiveNetworkMetered
        // Sin permiso para ver la galería, lo suyo espera en la cola a que vuelva: no se da por perdido.
        val gallery = AutoBackup(applicationContext).active()
        val items = store.pending { (!it.auto || gallery) && allowed(it, metered, settings.wifiOnlyVideos, settings.wifiOnlyBackup) }
        val waiting = { if (metered && store.pending().isNotEmpty()) enqueue(applicationContext, wifiOnly = true, policy = ExistingWorkPolicy.KEEP) }
        if (items.isEmpty()) {
            waiting()
            return Result.success()
        }
        try {
            setForeground(foreground(0, items.size, items.first().name))
        } catch (e: IllegalStateException) {
            // Arranque en segundo plano sin permiso para un servicio en primer plano (Android 12+): se
            // sube igual; el aviso de progreso sigue saliendo como notificación normal.
            Log.i(TAG, "Subida en segundo plano sin servicio en primer plano: ${e.javaClass.simpleName}")
        }
        val uploader = Uploader(CarreteApi(server, token), TusClient(server, token), store) { item ->
            if (Source.isContentUri(item.file)) UriSource(applicationContext, Uri.parse(item.file)) else FileSource(File(item.file))
        }
        var retry = false
        // Android descarta las notificaciones de una app que pasa de ~5 por segundo, y entre las descartadas
        // podía caer el resumen final. Con muchas fotos pequeñas, el progreso se actualiza una vez por segundo.
        var lastProgress = 0L
        for ((index, item) in items.withIndex()) {
            if (isStopped) return Result.retry() // el sistema lo para: WorkManager lo relanza
            if (item.auto && settings.backupSpace == null) continue // se ha apagado mientras tanto
            progress = Progress(index, items.size, item.name)
            try {
                uploader.upload(item) { sent ->
                    val now = SystemClock.elapsedRealtime()
                    if (now - lastProgress >= PROGRESS_EVERY_MS) {
                        lastProgress = now
                        val fraction = if (item.size > 0) sent.toDouble() / item.size else 1.0
                        notifications.notify(PROGRESS_ID, progressNotice(index + fraction, items.size, item.name))
                    }
                }
            } catch (e: ApiException) {
                if (e.status == 401) { // el dispositivo se revocó: sin volver a entrar no sube nada
                    askToSignIn()
                    return Result.failure()
                }
                retry = true
            } catch (e: NoSpaceAccessException) {
                AutoBackup(applicationContext).turnOff()
                notice(R.string.backup_stopped_title, R.string.backup_stopped_text, MainActivity.BACKUP_PATH, STOPPED_ID)
            } catch (e: java.io.IOException) {
                retry = true // red caída: se reintenta con la red de vuelta
            } catch (e: SecurityException) {
                // Se perdió el permiso sobre el original (carpeta quitada, app reinstalada): no volverá.
                Log.w(TAG, "Sin permiso para leer ${item.name}", e)
                store.finish(item, QueueItem.FAILED, "Sin permiso para leer el fichero")
            } catch (e: kotlinx.coroutines.CancellationException) {
                throw e
            } catch (e: RuntimeException) {
                // Un fallo inesperado con un elemento no debe parar los demás ni la cola entera.
                Log.w(TAG, "Fallo al subir ${item.name}", e)
                retry = true
            }
        }
        if (retry) return Result.retry()
        waiting()
        finishBatches(store, CarreteApi(server, token))
        AutoBackup(applicationContext).kick() // la copia automática entra por tandas: a por la siguiente
        return Result.success()
    }

    /** Antes la cola se paraba sin decir nada. */
    private fun askToSignIn() {
        if (settings.loginNotified) return
        settings.loginNotified = true
        notice(R.string.login_needed_title, R.string.login_needed_text, "/", LOGIN_ID)
    }

    private fun notice(title: Int, text: Int, path: String, id: Int) {
        ensureChannel(applicationContext)
        notifications.notify(
            id,
            builder().setContentTitle(applicationContext.getString(title)).setContentText(applicationContext.getString(text))
                .setContentIntent(opens(path)).setAutoCancel(true).build(),
        )
    }

    private fun builder() = NotificationCompat.Builder(applicationContext, CHANNEL).setSmallIcon(R.drawable.ic_notification)

    /** Tocar el aviso abre Carrete en esa pantalla. */
    private fun opens(path: String): PendingIntent = PendingIntent.getActivity(
        applicationContext,
        path.hashCode(),
        Intent(applicationContext, MainActivity::class.java).putExtra(MainActivity.EXTRA_PATH, path)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP),
        PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
    )

    /** Suelta el permiso persistente de las carpetas que ya no tienen nada pendiente. */
    private fun releaseFolders(group: List<QueueItem>, store: QueueStore) {
        val stillUsed = store.pending().mapNotNull { it.tree }.toSet()
        for (tree in group.mapNotNull { it.tree }.toSet() - stillUsed) {
            try {
                applicationContext.contentResolver.releasePersistableUriPermission(Uri.parse(tree), Intent.FLAG_GRANT_READ_URI_PERMISSION)
            } catch (e: SecurityException) {
                // Ya no lo teníamos.
            }
        }
    }

    /** Resumen final: «58 subidas, 12 ya estaban, 0 errores». */
    private fun finishBatches(store: QueueStore, api: CarreteApi) {
        val finished = store.all().groupBy { it.batch }.filterValues { g -> g.none { it.status == QueueItem.PENDING } }
        for ((batch, group) in finished) {
            releaseFolders(group, store)
            val summary = store.summary(batch)
            try {
                api.summary(group.first().spaceId, summary.uploaded, summary.duplicates, summary.failed)
            } catch (e: Exception) {
                // El resumen de auditoría no es imprescindible.
            }
            val text = applicationContext.getString(R.string.upload_summary, summary.uploaded, summary.duplicates, summary.failed)
            Log.i(TAG, "Lote terminado: $text")
            notifications.cancel(PROGRESS_ID)
            // Lo que se sube solo no necesita aviso, salvo que algo falle.
            if (group.all { it.auto } && summary.failed == 0) continue
            notifications.notify(
                SUMMARY_ID,
                builder()
                    .setContentTitle(applicationContext.getString(R.string.upload_done_title))
                    .setContentText(text)
                    .setContentIntent(opens(if (summary.failed > 0) "/subir" else resultPath(group)))
                    .setAutoCancel(true)
                    .build(),
            )
        }
        store.forgetFinished()
    }

    private fun progressNotice(done: Double, total: Int, name: String) =
        builder()
            .setContentIntent(opens("/subir"))
            .setContentTitle(applicationContext.getString(R.string.uploading_title, done.toInt().coerceAtMost(total - 1) + 1, total))
            .setContentText(name)
            .setProgress(1000, (done / total * 1000).toInt(), false)
            .setOngoing(true)
            .setOnlyAlertOnce(true)
            .build()

    private fun foreground(done: Int, total: Int, name: String): ForegroundInfo {
        ensureChannel(applicationContext)
        val notification = progressNotice(done.toDouble(), total, name)
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            ForegroundInfo(PROGRESS_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            ForegroundInfo(PROGRESS_ID, notification)
        }
    }

    companion object {
        private const val TAG = "CarreteUpload"
        const val CHANNEL = "subidas"
        const val WORK = "subidas"
        private const val PROGRESS_ID = 1
        private const val SUMMARY_ID = 2
        const val LOGIN_ID = 3
        private const val STOPPED_ID = 4
        private const val PROGRESS_EVERY_MS = 1000L

        private val running = Mutex()

        data class Progress(val done: Int, val total: Int, val name: String)

        /** Lo que se está subiendo ahora mismo, para enseñarlo en la app. */
        @Volatile
        var progress: Progress? = null
            private set

        /** Con datos móviles esperan los vídeos y la copia automática, si así está puesto. */
        fun allowed(item: QueueItem, metered: Boolean, wifiOnlyVideos: Boolean, wifiOnlyBackup: Boolean): Boolean =
            !metered || !((item.isVideo && wifiOnlyVideos) || (item.auto && wifiOnlyBackup))

        /** Dónde se ve lo subido: en su álbum, en la lista si son varios o, sin álbum, en Revisar. */
        fun resultPath(group: List<QueueItem>): String {
            val albums = group.map { it.albumId }.distinct()
            return when {
                null in albums -> "/revisar"
                albums.size == 1 -> "/albumes/${albums.first()}"
                else -> "/albumes"
            }
        }

        fun queueStore(context: Context) = QueueStore(File(context.filesDir, "cola"))

        fun ensureChannel(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            manager.createNotificationChannel(
                NotificationChannel(CHANNEL, context.getString(R.string.channel_uploads), NotificationManager.IMPORTANCE_LOW),
            )
        }

        fun enqueue(context: Context, wifiOnly: Boolean = false, policy: ExistingWorkPolicy = ExistingWorkPolicy.APPEND_OR_REPLACE) {
            val constraints = Constraints.Builder()
                .setRequiredNetworkType(if (wifiOnly) NetworkType.UNMETERED else NetworkType.CONNECTED)
                .build()
            val request = OneTimeWorkRequestBuilder<UploadWorker>()
                .setConstraints(constraints)
                // Si el servidor no responde: 30 s, 1 min, 2 min… hasta 5 h; ResumeWorker acorta las esperas largas.
                .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
                .build()
            WorkManager.getInstance(context).enqueueUniqueWork(if (wifiOnly) "$WORK-wifi" else WORK, policy, request)
        }
    }
}
