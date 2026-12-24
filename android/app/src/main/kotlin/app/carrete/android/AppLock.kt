package app.carrete.android

import android.app.Activity
import android.app.KeyguardManager
import android.content.Context
import android.hardware.biometrics.BiometricManager
import android.hardware.biometrics.BiometricPrompt
import android.os.Build
import android.os.CancellationSignal
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import androidx.lifecycle.ViewModel

/**
 * Cómo está el bloqueo. Sobrevive a que Android recree la pantalla (al pasar a oscuro o a claro), pero no
 * a que se cierre la app: entonces se vuelve a pedir la huella.
 */
class LockState : ViewModel() {
    /** Ya se ha entrado una vez en esta sesión de la app. */
    var opened = false
    var locked = false
    var leftAt: Long? = null

    /** Recreada en mitad del bloqueo sigue bloqueada, aunque antes se hubiera entrado. */
    fun shouldLockOnCreate(enabled: Boolean): Boolean = enabled && (!opened || locked)
}

/**
 * Bloqueo de la app con lo que ya protege el móvil: huella (o cara) y, si no, su PIN, patrón o
 * contraseña. No hay un PIN propio que recordar ni que guardar.
 *
 * Se crea al construir la actividad: registra el resultado de la pantalla de confirmación del
 * sistema, que es lo que se usa en Android 9 (su BiometricPrompt no admite el PIN).
 */
class AppLock(private val activity: ComponentActivity) {
    private var pending: ((Boolean) -> Unit)? = null

    private val confirm = activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        finish(it.resultCode == Activity.RESULT_OK)
    }

    /** El móvil tiene bloqueo de pantalla: sin él no hay con qué comprobar a la persona. */
    fun available(): Boolean = available(activity)

    /** Pide la huella o el PIN. [onResult] recibe si se ha comprobado; cancelar cuenta como no. */
    fun authenticate(onResult: (Boolean) -> Unit) {
        if (pending != null) return // ya se está pidiendo
        pending = onResult
        val title = activity.getString(R.string.lock_prompt_title)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            val builder = BiometricPrompt.Builder(activity).setTitle(title).setConfirmationRequired(false)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
                builder.setAllowedAuthenticators(
                    BiometricManager.Authenticators.BIOMETRIC_WEAK or BiometricManager.Authenticators.DEVICE_CREDENTIAL,
                )
            } else {
                @Suppress("DEPRECATION")
                builder.setDeviceCredentialAllowed(true)
            }
            builder.build().authenticate(
                CancellationSignal(),
                activity.mainExecutor,
                object : BiometricPrompt.AuthenticationCallback() {
                    override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) = finish(true)

                    // Cancelar, demasiados intentos o sin bloqueo de pantalla. Un dedo que no coincide
                    // llega a onAuthenticationFailed y el diálogo sigue abierto para reintentar.
                    override fun onAuthenticationError(errorCode: Int, errString: CharSequence) = finish(false)
                },
            )
        } else {
            @Suppress("DEPRECATION")
            val intent = activity.getSystemService(KeyguardManager::class.java).createConfirmDeviceCredentialIntent(title, null)
            if (intent == null) finish(false) else confirm.launch(intent)
        }
    }

    private fun finish(ok: Boolean) {
        val callback = pending
        pending = null
        callback?.invoke(ok)
    }

    companion object {
        /** Tiempo fuera de la app que se perdona: ir a WhatsApp y volver no debería pedir la huella. */
        const val GRACE_MS = 60_000L

        fun available(context: Context): Boolean = context.getSystemService(KeyguardManager::class.java).isDeviceSecure

        /** Hay que bloquear al volver si se salió hace más de [GRACE_MS] (o no se sabe cuándo). */
        fun shouldLockOnReturn(enabled: Boolean, leftAt: Long?, now: Long): Boolean =
            enabled && (leftAt == null || now - leftAt > GRACE_MS)
    }
}
