package app.carrete.android

import android.content.Context
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingPeriodicWorkPolicy
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.PeriodicWorkRequestBuilder
import androidx.work.WorkInfo
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.util.concurrent.TimeUnit

/**
 * Vigilante de la cola: cada 15 minutos, con red, mira si queda algo por subir y, si la cola no está
 * subiendo ya, la lanza en ese momento. Cubre lo que el reintento normal deja esperando demasiado
 * (tras horas sin servidor la espera llega a 5 h) y cualquier caso en que el trabajo se quedara parado.
 * No hace falta abrir la app: WorkManager lo programa de nuevo aunque se reinicie el móvil.
 */
class ResumeWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val settings = AppSettings(applicationContext)
        if (!settings.configured) return@withContext Result.success()
        // La galería avisa de lo nuevo (BackupWorker), pero el aviso se puede perder: aquí se vuelve a mirar.
        if (settings.backupSpace != null) {
            AutoBackup(applicationContext).scan()
            BackupWorker.arm(applicationContext)
        }
        val pending = UploadWorker.queueStore(applicationContext).pending().size
        val states = WorkManager.getInstance(applicationContext).getWorkInfosForUniqueWork(UploadWorker.WORK).get().map { it.state }
        if (shouldKick(pending, states)) {
            Log.i("CarreteUpload", "Quedan $pending por subir: se reanuda la cola")
            UploadWorker.enqueue(applicationContext, policy = ExistingWorkPolicy.REPLACE)
        }
        Result.success()
    }

    companion object {
        private const val NAME = "subidas-vigilante"

        /** Hay algo pendiente y nada subiendo ahora mismo (lo que espere un reintento se adelanta). */
        fun shouldKick(pending: Int, states: List<WorkInfo.State>): Boolean =
            pending > 0 && WorkInfo.State.RUNNING !in states

        fun schedule(context: Context) {
            val request = PeriodicWorkRequestBuilder<ResumeWorker>(15, TimeUnit.MINUTES)
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .build()
            WorkManager.getInstance(context).enqueueUniquePeriodicWork(NAME, ExistingPeriodicWorkPolicy.KEEP, request)
        }
    }
}
