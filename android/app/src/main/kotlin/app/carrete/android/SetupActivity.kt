package app.carrete.android

import android.Manifest
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.ImageView
import android.view.inputmethod.EditorInfo
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Primer arranque: dirección del servidor (por defecto la de la compilación, o la de un QR
 * «carrete:https://…»), usuario, contraseña y segundo factor → se registra el dispositivo.
 */
class SetupActivity : ComponentActivity() {
    private lateinit var settings: AppSettings
    private lateinit var server: EditText
    private lateinit var user: EditText
    private lateinit var password: EditText
    private lateinit var code: EditText
    private lateinit var message: TextView
    private lateinit var button: Button
    private var pendingToken: String? = null
    private val permissions = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) { openMain() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        settings = AppSettings(this)
        val pad = (24 * resources.displayMetrics.density).toInt()
        val layout = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(pad, pad * 2, pad, pad)
        }
        layout.addView(ImageView(this).apply { setImageResource(R.mipmap.ic_launcher) }, LinearLayout.LayoutParams(pad * 3, pad * 3))
        layout.addView(TextView(this).apply { setText(R.string.setup_title); title(28f); setPadding(0, pad / 2, 0, 0) })
        layout.addView(TextView(this).apply { setText(R.string.setup_intro); textSize = 15f; setPadding(0, pad / 4, 0, pad / 2) })
        server = field(R.string.setup_server, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_URI)
        user = field(R.string.setup_user, InputType.TYPE_CLASS_TEXT)
        password = field(R.string.setup_password, InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD)
        code = field(R.string.setup_code, InputType.TYPE_CLASS_NUMBER).apply { visibility = View.GONE }
        message = TextView(this).apply { textSize = 15f; setPadding(0, pad / 2, 0, pad / 2) }
        button = Button(this).primary().apply { setText(R.string.setup_enter); setOnClickListener { submit() } }
        val spaced = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
        spaced.topMargin = pad / 2
        for (field in listOf(server, user, password, code)) layout.addView(field, LinearLayout.LayoutParams(spaced))
        layout.addView(message)
        layout.addView(button)
        // Con el teclado abierto, en un móvil pequeño, el botón quedaba fuera de la pantalla.
        setContentView(ScrollView(this).apply { isFillViewport = true; addView(layout) })
        user.setAutofillHints(View.AUTOFILL_HINT_USERNAME)
        password.setAutofillHints(View.AUTOFILL_HINT_PASSWORD)
        for (last in listOf(password, code)) {
            last.imeOptions = EditorInfo.IME_ACTION_GO
            last.setOnEditorActionListener { _, _, _ -> submit(); true }
        }

        val fromQr = intent?.data?.toString()?.let(ServerUrl::normalize)
        server.setText(fromQr ?: settings.server ?: BuildConfig.DEFAULT_SERVER)
        // Ir a la app de autenticación a por el código puede cerrar esta pantalla: se sigue donde estaba.
        savedInstanceState?.getString(STATE_TOKEN)?.let(::askCode)
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        outState.putString(STATE_TOKEN, pendingToken)
    }

    private fun askCode(token: String) {
        pendingToken = token
        code.visibility = View.VISIBLE
        code.requestFocus()
        message.setText(R.string.setup_need_code)
    }

    private fun field(hint: Int, type: Int) = EditText(this).apply {
        setHint(hint)
        isSingleLine = true // antes del tipo: después, dejaba la contraseña a la vista
        inputType = type
        boxed()
    }

    private fun submit() {
        if (!button.isEnabled) return // ya se está conectando
        val url = ServerUrl.normalize(server.text.toString())
        if (url == null) {
            message.setText(R.string.setup_bad_server)
            return
        }
        button.isEnabled = false
        message.setText(R.string.setup_connecting)
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val token = pendingToken
                    if (token == null) {
                        val device = "${Build.MANUFACTURER} ${Build.MODEL}".trim()
                        CarreteApi(url, null).deviceLogin(user.text.toString(), password.text.toString(), device)
                    } else {
                        CarreteApi(url, token).verifyCode(code.text.toString()) to token
                    }
                }
            }
            button.isEnabled = true
            result.onFailure {
                // El mensaje de un fallo de red viene en inglés y con jerga: solo se enseña el del servidor.
                message.text = if (it is ApiException) it.message else getString(R.string.error_network)
                if (it is ApiException && it.code == "not_authenticated") restart()
            }
            result.onSuccess { (stage, token) ->
                when (stage) {
                    "full" -> done(url, token)
                    "totp" -> askCode(token)
                    else -> message.setText(R.string.setup_enroll_first)
                }
            }
        }
    }

    /** El intento a medias ha caducado: se vuelve a pedir la contraseña. */
    private fun restart() {
        pendingToken = null
        code.text.clear()
        code.visibility = View.GONE
        password.requestFocus()
    }

    private fun done(url: String, token: String) {
        settings.server = url
        settings.token = token
        settings.loginNotified = false
        settings.cachedSpaces = null // puede ser otra cuenta
        password.text.clear()
        val wanted = buildList {
            // Conservar la ubicación de las fotos. En Android 9 no hace falta.
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) add(Manifest.permission.ACCESS_MEDIA_LOCATION)
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) add(Manifest.permission.POST_NOTIFICATIONS)
        }.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (wanted.isNotEmpty()) permissions.launch(wanted.toTypedArray()) else openMain()
    }

    private fun openMain() {
        startActivity(Intent(this, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP))
        finish()
    }

    private companion object {
        const val STATE_TOKEN = "a_medias"
    }
}
