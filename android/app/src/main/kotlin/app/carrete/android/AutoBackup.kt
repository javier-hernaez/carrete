package app.carrete.android

import android.Manifest
import android.content.ContentUris
import android.content.Context
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.util.Log
import androidx.work.Constraints
import androidx.work.CoroutineWorker
import androidx.work.ExistingWorkPolicy
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import java.util.UUID
import java.util.concurrent.TimeUnit

/** Cuánto de la galería deja ver Android a la app. «SOME» (Android 14): solo las fotos que se eligieron. */
enum class GalleryAccess { ALL, SOME, NONE }

data class GalleryFolder(val id: String, val name: String, val count: Int) {
    /** Como se le llama a la persona, y al álbum que salga de ella. */
    val label: String get() = if (name == Gallery.CAMERA) "Cámara" else name
}

data class GalleryItem(
    val id: Long,
    val name: String,
    val size: Long,
    val mtimeMs: Long?,
    val addedSec: Long,
    val folderId: String,
    val folderName: String,
    val isVideo: Boolean,
)

/** Lectura de la galería del móvil (MediaStore). No abre ninguna foto: solo su ficha. */
object Gallery {
    fun permissions(): Array<String> = when {
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE -> arrayOf(
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VIDEO,
            Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED,
            Manifest.permission.ACCESS_MEDIA_LOCATION,
        )
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ->
            arrayOf(Manifest.permission.READ_MEDIA_IMAGES, Manifest.permission.READ_MEDIA_VIDEO, Manifest.permission.ACCESS_MEDIA_LOCATION)
        Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q ->
            arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.ACCESS_MEDIA_LOCATION)
        else -> arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE)
    }

    fun access(context: Context): GalleryAccess {
        fun granted(name: String) = context.checkSelfPermission(name) == PackageManager.PERMISSION_GRANTED
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) {
            return if (granted(Manifest.permission.READ_EXTERNAL_STORAGE)) GalleryAccess.ALL else GalleryAccess.NONE
        }
        if (granted(Manifest.permission.READ_MEDIA_IMAGES) && granted(Manifest.permission.READ_MEDIA_VIDEO)) return GalleryAccess.ALL
        val some = Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE &&
            granted(Manifest.permission.READ_MEDIA_VISUAL_USER_SELECTED)
        return if (some) GalleryAccess.SOME else GalleryAccess.NONE
    }

    /** Fotos y vídeos, de lo más nuevo a lo más antiguo. */
    fun items(context: Context, folders: Set<String>? = null, sinceSec: Long = 0): List<GalleryItem> {
        val columns = arrayOf(
            MediaStore.MediaColumns._ID,
            MediaStore.MediaColumns.DISPLAY_NAME,
            MediaStore.MediaColumns.SIZE,
            MediaStore.MediaColumns.DATE_MODIFIED,
            MediaStore.MediaColumns.DATE_ADDED,
            MediaStore.Files.FileColumns.MEDIA_TYPE,
            // En las constantes públicas desde Android 10, pero la columna existe desde siempre.
            "bucket_id",
            "bucket_display_name",
        )
        val types = "${MediaStore.Files.FileColumns.MEDIA_TYPE} IN " +
            "(${MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE}, ${MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO})"
        val out = mutableListOf<GalleryItem>()
        context.contentResolver.query(
            MediaStore.Files.getContentUri("external"),
            columns,
            "$types AND ${MediaStore.MediaColumns.DATE_ADDED} >= ?",
            arrayOf(sinceSec.toString()),
            "${MediaStore.MediaColumns.DATE_ADDED} DESC, ${MediaStore.MediaColumns._ID} DESC",
        )?.use { c ->
            while (c.moveToNext()) {
                val folder = c.getString(6) ?: continue
                if (folders != null && folder !in folders) continue
                out += GalleryItem(
                    id = c.getLong(0),
                    name = c.getString(1) ?: continue,
                    size = c.getLong(2),
                    mtimeMs = c.getLong(3).takeIf { it > 0 }?.times(1000),
                    addedSec = c.getLong(4),
                    folderId = folder,
                    folderName = c.getString(7).orEmpty(),
                    isVideo = c.getInt(5) == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO,
                )
            }
        }
        return out
    }

    fun folders(context: Context): List<GalleryFolder> = group(items(context))

    /** Las carpetas con más fotos, primero; la de la cámara, siempre arriba. */
    fun group(items: List<GalleryItem>): List<GalleryFolder> = items.groupBy { it.folderId }
        .map { (id, group) -> GalleryFolder(id, group.first().folderName.ifEmpty { "Sin carpeta" }, group.size) }
        .sortedWith(compareByDescending<GalleryFolder> { it.name == CAMERA }.thenByDescending { it.count })

    fun uri(item: GalleryItem): Uri = ContentUris.withAppendedId(
        if (item.isVideo) MediaStore.Video.Media.EXTERNAL_CONTENT_URI else MediaStore.Images.Media.EXTERNAL_CONTENT_URI,
        item.id,
    )

    const val CAMERA = "Camera"
}

/**
 * Qué fotos de la galería ya han entrado en la cola: un número por línea. Si Android rehace su índice
 * los números cambian ([generation]): se olvida todo y se vuelve a mirar. No se sube nada dos veces,
 * porque antes de subir se comprueba la huella en el servidor.
 */
class SeenStore(private val file: File) {
    fun load(generation: String): MutableSet<Long> {
        val lines = if (file.exists()) file.readLines() else emptyList()
        if (lines.firstOrNull() != generation) {
            file.parentFile?.mkdirs()
            file.writeText("$generation\n")
            return mutableSetOf()
        }
        return lines.drop(1).mapNotNullTo(mutableSetOf()) { it.toLongOrNull() }
    }

    fun add(ids: List<Long>) {
        if (ids.isNotEmpty()) file.appendText(ids.joinToString("") { "$it\n" })
    }

    fun clear() {
        file.delete()
    }
}

/**
 * Copia automática: lo que aparece en las carpetas elegidas de la galería entra solo en la cola de
 * subida. No copia nada en el móvil y nunca borra ni cambia los originales.
 */
class AutoBackup(private val context: Context) {
    private val settings = AppSettings(context)
    private val seen = SeenStore(File(context.filesDir, "copia/vistas.txt"))

    private fun candidates(): List<GalleryItem> {
        val done = seen.load(MediaStore.getVersion(context))
        return Gallery.items(context, settings.backupFolders, settings.backupSince).filter { it.id !in done }
    }

    /** Lo que falta por entrar en la cola. */
    fun left(): Int = if (active()) synchronized(LOCK) { candidates().size } else 0

    fun active(): Boolean = settings.configured && settings.backupSpace != null && Gallery.access(context) == GalleryAccess.ALL

    /** Mete en la cola lo nuevo, por tandas: una galería de miles de fotos no la llena de golpe. */
    fun scan(): Int = synchronized(LOCK) {
        if (!active()) return 0
        val space = settings.backupSpace ?: return 0
        val store = UploadWorker.queueStore(context)
        val room = BATCH - store.pending().count { it.auto }
        if (room <= 0) return 0
        val batch = UUID.randomUUID().toString()
        val items = try {
            candidates().take(room)
        } catch (e: RuntimeException) {
            Log.w(TAG, "No se pudo leer la galería", e)
            return 0
        }
        for (item in items) {
            store.addReference(
                Gallery.uri(item).toString(), item.name, item.size, item.mtimeMs, space, null, item.isVideo, batch,
                tree = null, auto = true,
            )
        }
        seen.add(items.map { it.id })
        if (items.isNotEmpty()) Log.i(TAG, "Copia automática: ${items.size} en cola")
        return items.size
    }

    fun turnOn(spaceId: String, folders: Set<String>, includeOld: Boolean) {
        synchronized(LOCK) {
            // Al ampliar (otra carpeta, también lo antiguo) lo ya visto se conserva: no se repite.
            if (settings.backupSpace != null && settings.backupSpace != spaceId) {
                seen.clear()
                UploadWorker.queueStore(context).dropAuto() // iban al espacio de antes
            }
            val now = System.currentTimeMillis() / 1000
            settings.backupSince = when {
                includeOld -> 0
                settings.backupSpace == null || settings.backupSince == 0L -> now
                else -> settings.backupSince
            }
            settings.backupFolders = folders
            settings.backupSpace = spaceId
        }
        BackupWorker.arm(context)
        kick()
    }

    fun turnOff() {
        synchronized(LOCK) {
            settings.backupSpace = null
            seen.clear()
            UploadWorker.queueStore(context).dropAuto()
        }
        WorkManager.getInstance(context).cancelUniqueWork(BackupWorker.NAME)
    }

    fun kick() {
        if (scan() > 0) UploadWorker.enqueue(context)
    }

    companion object {
        private const val TAG = "CarreteCopia"
        private const val BATCH = 300
        private val LOCK = Any()
    }
}

/** Se despierta cuando la galería cambia (una foto nueva) y mete lo nuevo en la cola, sin abrir la app. */
class BackupWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val backup = AutoBackup(applicationContext)
        if (AppSettings(applicationContext).backupSpace == null) return@withContext Result.success()
        backup.kick()
        arm(applicationContext, ExistingWorkPolicy.APPEND_OR_REPLACE) // cada aviso de la galería vale para una vez
        Result.success()
    }

    companion object {
        const val NAME = "copia-automatica"

        fun arm(context: Context, policy: ExistingWorkPolicy = ExistingWorkPolicy.KEEP) {
            val constraints = Constraints.Builder()
                .addContentUriTrigger(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, true)
                .addContentUriTrigger(MediaStore.Video.Media.EXTERNAL_CONTENT_URI, true)
                // Una ráfaga de fotos cuenta como un aviso.
                .setTriggerContentUpdateDelay(15, TimeUnit.SECONDS)
                .setTriggerContentMaxDelay(5, TimeUnit.MINUTES)
                .build()
            WorkManager.getInstance(context)
                .enqueueUniqueWork(NAME, policy, OneTimeWorkRequestBuilder<BackupWorker>().setConstraints(constraints).build())
        }
    }
}
