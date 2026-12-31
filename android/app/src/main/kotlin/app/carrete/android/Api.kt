package app.carrete.android

import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.TimeUnit

class ApiException(val status: Int, message: String, val code: String? = null) : Exception(message) {
    /**
     * El servidor lo ha rechazado y repetirlo no servirá. Sin ``code`` la respuesta no es de Carrete sino de
     * algo intermedio (el túnel, el wifi de un hotel): eso se reintenta, igual que los rechazos pasajeros.
     */
    val permanent: Boolean get() = code != null && status in 400..499 && status !in TRANSIENT

    /** Ya no se puede subir a ese espacio: se borró, te sacaron o eres lector. */
    val noAccess: Boolean get() = code != null && (status == 403 || status == 404)

    private companion object {
        // 401 y 404 tienen su propio camino; 460 es que el fichero cambió mientras se subía.
        val TRANSIENT = setOf(401, 404, 408, 409, 423, 425, 429, 460)
    }
}

/** La copia automática no puede seguir: su espacio ya no admite subidas de esta persona. */
class NoSpaceAccessException : Exception("Sin acceso al espacio")

object Http {
    val client: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(120, TimeUnit.SECONDS)
        .writeTimeout(120, TimeUnit.SECONDS)
        .build()
}

data class Space(val id: String, val name: String, val role: String)
data class AlbumRef(val id: String, val name: String)

/** Cliente mínimo de la API de Carrete con el *token* de dispositivo (Authorization: Bearer). */
class CarreteApi(private val server: String, private val token: String?, private val client: OkHttpClient = Http.client) {
    private val json = "application/json".toMediaType()

    private fun request(path: String): Request.Builder {
        val builder = Request.Builder().url(server + path).header("Accept", "application/json")
        if (token != null) builder.header("Authorization", "Bearer $token")
        return builder
    }

    private fun send(builder: Request.Builder): JSONObject? {
        client.newCall(builder.build()).execute().use { response -> return parse(response) }
    }

    private fun parse(response: Response): JSONObject? {
        val body = response.body?.string().orEmpty()
        if (!response.isSuccessful) {
            val problem = try { JSONObject(body) } catch (e: Exception) { JSONObject() }
            throw ApiException(response.code, problem.optString("detail", "Error ${response.code}"), problem.optString("code").ifEmpty { null })
        }
        return if (body.isBlank()) null else JSONObject(body)
    }

    private fun post(path: String, payload: JSONObject) = send(request(path).post(payload.toString().toRequestBody(json)))

    /** Devuelve (etapa, token). La etapa es «full», «totp» o «enroll». */
    fun deviceLogin(username: String, password: String, deviceName: String): Pair<String, String> {
        val out = post("/api/v1/auth/device/login", JSONObject().put("username", username).put("password", password).put("device_name", deviceName))!!
        return out.getString("stage") to out.getString("token")
    }

    fun verifyCode(code: String): String = post("/api/v1/auth/totp", JSONObject().put("code", code))!!.getString("stage")

    /** La respuesta de /me tal cual, para poder guardarla. */
    fun me(): JSONObject = send(request("/api/v1/me").get())!!

    fun spaces(): Pair<List<Space>, String?> = spacesOf(me())

    /** Los álbumes tal cual llegan (para poder guardarlos), o null si no se pudo. */
    fun albumsJson(spaceId: String): String? =
        client.newCall(request("/api/v1/spaces/$spaceId/albums").get().build()).execute().use { response ->
            if (response.isSuccessful) response.body?.string() else null
        }

    /** Crea un álbum y devuelve su identificador. */
    fun createAlbum(spaceId: String, name: String): String =
        post("/api/v1/spaces/$spaceId/albums", JSONObject().put("name", name))!!.getString("id")

    /** Descarga a un fichero con la sesión del dispositivo. */
    fun download(path: String, target: File) {
        client.newCall(request(path).get().build()).execute().use { response ->
            if (!response.isSuccessful) throw ApiException(response.code, "Error ${response.code}")
            target.outputStream().use { out -> response.body!!.byteStream().copyTo(out, 64 * 1024) }
        }
    }

    /** Canjea el código por la cookie de sesión de la web: las cabeceras Set-Cookie que hay que guardar. */
    fun webSession(): List<String> {
        val code = webCode()
        val once = client.newBuilder().followRedirects(false).build()
        val url = "$server/api/v1/auth/device/web?code=${java.net.URLEncoder.encode(code, "UTF-8")}"
        once.newCall(Request.Builder().url(url).build()).execute().use { return it.headers("Set-Cookie") }
    }

    /** Deduplicación en origen: qué SHA-256 ya están en el espacio. */
    fun present(spaceId: String, hashes: List<String>): Set<String> {
        if (hashes.isEmpty()) return emptySet()
        val out = post("/api/v1/spaces/$spaceId/assets/check", JSONObject().put("sha256", JSONArray(hashes)))!!
        val list = out.getJSONArray("present")
        return (0 until list.length()).map { list.getString(it) }.toSet()
    }

    fun summary(spaceId: String, uploaded: Int, duplicates: Int, failed: Int) {
        post("/api/v1/spaces/$spaceId/uploads/summary", JSONObject().put("uploaded", uploaded).put("duplicates", duplicates).put("failed", failed))
    }

    /** Código de un solo uso para que la WebView obtenga su sesión sin la contraseña. */
    fun webCode(): String = post("/api/v1/auth/device/web-code", JSONObject())!!.getString("code")

    /** Versión de la app publicada en el servidor, o null si no hay. */
    fun latestVersionCode(): Int? {
        val out = send(request("/api/v1/app/android").get()) ?: return null
        return if (out.optBoolean("available")) out.optInt("version_code").takeIf { it > 0 } else null
    }

    companion object {
        /** Los espacios donde se puede subir y el que se tiene abierto. */
        fun spacesOf(me: JSONObject): Pair<List<Space>, String?> {
            val list = me.getJSONArray("spaces")
            val spaces = (0 until list.length()).map { i ->
                val s = list.getJSONObject(i)
                Space(s.getString("id"), s.getString("name"), s.getString("role"))
            }.filter { !it.role.equals("viewer", true) }
            return spaces to (if (me.isNull("current_space_id")) null else me.optString("current_space_id").ifEmpty { null })
        }

        fun albumsOf(json: String): List<AlbumRef> {
            val array = JSONArray(json)
            return (0 until array.length()).map { i -> array.getJSONObject(i).let { AlbumRef(it.getString("id"), it.getString("name")) } }
        }
    }
}
