package app.carrete.android

import android.content.Context
import android.net.ConnectivityManager
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONObject

/** Lo que la web puede pedirle a la pantalla de la app. Todo corre en el hilo de la interfaz. */
interface BridgeHost {
    /** La página abierta es la de este servidor. */
    val trusted: Boolean

    fun onUi(action: () -> Unit)
    fun pickPhotos(spaceId: String, albumId: String?)
    fun pickFolder(spaceId: String, albumId: String?)
    fun uploadFolders(spaceId: String, folders: Set<String>)
    fun changeLock(on: Boolean)
    fun shareLink(title: String, url: String)
    fun shareMedia(items: List<SharedMedia>)
    fun askGallery()
    fun changeBackup(request: BackupRequest?)
    fun setBars(dark: Boolean)
    fun update()
    fun signedOut()
    fun reconnect()
}

/** Encender (o cambiar) la copia automática. ``null`` en su lugar es apagarla. */
data class BackupRequest(val spaceId: String, val folders: Set<String>, val includeOld: Boolean)

/**
 * Puente con la web («CarreteAndroid»). Es una puerta estrecha: cada llamada comprueba que la página sea
 * la del servidor y valida lo que recibe, y lo que abre la galería lo confirma la persona en una ventana
 * de la app, no de la web.
 */
class Bridge(private val context: Context, private val settings: AppSettings, private val host: BridgeHost) {
    private fun run(action: () -> Unit) = host.onUi { if (host.trusted) action() }

    @JavascriptInterface
    fun pickPhotos(spaceId: String) = run { if (isId(spaceId)) host.pickPhotos(spaceId, null) }

    @JavascriptInterface
    fun pickFolder(spaceId: String) = run { if (isId(spaceId)) host.pickFolder(spaceId, null) }

    /** Como los dos de arriba, pero directas a un álbum: ``what`` es «photos» o «folder». */
    @JavascriptInterface
    fun pickTo(what: String, spaceId: String, albumId: String) = run {
        if (isId(spaceId) && isId(albumId)) {
            when (what) {
                "photos" -> host.pickPhotos(spaceId, albumId)
                "folder" -> host.pickFolder(spaceId, albumId)
            }
        }
    }

    /** Carpetas de la galería, cada una a un álbum con su nombre: ``{"spaceId": "…", "folders": ["…"]}``. */
    @JavascriptInterface
    fun uploadFolders(json: String) = run { parseBackup(json)?.let { host.uploadFolders(it.spaceId, it.folders) } }

    @JavascriptInterface
    fun version(): Int = BuildConfig.VERSION_CODE

    /** Cuántas fotos admite el selector de una vez, para avisarlo en la web. */
    @JavascriptInterface
    fun pickLimit(): Int = PickLimit.forThisDevice()

    /** El móvil tiene bloqueo de pantalla, que es con lo que se desbloquea la app. */
    @JavascriptInterface
    fun lockAvailable(): Boolean = AppLock.available(context)

    @JavascriptInterface
    fun lockEnabled(): Boolean = settings.appLock

    /** Activarlo pide antes la huella o el PIN, para no dejar a nadie fuera de su propia app. */
    @JavascriptInterface
    fun setLock(on: Boolean) = run { host.changeLock(on) }

    @JavascriptInterface
    fun shareLink(title: String, url: String) = run { if (url.startsWith("https://")) host.shareLink(title.take(200), url) }

    /** Comparte fotos y vídeos con otra app: ``[{"id": "…", "kind": "photo"}]``. */
    @JavascriptInterface
    fun shareMedia(json: String) = run { parseShared(json).takeIf { it.isNotEmpty() }?.let(host::shareMedia) }

    /** Cómo va la cola de subida, que sigue aunque la web esté cerrada. */
    @JavascriptInterface
    fun queue(): String {
        if (!host.trusted) return "{}"
        val store = UploadWorker.queueStore(context)
        val running = UploadWorker.progress
        val out = JSONObject()
        if (running != null) {
            out.put("running", true).put("done", running.done).put("total", running.total).put("name", running.name)
        } else {
            val pending = store.pending()
            out.put("running", false).put("total", pending.size).put("waiting", if (pending.isEmpty()) JSONObject.NULL else waiting(pending))
        }
        val failures = JSONArray()
        store.failures().forEach { failures.put(JSONObject().put("name", it.name).put("error", it.error)) }
        return out.put("failures", failures).toString()
    }

    /** Por qué no está subiendo: sin red, esperando al wifi o a que toque reintentar. */
    private fun waiting(pending: List<QueueItem>): String {
        val network = context.getSystemService(ConnectivityManager::class.java)
        if (network.activeNetwork == null) return "network"
        val metered = network.isActiveNetworkMetered
        val none = pending.none { UploadWorker.allowed(it, metered, settings.wifiOnlyVideos, settings.wifiOnlyBackup) }
        return if (none) "wifi" else "retry"
    }

    /** Reintentar ya, sin esperar al siguiente intento programado. */
    @JavascriptInterface
    fun uploadNow() = run { UploadWorker.enqueue(context, policy = androidx.work.ExistingWorkPolicy.REPLACE) }

    @JavascriptInterface
    fun clearFailures() = run { UploadWorker.queueStore(context).clearFailures() }

    /** Estado de la copia automática y las carpetas de la galería (si hay permiso para verlas). */
    @JavascriptInterface
    fun backup(): String {
        if (!host.trusted) return "{}"
        val access = Gallery.access(context)
        val folders = JSONArray()
        if (access == GalleryAccess.ALL) {
            Gallery.folders(context).forEach { folders.put(JSONObject().put("id", it.id).put("name", it.name).put("count", it.count)) }
        }
        return JSONObject()
            .put("access", access.name.lowercase())
            .put("on", settings.backupSpace != null)
            .put("spaceId", settings.backupSpace ?: JSONObject.NULL)
            .put("folders", folders)
            .put("chosen", JSONArray(settings.backupFolders))
            .put("includeOld", settings.backupSpace != null && settings.backupSince == 0L)
            .put("left", AutoBackup(context).left() + UploadWorker.queueStore(context).pending { it.auto }.size)
            .put("wifiOnlyBackup", settings.wifiOnlyBackup)
            .put("wifiOnlyVideos", settings.wifiOnlyVideos)
            .toString()
    }

    @JavascriptInterface
    fun askGallery() = run { host.askGallery() }

    /** ``{"spaceId": "…", "folders": ["…"], "includeOld": false}``, o cadena vacía para apagarla. */
    @JavascriptInterface
    fun setBackup(json: String) = run {
        if (json.isEmpty()) host.changeBackup(null) else parseBackup(json)?.let { host.changeBackup(it) }
    }

    @JavascriptInterface
    fun setWifiOnly(what: String, on: Boolean) = run {
        when (what) {
            "backup" -> settings.wifiOnlyBackup = on
            "videos" -> settings.wifiOnlyVideos = on
        }
        UploadWorker.enqueue(context, policy = androidx.work.ExistingWorkPolicy.REPLACE)
    }

    /** El tema que ha quedado en la web, para que las barras del sistema vayan a juego. */
    @JavascriptInterface
    fun setDark(dark: Boolean) = run { host.setBars(dark) }

    @JavascriptInterface
    fun update() = run { host.update() }

    /** Se ha cerrado la sesión desde la web: el móvil queda desconectado y se vuelve a la entrada. */
    @JavascriptInterface
    fun signedOut() = run { host.signedOut() }

    /** La sesión web ha caducado o se ha cerrado desde otro sitio: se pide otra con la del móvil. */
    @JavascriptInterface
    fun reconnect() = run { host.reconnect() }

    companion object {
        private val ID = Regex("^[0-9a-f-]{36}$")
        private const val MAX_SHARED = 50

        fun isId(value: String) = value.matches(ID)

        fun parseShared(json: String): List<SharedMedia> = try {
            val list = JSONArray(json)
            (0 until list.length()).map { list.getJSONObject(it) }
                .map { SharedMedia(it.getString("id"), it.getString("kind") == "video") }
                .takeIf { items -> items.size <= MAX_SHARED && items.all { isId(it.id) } }.orEmpty()
        } catch (e: Exception) {
            emptyList()
        }

        fun parseBackup(json: String): BackupRequest? = try {
            val o = JSONObject(json)
            val list = o.getJSONArray("folders")
            val folders = (0 until list.length()).map { list.getString(it) }.toSet()
            BackupRequest(o.getString("spaceId"), folders, o.optBoolean("includeOld", false))
                .takeIf { isId(it.spaceId) && folders.isNotEmpty() && folders.all { f -> f.matches(Regex("^-?[0-9]{1,20}$")) } }
        } catch (e: Exception) {
            null
        }
    }
}
