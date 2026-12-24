package app.carrete.android

import android.content.ClipData
import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.Uri
import androidx.core.content.FileProvider
import java.io.File

data class SharedMedia(val id: String, val isVideo: Boolean)

/**
 * Compartir con otra app. Las fotos salen como JPEG de hasta 2048 px hechos desde la vista previa: más de lo
 * que manda WhatsApp y sin la fecha, el móvil ni la ubicación que lleva dentro el original. Los vídeos, en la
 * versión que se reproduce en Carrete.
 */
object Sharing {
    private const val DIR = "compartir"
    private const val QUALITY = 92

    fun provider(context: Context) = "${context.packageName}.ficheros"

    fun link(title: String, url: String): Intent = Intent.createChooser(
        Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_SUBJECT, title).putExtra(Intent.EXTRA_TEXT, url),
        null,
    )

    /** Lo baja (fuera del hilo de la interfaz) y prepara el menú de compartir del sistema. */
    fun media(context: Context, api: CarreteApi, items: List<SharedMedia>): Intent {
        val dir = File(context.cacheDir, DIR)
        dir.deleteRecursively() // lo de la vez anterior ya no hace falta
        dir.mkdirs()
        val uris = items.mapIndexed { i, item -> FileProvider.getUriForFile(context, provider(context), fetch(api, dir, i + 1, item)) }
        val type = when {
            items.all { it.isVideo } -> "video/mp4"
            items.none { it.isVideo } -> "image/jpeg"
            else -> "*/*"
        }
        val send = if (uris.size == 1) {
            Intent(Intent.ACTION_SEND).putExtra(Intent.EXTRA_STREAM, uris.first())
        } else {
            Intent(Intent.ACTION_SEND_MULTIPLE).putParcelableArrayListExtra(Intent.EXTRA_STREAM, ArrayList<Uri>(uris))
        }
        send.type = type
        // El permiso de lectura viaja en el ClipData: así llega también a la vista previa del menú.
        send.clipData = ClipData.newRawUri(null, uris.first()).apply { uris.drop(1).forEach { addItem(ClipData.Item(it)) } }
        send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        // Carrete también recibe fotos de otras apps: aquí solo serviría para volver a subir lo mismo.
        return Intent.createChooser(send, null)
            .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, arrayOf(ComponentName(context, ShareActivity::class.java)))
    }

    private fun fetch(api: CarreteApi, dir: File, number: Int, item: SharedMedia): File {
        if (item.isVideo) return File(dir, "carrete-$number.mp4").also { api.download("/api/v1/assets/${item.id}/video", it) }
        val preview = File(dir, "$number.webp")
        api.download("/api/v1/assets/${item.id}/preview", preview)
        val bitmap = BitmapFactory.decodeFile(preview.path) ?: throw java.io.IOException("Vista previa ilegible")
        preview.delete()
        return File(dir, "carrete-$number.jpg").also { target ->
            target.outputStream().use { bitmap.compress(Bitmap.CompressFormat.JPEG, QUALITY, it) }
            bitmap.recycle()
        }
    }
}
