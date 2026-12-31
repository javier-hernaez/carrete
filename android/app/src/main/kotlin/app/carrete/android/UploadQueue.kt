package app.carrete.android

import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.InputStream
import java.security.MessageDigest
import java.util.UUID

/**
 * Elemento de la cola. ``file`` es una copia en el almacenamiento privado de la app o, si viene de
 * una carpeta elegida, la URI ``content://`` del original (``tree`` es entonces la carpeta, con permiso
 * persistente que se suelta al terminar).
 */
data class QueueItem(
    val id: String,
    val file: String,
    val name: String,
    val size: Long,
    val mtimeMs: Long?,
    val spaceId: String,
    val albumId: String?,
    val isVideo: Boolean,
    val status: String = PENDING,
    val sha256: String? = null,
    val uploadUrl: String? = null,
    val error: String? = null,
    val batch: String,
    val tree: String? = null,
    /** Entró sola por la copia automática (no la eligió nadie en ese momento). */
    val auto: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("id", id).put("file", file).put("name", name).put("size", size).put("mtime", mtimeMs ?: JSONObject.NULL)
        .put("space", spaceId).put("album", albumId ?: JSONObject.NULL).put("video", isVideo).put("status", status)
        .put("sha256", sha256 ?: JSONObject.NULL).put("upload", uploadUrl ?: JSONObject.NULL).put("error", error ?: JSONObject.NULL)
        .put("batch", batch).put("tree", tree ?: JSONObject.NULL).put("auto", auto)

    companion object {
        const val PENDING = "pending"
        const val DONE = "done"
        const val DUPLICATE = "duplicate"
        const val FAILED = "failed"

        fun fromJson(o: JSONObject) = QueueItem(
            id = o.getString("id"), file = o.getString("file"), name = o.getString("name"), size = o.getLong("size"),
            mtimeMs = if (o.isNull("mtime")) null else o.getLong("mtime"), spaceId = o.getString("space"),
            albumId = if (o.isNull("album")) null else o.getString("album"), isVideo = o.getBoolean("video"),
            status = o.getString("status"), sha256 = if (o.isNull("sha256")) null else o.getString("sha256"),
            uploadUrl = if (o.isNull("upload")) null else o.getString("upload"),
            error = if (o.isNull("error")) null else o.getString("error"), batch = o.getString("batch"),
            tree = if (!o.has("tree") || o.isNull("tree")) null else o.getString("tree"),
            auto = o.optBoolean("auto", false),
        )
    }
}

/**
 * Cola de subida persistente en disco: sobrevive a reinicios del móvil y a que el sistema mate la app.
 * Un fichero JSON por elemento; el contenido, copiado al almacenamiento privado.
 */
class QueueStore(private val root: File) {
    private val items = File(root, "items").apply { mkdirs() }
    private val files = File(root, "files").apply { mkdirs() }

    @Synchronized
    fun add(input: InputStream, name: String, size: Long, mtimeMs: Long?, spaceId: String, albumId: String?, isVideo: Boolean, batch: String): QueueItem {
        val id = UUID.randomUUID().toString()
        val target = File(files, id)
        try {
            input.use { src -> target.outputStream().use { src.copyTo(it, 64 * 1024) } }
        } catch (e: java.io.IOException) {
            target.delete() // móvil lleno o lectura cortada: que no se quede media copia ocupando
            throw e
        }
        val item = QueueItem(id, target.absolutePath, name, if (size > 0) size else target.length(), mtimeMs, spaceId, albumId, isVideo, batch = batch)
        save(item)
        return item
    }

    /** Un original de una carpeta elegida o de la galería: no se copia, se lee al subir. */
    @Synchronized
    fun addReference(uri: String, name: String, size: Long, mtimeMs: Long?, spaceId: String, albumId: String?, isVideo: Boolean, batch: String, tree: String?, auto: Boolean = false): QueueItem {
        val item = QueueItem(UUID.randomUUID().toString(), uri, name, size, mtimeMs, spaceId, albumId, isVideo, batch = batch, tree = tree, auto = auto)
        save(item)
        return item
    }

    @Synchronized
    fun save(item: QueueItem) {
        val tmp = File(items, "${item.id}.tmp")
        tmp.writeText(item.toJson().toString())
        tmp.renameTo(File(items, "${item.id}.json"))
    }

    @Synchronized
    fun all(): List<QueueItem> = (items.listFiles { f -> f.name.endsWith(".json") } ?: emptyArray())
        .mapNotNull { f -> try { QueueItem.fromJson(JSONObject(f.readText())) } catch (e: Exception) { null } }
        .sortedBy { it.id }

    fun pending(allowed: (QueueItem) -> Boolean = { true }): List<QueueItem> = all().filter { it.status == QueueItem.PENDING && allowed(it) }

    /** Fuera de la cola sin dejar rastro (p. ej. una foto borrada del móvil antes de que le tocara). */
    @Synchronized
    fun forget(item: QueueItem) {
        if (!Source.isContentUri(item.file)) File(item.file).delete()
        File(items, "${item.id}.json").delete()
    }

    /** Al apagar la copia automática, lo suyo que aún no ha subido se queda sin subir. */
    fun dropAuto() = pending { it.auto }.forEach(::forget)

    /** Terminado: se borra la copia temporal del fichero, se conserva el registro para el resumen. */
    @Synchronized
    fun finish(item: QueueItem, status: String, error: String? = null) {
        if (!Source.isContentUri(item.file)) File(item.file).delete()
        save(item.copy(status = status, error = error))
    }

    data class Summary(val uploaded: Int, val duplicates: Int, val failed: Int, val pending: Int)

    fun summary(batch: String? = null): Summary {
        val list = all().filter { batch == null || it.batch == batch }
        return Summary(
            list.count { it.status == QueueItem.DONE }, list.count { it.status == QueueItem.DUPLICATE },
            list.count { it.status == QueueItem.FAILED }, list.count { it.status == QueueItem.PENDING },
        )
    }

    /** Borra los registros de lotes ya terminados. De los que fallaron se guarda el motivo, para enseñarlo. */
    @Synchronized
    fun forgetFinished() {
        val finished = all().groupBy { it.batch }.filterValues { group -> group.none { it.status == QueueItem.PENDING } }.values.flatten()
        val failed = finished.filter { it.status == QueueItem.FAILED }.map { Failure(it.name, it.error ?: "Error en la subida") }
        if (failed.isNotEmpty()) writeFailures((failed + failures()).take(MAX_FAILURES))
        finished.forEach { File(items, "${it.id}.json").delete() }
    }

    data class Failure(val name: String, val error: String)

    fun failures(): List<Failure> = try {
        val list = JSONArray(failuresFile.readText())
        (0 until list.length()).map { i -> list.getJSONObject(i).let { Failure(it.getString("name"), it.getString("error")) } }
    } catch (e: Exception) {
        emptyList() // aún no hay ninguno, o el fichero está dañado: no es imprescindible
    }

    @Synchronized
    fun clearFailures() {
        failuresFile.delete()
    }

    private val failuresFile get() = File(root, "fallos.json")

    private fun writeFailures(list: List<Failure>) {
        val json = JSONArray()
        list.forEach { json.put(JSONObject().put("name", it.name).put("error", it.error)) }
        failuresFile.writeText(json.toString())
    }

    companion object {
        private const val MAX_FAILURES = 50

        fun sha256(file: File): String = sha256(FileSource(file))

        fun sha256(source: Source): String {
            val digest = MessageDigest.getInstance("SHA-256")
            source.open().use { input ->
                val buffer = ByteArray(1024 * 1024)
                while (true) {
                    val read = input.read(buffer)
                    if (read < 0) break
                    digest.update(buffer, 0, read)
                }
            }
            return digest.digest().joinToString("") { "%02x".format(it) }
        }
    }
}

/**
 * Sube un elemento de la cola: huella → ¿ya estaba? → crear o reanudar la subida tus → trozos.
 * Devuelve el elemento actualizado. Lanza excepción si hay que reintentar más tarde (red, servidor).
 */
class Uploader(
    private val api: CarreteApi,
    private val tus: TusClient,
    private val store: QueueStore,
    private val sourceOf: (QueueItem) -> Source = { FileSource(File(it.file)) },
) {
    fun upload(item: QueueItem, onProgress: (Long) -> Unit = {}): QueueItem {
        val file = sourceOf(item)
        if (!file.exists() && item.auto) {
            store.forget(item) // la borró su dueño antes de que se subiera: no es un error
            return item.copy(status = QueueItem.DUPLICATE)
        }
        if (!file.exists()) {
            store.finish(item, QueueItem.FAILED, "El fichero ya no existe")
            return item.copy(status = QueueItem.FAILED)
        }
        var current = item
        if (current.sha256 == null) {
            current = current.copy(sha256 = QueueStore.sha256(file))
            store.save(current)
        }
        val sha = current.sha256!!
        try {
            // Con álbum no se pregunta antes: al pedir la subida, el servidor mete en él también la que ya estaba.
            if (current.uploadUrl == null && current.albumId == null && sha in api.present(current.spaceId, listOf(sha))) {
                store.finish(current, QueueItem.DUPLICATE)
                return current.copy(status = QueueItem.DUPLICATE)
            }
        } catch (e: ApiException) {
            return rejected(current, e)
        }
        var offset = 0L
        val resumed = current.uploadUrl?.let { tus.offset(it) }
        if (resumed == null) {
            val metadata = buildMap {
                put("filename", current.name)
                put("sha256", sha)
                put("space_id", current.spaceId)
                current.mtimeMs?.let { put("mtime", it.toString()) }
                current.albumId?.let { put("album_id", it) }
            }
            val location = try {
                tus.create(file.length().takeIf { it >= 0 } ?: item.size, metadata)
            } catch (e: TusClient.DuplicateException) {
                store.finish(current, QueueItem.DUPLICATE)
                return current.copy(status = QueueItem.DUPLICATE)
            } catch (e: ApiException) {
                return rejected(current, e) // p. ej. demasiado grande: antes se reintentaba para siempre
            }
            current = current.copy(uploadUrl = location)
            store.save(current)
        } else {
            offset = resumed
        }
        return try {
            val result = tus.send(current.uploadUrl!!, file, offset, onProgress = onProgress)
            val status = if (result.duplicate) QueueItem.DUPLICATE else QueueItem.DONE
            store.finish(current, status)
            current.copy(status = status)
        } catch (e: ApiException) {
            when {
                e.permanent -> return fail(current, e)
                e.status == 404 -> store.save(current.copy(uploadUrl = null)) // caducó: empezar de nuevo
                // El fichero cambió desde que se calculó su huella (una foto recién editada): de cero.
                e.status == 460 -> store.save(current.copy(uploadUrl = null, sha256 = null))
            }
            throw e
        }
    }

    /** Rechazado antes de enviar nada: definitivo o, si es pasajero, se lanza para reintentarlo. */
    private fun rejected(item: QueueItem, e: ApiException): QueueItem {
        if (e.noAccess && item.auto) throw NoSpaceAccessException()
        if (e.permanent || e.noAccess) return fail(item, e)
        throw e
    }

    private fun fail(item: QueueItem, e: ApiException): QueueItem {
        store.finish(item, QueueItem.FAILED, e.message)
        return item.copy(status = QueueItem.FAILED, error = e.message)
    }
}
