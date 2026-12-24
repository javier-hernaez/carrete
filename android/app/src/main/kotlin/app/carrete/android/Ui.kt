package app.carrete.android

import android.graphics.Typeface
import android.util.TypedValue
import android.widget.Button
import android.widget.EditText
import android.widget.TextView

/** El botón principal de las pantallas propias de la app, igual que en la web. */
fun Button.primary(): Button = apply {
    val density = resources.displayMetrics.density
    setBackgroundResource(R.drawable.button_primary)
    setTextColor(context.getColorStateList(R.color.on_accent))
    isAllCaps = false
    textSize = 16f
    stateListAnimator = null
    minHeight = (48 * density).toInt()
    setPadding((28 * density).toInt(), 0, (28 * density).toInt(), 0)
}

/** Título de una pantalla propia: en negrita y con el color del texto, no con el gris de Android. */
fun TextView.title(size: Float): TextView = apply {
    val color = TypedValue()
    context.theme.resolveAttribute(android.R.attr.textColorPrimary, color, true)
    setTextColor(context.getColorStateList(color.resourceId))
    textSize = size
    typeface = Typeface.DEFAULT_BOLD
}

/** Campo con borde redondeado, como los de la web. */
fun EditText.boxed(): EditText = apply {
    val density = resources.displayMetrics.density
    setBackgroundResource(R.drawable.field)
    setPadding((14 * density).toInt(), 0, (14 * density).toInt(), 0)
    minHeight = (52 * density).toInt()
}
