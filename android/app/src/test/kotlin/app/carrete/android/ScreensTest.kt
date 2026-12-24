package app.carrete.android

import android.app.Activity
import android.app.Application
import android.text.method.PasswordTransformationMethod
import android.view.View
import android.view.ViewGroup
import android.widget.EditText
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

/** Que las pantallas se abran: un fallo al construirlas compila y pasa el lint, pero cierra la app al tocar su icono. */
@RunWith(RobolectricTestRunner::class)
// Sin CarreteApp: aquí WorkManager no está en marcha.
@Config(sdk = [28, 34], application = Application::class)
class ScreensTest {
    private fun fields(view: View): List<EditText> = when (view) {
        is EditText -> listOf(view)
        is ViewGroup -> (0 until view.childCount).flatMap { fields(view.getChildAt(it)) }
        else -> emptyList()
    }

    private fun root(activity: Activity) = activity.findViewById<View>(android.R.id.content)

    @Test
    fun withoutAnAccountTheAppOpensOnTheSignInScreen() {
        val main = Robolectric.buildActivity(MainActivity::class.java).create().get()
        assertTrue(main.isFinishing)
        assertEquals(SetupActivity::class.java.name, shadowOf(main).nextStartedActivity.component?.className)
    }

    @Test
    fun theSignInScreenOpensAndHidesThePassword() {
        val setup = Robolectric.buildActivity(SetupActivity::class.java).setup().get()
        val hidden = fields(root(setup)).filter { it.transformationMethod is PasswordTransformationMethod }
        assertEquals(listOf(setup.getString(R.string.setup_password)), hidden.map { it.hint.toString() })
    }
}
