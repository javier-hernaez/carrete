# 0009 — App Android: WebView, cola nativa propia y pruebas en la JVM

- **Estado**: aceptada
- **Fecha**: 2026-11-13

## Contexto

La app usa Kotlin, Gradle y WorkManager, con la interfaz principal en WebView y una capa nativa
para «Compartir», el selector del sistema, la cola de subida en segundo plano y las credenciales.

## Decisión

- **Proyecto Gradle** estándar (AGP 8.7, Kotlin 2.0, `compileSdk`/`targetSdk` 34, `minSdk` 28). En
  local se compila dentro de Docker con `android/build.sh`, usando volúmenes propios para el SDK y para
  Gradle (el SDK se copió del de Atalaya, sin tocarlo); en el CI, con `./gradlew`.
- **Dependencias mínimas**: `core-ktx`, `activity-ktx` (selector de fotos del sistema y permisos),
  `work-runtime-ktx` y OkHttp. Sin AppCompat ni Material: las tres pantallas nativas son sencillas y la
  interfaz de verdad es la web.
- **Cliente tus propio sobre OkHttp** (`Tus.kt`), igual que el servidor (ADR 0007): crear, consultar
  el desplazamiento (`HEAD`) y enviar trozos de 16 MB; la cola recuerda la dirección de cada subida para
  reanudarla tras un corte, un reinicio o que el sistema mate la app.
- **Cola persistente en ficheros** (`QueueStore`): un JSON por elemento y la copia del fichero en el
  almacenamiento privado (los permisos sobre URIs compartidas son temporales). Más simple que
  Room y suficiente para cientos de elementos.
- **Sesión**: *token* de dispositivo cifrado con una clave del Android Keystore; la WebView obtiene su
  propia cookie canjeando un código de un solo uso (60 s) en `/api/v1/auth/device/web`. La contraseña
  no se guarda nunca. El inicio de sesión de la app es la única ruta exenta de la defensa CSRF: no
  establece cookies.
- **Puente JavaScript** (`CarreteAndroid`), que comprueba el origen en cada llamada. La web pide y la app
  decide: activar la copia automática o el bloqueo exige que la persona lo confirme en una pantalla de Android.
- **Pruebas en la JVM** con JUnit y MockWebServer (cola, cliente tus con corte y reanudación, URL del
  servidor). Robolectric solo para comprobar que las pantallas se abren (`ScreensTest`): un fallo al
  construirlas compila y pasa el lint, pero cierra la app al arrancar. Lo que depende del sistema (Compartir, notificaciones, pantalla apagada) se prueba a mano.
- **Bloqueo con huella o PIN** (opcional, en Ajustes de la web dentro de la app): se usa el bloqueo
  del propio móvil con `BiometricPrompt` del sistema (huella o cara y, si no, su PIN, patrón o
  contraseña; en Android 9, la pantalla de confirmación del sistema), sin un PIN propio que guardar ni
  la librería `androidx.biometric`. Se pide al abrir la app y al volver tras más de un minuto fuera;
  mientras tanto la web queda tapada, y desde Android 13 tampoco sale en la vista de apps recientes.
  Activarlo pide antes la huella para no dejar a nadie fuera, y si el móvil se queda sin bloqueo de
  pantalla se quita solo. No cubre «Compartir», que solo añade fotos y no enseña ninguna.
- **QR**: la web muestra un QR con `carrete:https://…`; la cámara del móvil lo abre en la app, que se
  registra para ese esquema. Así no hace falta incluir un lector de códigos.

## Ampliación (2026-12-24)

- **Copia automática**: un trabajo de WorkManager se despierta cuando cambia la galería (y cada cuarto de hora, por
  si acaso) y mete en la cola de siempre lo nuevo de las carpetas elegidas. Un registro en el móvil recuerda lo
  ya subido. Exige el permiso de toda la galería, que se pide solo al activarla.
- **La sesión web va unida a la del móvil**: revocar el móvil o cambiar la contraseña cierra también lo que tenga
  abierto la WebView. Si a la web le caduca la sesión, no enseña su propia entrada: pide a la app que conecte.
- **Actualización sin tienda**: la app mira la versión publicada en el servidor, descarga el APK y abre el
  instalador de Android, que comprueba que la firma sea la misma. El servidor no ofrece un APK sin firmar.
- **«Atrás»** pregunta antes a la web (`carrete-atras`), que cierra lo que tenga abierto encima.

## Pendiente

- **Prueba guiada en un móvil real**: compartir 50 fotos desde WhatsApp con la
  pantalla apagada a mitad de proceso. Ver `docs/operacion.md`.
