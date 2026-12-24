package app.carrete.android

import android.content.Context
import android.content.Intent
import androidx.core.content.FileProvider
import java.io.File

/** Actualizar la app desde el propio servidor. Android comprueba que lleve la misma firma y pide confirmar. */
object Updater {
    private const val ASK_EVERY_MS = 24 * 60 * 60 * 1000L

    /** Se ofrece si hay una versión nueva, como mucho una vez al día. */
    fun shouldAsk(latest: Int?, current: Int, askedAt: Long, now: Long): Boolean =
        latest != null && latest > current && (now - askedAt >= ASK_EVERY_MS || now < askedAt)

    fun download(context: Context, api: CarreteApi): Intent {
        val dir = File(context.cacheDir, "app").apply { mkdirs() }
        val apk = File(dir, "carrete.apk")
        api.download("/api/v1/app/android/apk", apk)
        return Intent(Intent.ACTION_VIEW)
            .setDataAndType(FileProvider.getUriForFile(context, Sharing.provider(context), apk), "application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
}
