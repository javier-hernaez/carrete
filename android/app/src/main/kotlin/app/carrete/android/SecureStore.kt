package app.carrete.android

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import java.security.KeyStore
import java.util.Base64
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/**
 * Ajustes de la app. El *token* de dispositivo se guarda cifrado con una clave del Android Keystore
 * (no extraíble del móvil). La contraseña no se guarda nunca.
 */
class AppSettings(context: Context) {
    private val prefs = context.getSharedPreferences("carrete", Context.MODE_PRIVATE)

    var server: String?
        get() = prefs.getString("server", null)
        set(value) = prefs.edit().putString("server", value).apply()

    var lastSpaceId: String?
        get() = prefs.getString("last_space", null)
        set(value) = prefs.edit().putString("last_space", value).apply()

    var wifiOnlyVideos: Boolean
        get() = prefs.getBoolean("wifi_only_videos", true)
        set(value) = prefs.edit().putBoolean("wifi_only_videos", value).apply()

    /** Pedir la huella o el PIN del móvil al abrir la app (se activa desde Ajustes de la web). */
    var appLock: Boolean
        get() = prefs.getBoolean("app_lock", false)
        set(value) = prefs.edit().putBoolean("app_lock", value).apply()

    /** Copia automática: espacio de destino (null = apagada), carpetas de la galería y desde cuándo. */
    var backupSpace: String?
        get() = prefs.getString("backup_space", null)
        set(value) = prefs.edit().putString("backup_space", value).apply()

    var backupFolders: Set<String>
        get() = prefs.getStringSet("backup_folders", null).orEmpty().toSet()
        set(value) = prefs.edit().putStringSet("backup_folders", value).apply()

    /** Solo lo añadido a la galería desde este momento (segundos); 0 = todo. */
    var backupSince: Long
        get() = prefs.getLong("backup_since", 0)
        set(value) = prefs.edit().putLong("backup_since", value).apply()

    var wifiOnlyBackup: Boolean
        get() = prefs.getBoolean("wifi_only_backup", true)
        set(value) = prefs.edit().putBoolean("wifi_only_backup", value).apply()

    /** Ya se pidió permiso para la galería (Android solo deja preguntar dos veces). */
    var galleryAsked: Boolean
        get() = prefs.getBoolean("gallery_asked", false)
        set(value) = prefs.edit().putBoolean("gallery_asked", value).apply()

    /** Ya se ha avisado de que hay que volver a entrar: una vez basta. */
    var loginNotified: Boolean
        get() = prefs.getBoolean("login_notified", false)
        set(value) = prefs.edit().putBoolean("login_notified", value).apply()

    /** Últimos espacios y álbumes conocidos, para poder compartir a Carrete también sin conexión. */
    var cachedSpaces: String?
        get() = prefs.getString("cached_spaces", null)
        set(value) = prefs.edit().putString("cached_spaces", value).apply()

    fun cachedAlbums(spaceId: String): String? = prefs.getString("cached_albums_$spaceId", null)

    fun cacheAlbums(spaceId: String, json: String) = prefs.edit().putString("cached_albums_$spaceId", json).apply()

    /** «Ahora no» a una versión nueva: no se vuelve a preguntar hasta el día siguiente. */
    var updateAskedAt: Long
        get() = prefs.getLong("update_asked_at", 0)
        set(value) = prefs.edit().putLong("update_asked_at", value).apply()

    var token: String?
        get() = prefs.getString("token", null)?.let { decrypt(it) }
        set(value) {
            if (value == null) prefs.edit().remove("token").apply()
            else prefs.edit().putString("token", encrypt(value)).apply()
        }

    val configured: Boolean get() = server != null && token != null

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getEntry(ALIAS, null) as? KeyStore.SecretKeyEntry)?.let { return it.secretKey }
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
        generator.init(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build(),
        )
        return generator.generateKey()
    }

    private fun encrypt(plain: String): String {
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key()) }
        val sealed = cipher.doFinal(plain.toByteArray())
        return Base64.getEncoder().encodeToString(cipher.iv + sealed)
    }

    private fun decrypt(stored: String): String? = try {
        val raw = Base64.getDecoder().decode(stored)
        val cipher = Cipher.getInstance(TRANSFORMATION)
        cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, raw.copyOfRange(0, 12)))
        String(cipher.doFinal(raw.copyOfRange(12, raw.size)))
    } catch (e: Exception) {
        null // clave borrada o datos dañados: hay que volver a entrar
    }

    private companion object {
        const val ALIAS = "carrete-token"
        const val TRANSFORMATION = "AES/GCM/NoPadding"
    }
}
