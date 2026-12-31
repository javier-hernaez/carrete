package app.carrete.android

import android.annotation.SuppressLint
import android.app.AlertDialog
import android.app.DownloadManager
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Intent
import android.graphics.Color
import android.net.ConnectivityManager
import android.net.Network
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.SystemClock
import android.util.Log
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.RenderProcessGoneDetail
import android.webkit.URLUtil
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.activity.viewModels
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.lifecycleScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Interfaz principal: la misma web de Carrete en una WebView, más lo que la web no hace bien: selector de
 * fotos del sistema con subida fiable en segundo plano, copia automática de la galería, compartir con
 * otras apps, pantalla completa, descargas a Pictures/Carrete y el botón «atrás» del sistema. Si se
 * activa el bloqueo, pide la huella o el PIN del móvil al abrirla y al volver tras más de un minuto fuera.
 */
class MainActivity : ComponentActivity(), BridgeHost {
    private lateinit var settings: AppSettings
    private lateinit var root: FrameLayout
    private lateinit var web: WebView
    private lateinit var server: String
    private lateinit var token: String
    private var pickSpace: String? = null
    private var pickAlbum: String? = null
    private val appLock = AppLock(this)
    private lateinit var lockScreen: View
    private lateinit var offlineScreen: View
    private val lockState by viewModels<LockState>()
    private var locked
        get() = lockState.locked
        set(value) {
            lockState.locked = value
        }

    /** Pantalla de destino cuando la web esté lista (de una notificación, un atajo o de antes de cerrarse). */
    private var target = "/"
    private var signedIn = false
    private var network: ConnectivityManager.NetworkCallback? = null

    @Volatile
    override var trusted = false
        private set

    // Tope del selector según el móvil: pedir más de lo que admite cierra la app (PickLimit).
    private val picker = registerForActivityResult(ActivityResultContracts.PickMultipleVisualMedia(PickLimit.forThisDevice())) { uris ->
        val space = pickSpace ?: return@registerForActivityResult
        val album = pickAlbum
        if (uris.isNotEmpty()) {
            Toast.makeText(this, getString(R.string.preparing, uris.size), Toast.LENGTH_SHORT).show()
            lifecycleScope.launch {
                // Los permisos sobre lo elegido son temporales: la copia termina aunque se salga de la pantalla.
                val result = withContext(Dispatchers.IO + NonCancellable) { Intake(applicationContext).enqueue(uris, space, album) }
                Toast.makeText(applicationContext, intakeMessage(applicationContext, result), Toast.LENGTH_LONG).show()
            }
        }
    }

    // Carpeta entera (y subcarpetas): sin límite de cantidad y sin copiar las fotos al móvil.
    private val folderPicker = registerForActivityResult(ActivityResultContracts.OpenDocumentTree()) { tree ->
        val space = pickSpace ?: return@registerForActivityResult
        val album = pickAlbum
        tree ?: return@registerForActivityResult
        Toast.makeText(this, R.string.folder_scanning, Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val result = withContext(Dispatchers.IO + NonCancellable) { runCatching { Intake(applicationContext).enqueueFolder(tree, space, album) } }
            val text = result.fold({ intakeMessage(applicationContext, it) }, {
                Log.w(TAG, "Carpeta ilegible: $tree", it)
                getString(R.string.folder_error)
            })
            Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show()
        }
    }

    private val galleryPermission = registerForActivityResult(ActivityResultContracts.RequestMultiplePermissions()) {
        if (Gallery.access(this) == GalleryAccess.SOME) Toast.makeText(this, R.string.backup_needs_all, Toast.LENGTH_LONG).show()
        notifyWeb("carrete-copia")
    }

    // La primera vez Android pide permitir que Carrete instale apps; al volver se sigue con la instalación.
    private val installPermission = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) {
        if (packageManager.canRequestPackageInstalls()) install()
    }

    // Los <input type="file"> de la web (p. ej. «Elegir fotos y vídeos», un .zip): la WebView no los
    // atiende sola, hay que abrir el selector y devolverle lo elegido.
    private var fileCallback: ValueCallback<Array<Uri>>? = null
    private val fileChooser = registerForActivityResult(ActivityResultContracts.StartActivityForResult()) { result ->
        val data = result.data
        val uris = if (result.resultCode != RESULT_OK || data == null) {
            null
        } else {
            val clip = data.clipData
            if (clip != null) Array(clip.itemCount) { clip.getItemAt(it).uri } else data.data?.let { arrayOf(it) }
        }
        fileCallback?.onReceiveValue(uris)
        fileCallback = null
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        settings = AppSettings(this)
        val knownServer = settings.server
        val knownToken = settings.token
        if (knownServer == null || knownToken == null) {
            startActivity(Intent(this, SetupActivity::class.java))
            finish()
            return
        }
        server = knownServer
        token = knownToken
        pickSpace = savedInstanceState?.getString(STATE_SPACE)
        pickAlbum = savedInstanceState?.getString(STATE_ALBUM)
        target = savedInstanceState?.getString(STATE_PATH) ?: requestedPath(intent) ?: "/"

        web = WebView(this)
        web.setBackgroundColor(getColor(R.color.background))
        lockScreen = buildScreen(R.string.lock_title, R.string.lock_text, R.string.lock_unlock) { unlock() }
        offlineScreen = buildScreen(R.string.offline_title, R.string.offline_text, R.string.offline_retry) { connect() }
        root = FrameLayout(this)
        for (view in listOf(web, offlineScreen, lockScreen)) {
            root.addView(view, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        }
        setContentView(root)
        offlineScreen.visibility = View.GONE
        lockScreen.visibility = View.GONE
        hideFromRecents()
        // Recreada al pasar el móvil a oscuro o a claro: si ya estaba desbloqueada, no se vuelve a pedir.
        if (lockState.shouldLockOnCreate(settings.appLock)) lock() else lockState.opened = true

        web.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            // El pase de fotos reproduce los vídeos solo; fuera de él, la web no arranca ninguno.
            mediaPlaybackRequiresUserGesture = false
        }
        CookieManager.getInstance().setAcceptCookie(true)
        web.webChromeClient = Chrome()
        web.webViewClient = Client()
        web.addJavascriptInterface(Bridge(applicationContext, settings, this), "CarreteAndroid")
        web.setDownloadListener { url, _, disposition, mime, _ -> download(url, disposition, mime) }
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                when {
                    locked -> finish()
                    fullscreen != null -> leaveFullscreen()
                    offlineScreen.visibility == View.VISIBLE -> finish()
                    else -> askWebToGoBack()
                }
            }
        })
        connect()
        checkForUpdate()
        UploadWorker.enqueue(this) // por si quedó algo pendiente
    }

    /** Primero la web cierra lo que tenga abierto encima (un menú, la selección); si no hay nada, se vuelve. */
    private fun askWebToGoBack() {
        var answered = false
        val goBack = Runnable {
            if (answered || isDestroyed) return@Runnable
            answered = true
            if (web.canGoBack()) web.goBack() else finish()
        }
        web.evaluateJavascript("!window.dispatchEvent(new Event('carrete-atras',{cancelable:true}))") { closed ->
            if (closed == "true") answered = true else goBack.run()
        }
        web.postDelayed(goBack, BACK_WAIT_MS) // con la web atascada, «atrás» tiene que seguir funcionando
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val path = requestedPath(intent) ?: return
        target = path
        if (signedIn) web.loadUrl(server + path) else connect() // arrancó sin servidor: se entra ahora
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        if (!::web.isInitialized) return
        outState.putString(STATE_SPACE, pickSpace)
        outState.putString(STATE_ALBUM, pickAlbum)
        outState.putString(STATE_PATH, currentPath() ?: target)
    }

    override fun onStart() {
        super.onStart()
        if (!::web.isInitialized) return
        // También al volver de dar el permiso en los ajustes del móvil.
        if (settings.backupSpace != null) lifecycleScope.launch(Dispatchers.IO) { AutoBackup(applicationContext).kick() }
        val since = lockState.leftAt ?: return // primera vez: onCreate ya ha decidido
        lockState.leftAt = null
        if (!locked && AppLock.shouldLockOnReturn(settings.appLock, since, SystemClock.elapsedRealtime())) lock()
    }

    override fun onStop() {
        super.onStop()
        if (!isChangingConfigurations) lockState.leftAt = SystemClock.elapsedRealtime()
    }

    override fun onDestroy() {
        stopWaitingForNetwork()
        if (::web.isInitialized) {
            root.removeView(web)
            web.destroy()
        }
        super.onDestroy()
    }

    // --- Entrar y conexión ---------------------------------------------------------------------------

    /** La WebView obtiene su sesión canjeando un código de un solo uso; la contraseña no se guarda. */
    private fun connect() {
        offlineScreen.visibility = View.GONE
        lifecycleScope.launch {
            val session = withContext(Dispatchers.IO) { runCatching { CarreteApi(server, token).webSession() } }
            session.onSuccess { cookies ->
                val jar = CookieManager.getInstance()
                cookies.forEach { jar.setCookie(server, it) }
                jar.flush()
                signedIn = true
                settings.loginNotified = false
                getSystemService(NotificationManager::class.java).cancel(UploadWorker.LOGIN_ID)
                web.loadUrl(server + target)
            }
            session.onFailure {
                if (it is ApiException && it.status == 401) {
                    settings.token = null // el dispositivo se revocó desde la web
                    startActivity(Intent(this@MainActivity, SetupActivity::class.java))
                    finish()
                } else {
                    Log.i(TAG, "Sin conexión con el servidor: ${it.javaClass.simpleName}")
                    web.loadUrl(server + target) // la web guardada enseña lo suyo; si no la hay, onReceivedError
                    waitForNetwork()
                }
            }
        }
    }

    /** Al volver la red se entra solo, sin tener que tocar nada. */
    private fun waitForNetwork() {
        if (network != null) return
        val callback = object : ConnectivityManager.NetworkCallback() {
            private var first = getSystemService(ConnectivityManager::class.java).activeNetwork != null

            override fun onAvailable(available: Network) {
                // Con red pero sin servidor, el primer aviso es el de la red que ya había.
                if (first) {
                    first = false
                    return
                }
                runOnUiThread {
                    stopWaitingForNetwork()
                    target = currentPath() ?: target
                    connect()
                }
            }
        }
        network = callback
        getSystemService(ConnectivityManager::class.java).registerDefaultNetworkCallback(callback)
    }

    private fun stopWaitingForNetwork() {
        network?.let { getSystemService(ConnectivityManager::class.java).unregisterNetworkCallback(it) }
        network = null
    }

    private fun currentPath(): String? = web.url?.takeIf { ServerUrl.sameOrigin(server, it) }?.removePrefix(server)?.takeIf { it.startsWith("/") }

    private inner class Client : WebViewClient() {
        // Solo se navega dentro del servidor; cualquier otro enlace se abre en el navegador.
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
            if (ServerUrl.sameOrigin(server, request.url.toString())) return false
            open(Intent(Intent.ACTION_VIEW, request.url))
            return true
        }

        override fun onPageStarted(view: WebView, url: String, favicon: android.graphics.Bitmap?) {
            trusted = ServerUrl.sameOrigin(server, url)
        }

        override fun onReceivedError(view: WebView, request: WebResourceRequest, error: WebResourceError) {
            if (request.isForMainFrame) showOffline()
        }

        // El túnel o el servidor, reiniciándose: mejor nuestro aviso que una página de error ajena.
        override fun onReceivedHttpError(view: WebView, request: WebResourceRequest, response: WebResourceResponse) {
            if (request.isForMainFrame && response.statusCode >= 500) showOffline()
        }

        /** Sin memoria, Android mata el proceso que pinta la web: se vuelve a abrir en vez de cerrarse la app. */
        override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
            Log.w(TAG, "El proceso de la web ha muerto (fallo: ${detail.didCrash()}): se vuelve a abrir")
            recreate()
            return true
        }
    }

    private fun showOffline() {
        offlineScreen.visibility = View.VISIBLE
        waitForNetwork()
    }

    // --- Bloqueo ------------------------------------------------------------------------------------

    /** Tapa la web y pide la huella o el PIN. Si el móvil ya no tiene bloqueo, se quita el de la app. */
    private fun lock() {
        if (!appLock.available()) {
            settings.appLock = false
            hideFromRecents()
            Toast.makeText(this, R.string.lock_removed, Toast.LENGTH_LONG).show()
            return
        }
        leaveFullscreen()
        locked = true
        lockScreen.visibility = View.VISIBLE
        web.visibility = View.INVISIBLE
        lockScreen.post { unlock() } // con la ventana ya puesta, o el diálogo del sistema no sale
    }

    private fun unlock() {
        appLock.authenticate { ok ->
            if (ok) {
                locked = false
                lockState.opened = true
                web.visibility = View.VISIBLE
                lockScreen.visibility = View.GONE
            }
        }
    }

    /** Con el bloqueo puesto, la vista de apps recientes no enseña una captura de las fotos. */
    private fun hideFromRecents() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(!settings.appLock)
    }

    override fun changeLock(on: Boolean) {
        if (!on) {
            settings.appLock = false
            hideFromRecents()
            notifyWeb("carrete-lock", "false")
            return
        }
        appLock.authenticate { ok ->
            if (ok) settings.appLock = true
            hideFromRecents()
            notifyWeb("carrete-lock", settings.appLock.toString())
        }
    }

    // --- Pantalla completa ----------------------------------------------------------------------------

    private var fullscreen: View? = null
    private var fullscreenCallback: WebChromeClient.CustomViewCallback? = null

    private inner class Chrome : WebChromeClient() {
        /** Un vídeo o el pase de fotos a pantalla completa: sin barras y sin que se apague la pantalla. */
        override fun onShowCustomView(view: View, callback: CustomViewCallback) {
            if (fullscreen != null || locked) {
                callback.onCustomViewHidden()
                return
            }
            fullscreen = view
            fullscreenCallback = callback
            view.setBackgroundColor(Color.BLACK)
            root.addView(view, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            bars().apply {
                systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
                hide(WindowInsetsCompat.Type.systemBars())
            }
        }

        override fun onHideCustomView() = leaveFullscreen()

        override fun onShowFileChooser(view: WebView, callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
            fileCallback?.onReceiveValue(null)
            fileCallback = callback
            val intent = Intent(Intent.ACTION_GET_CONTENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "*/*"
                val types = params.acceptTypes.flatMap { it.split(",") }.map { it.trim() }.filter { it.contains('/') }
                if (types.isNotEmpty()) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
            }
            return try {
                fileChooser.launch(intent)
                true
            } catch (e: ActivityNotFoundException) {
                fileCallback = null
                false
            }
        }
    }

    private fun bars() = WindowCompat.getInsetsController(window, root)

    private fun leaveFullscreen() {
        val view = fullscreen ?: return
        fullscreen = null
        root.removeView(view)
        window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        bars().show(WindowInsetsCompat.Type.systemBars())
        fullscreenCallback?.onCustomViewHidden()
        fullscreenCallback = null
    }

    // --- Lo que pide la web ----------------------------------------------------------------------------

    override fun onUi(action: () -> Unit) = runOnUiThread { if (!isDestroyed) action() }

    override fun pickPhotos(spaceId: String, albumId: String?) {
        pickSpace = spaceId
        pickAlbum = albumId
        picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageAndVideo))
    }

    override fun pickFolder(spaceId: String, albumId: String?) {
        pickSpace = spaceId
        pickAlbum = albumId
        folderPicker.launch(null)
    }

    override fun shareLink(title: String, url: String) = open(Sharing.link(title, url))

    override fun shareMedia(items: List<SharedMedia>) {
        Toast.makeText(this, R.string.share_preparing, Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            val ready = withContext(Dispatchers.IO) { runCatching { Sharing.media(applicationContext, CarreteApi(server, token), items) } }
            ready.onSuccess(::open)
            ready.onFailure {
                Log.w(TAG, "No se pudo preparar lo compartido", it)
                Toast.makeText(this@MainActivity, R.string.share_failed, Toast.LENGTH_LONG).show()
            }
        }
    }

    /** Si ya se dijo que no dos veces, Android no vuelve a preguntar: se abren los ajustes de la app. */
    override fun askGallery() {
        val access = Gallery.access(this)
        if (access == GalleryAccess.ALL) return notifyWeb("carrete-copia")
        val asked = settings.galleryAsked
        val canAsk = Gallery.permissions().any { shouldShowRequestPermissionRationale(it) }
        if (access == GalleryAccess.NONE && asked && !canAsk) {
            Toast.makeText(this, R.string.backup_open_settings, Toast.LENGTH_LONG).show()
            open(Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.fromParts("package", packageName, null)))
            return
        }
        settings.galleryAsked = true
        galleryPermission.launch(Gallery.permissions())
    }

    /**
     * La web lo pide, pero lo decide la persona aquí, con el nombre real del espacio: son todas las fotos de
     * esas carpetas, y las verán los demás miembros.
     */
    override fun changeBackup(request: BackupRequest?) {
        if (request == null) {
            lifecycleScope.launch {
                withContext(Dispatchers.IO) { AutoBackup(applicationContext).turnOff() }
                notifyWeb("carrete-copia")
            }
            return
        }
        lifecycleScope.launch {
            val found = withContext(Dispatchers.IO) {
                runCatching {
                    val space = CarreteApi(server, token).spaces().first.firstOrNull { it.id == request.spaceId }
                    space to Gallery.folders(applicationContext).filter { it.id in request.folders }
                }
            }
            val (space, folders) = found.getOrNull() ?: (null to emptyList())
            if (space == null || folders.isEmpty()) {
                Toast.makeText(this@MainActivity, R.string.error_network, Toast.LENGTH_LONG).show()
                notifyWeb("carrete-copia")
                return@launch
            }
            val what = getString(if (request.includeOld) R.string.backup_confirm_all else R.string.backup_confirm_new)
            AlertDialog.Builder(this@MainActivity)
                .setTitle(R.string.backup_confirm_title)
                .setMessage(getString(R.string.backup_confirm_text, what, folders.joinToString(", ") { "«${it.label}»" }, space.name))
                .setPositiveButton(R.string.backup_confirm_yes) { _, _ ->
                    lifecycleScope.launch {
                        withContext(Dispatchers.IO) {
                            AutoBackup(applicationContext).turnOn(space.id, folders.map { it.id }.toSet(), request.includeOld)
                        }
                        notifyWeb("carrete-copia")
                    }
                }
                .setNegativeButton(android.R.string.cancel) { _, _ -> notifyWeb("carrete-copia") }
                .setOnCancelListener { notifyWeb("carrete-copia") }
                .show()
        }
    }

    /** Como con la copia automática: la web lo pide, y aquí se confirma sabiendo qué carpetas y a dónde. */
    override fun uploadFolders(spaceId: String, folders: Set<String>) {
        lifecycleScope.launch {
            val found = withContext(Dispatchers.IO) {
                runCatching {
                    val space = CarreteApi(server, token).spaces().first.firstOrNull { it.id == spaceId }
                    space to Gallery.folders(applicationContext).filter { it.id in folders }
                }
            }
            val (space, chosen) = found.getOrNull() ?: (null to emptyList())
            if (space == null || chosen.isEmpty()) {
                Toast.makeText(this@MainActivity, R.string.error_network, Toast.LENGTH_LONG).show()
                return@launch
            }
            val names = chosen.joinToString("\n") { "· ${it.label} (${it.count})" }
            AlertDialog.Builder(this@MainActivity)
                .setTitle(resources.getQuantityString(R.plurals.folders_confirm_title, chosen.size, chosen.size))
                .setMessage(getString(R.string.folders_confirm_text, names, space.name))
                .setPositiveButton(R.string.folders_confirm_yes) { _, _ -> enqueueFolders(space.id, chosen) }
                .setNegativeButton(android.R.string.cancel, null)
                .show()
        }
    }

    private fun enqueueFolders(spaceId: String, folders: List<GalleryFolder>) {
        Toast.makeText(this, getString(R.string.preparing, folders.sumOf { it.count }), Toast.LENGTH_SHORT).show()
        lifecycleScope.launch {
            // Termina aunque se salga de la pantalla: a medias, faltarían carpetas sin que nadie lo supiera.
            val result = withContext(Dispatchers.IO + NonCancellable) {
                runCatching { Intake(applicationContext).enqueueGallery(folders, spaceId, CarreteApi(server, token)) }
            }
            val text = result.fold({ intakeMessage(applicationContext, it) }, {
                Log.w(TAG, "No se pudieron preparar las carpetas", it)
                getString(R.string.error_network)
            })
            Toast.makeText(applicationContext, text, Toast.LENGTH_LONG).show()
            notifyWeb("carrete-albumes")
        }
    }

    override fun setBars(dark: Boolean) {
        val color = getColor(if (dark) R.color.background_dark else R.color.background_light)
        window.statusBarColor = color
        window.navigationBarColor = color
        bars().isAppearanceLightStatusBars = !dark
        bars().isAppearanceLightNavigationBars = !dark
    }

    /** Avisa a la web de que algo ha cambiado aquí. ``detail`` es siempre un valor fijo de la app. */
    private fun notifyWeb(event: String, detail: String = "null") {
        web.evaluateJavascript("window.dispatchEvent(new CustomEvent('$event',{detail:$detail}))", null)
    }

    // --- Versión nueva y descargas ----------------------------------------------------------------------

    private suspend fun latest(): Int? = withContext(Dispatchers.IO) { runCatching { CarreteApi(server, token).latestVersionCode() }.getOrNull() }

    private fun checkForUpdate() {
        lifecycleScope.launch {
            if (!Updater.shouldAsk(latest(), BuildConfig.VERSION_CODE, settings.updateAskedAt, System.currentTimeMillis())) return@launch
            settings.updateAskedAt = System.currentTimeMillis()
            AlertDialog.Builder(this@MainActivity)
                .setTitle(R.string.update_title)
                .setMessage(R.string.update_text)
                .setPositiveButton(R.string.update_yes) { _, _ -> install() }
                .setNegativeButton(R.string.update_later, null)
                .show()
        }
    }

    override fun reconnect() {
        target = currentPath() ?: "/"
        connect()
    }

    override fun signedOut() {
        settings.token = null
        settings.cachedSpaces = null
        startActivity(Intent(this, SetupActivity::class.java))
        finish()
    }

    override fun update() {
        lifecycleScope.launch {
            val version = latest()
            when {
                version == null -> Toast.makeText(this@MainActivity, R.string.error_network, Toast.LENGTH_LONG).show()
                version <= BuildConfig.VERSION_CODE -> Toast.makeText(this@MainActivity, R.string.update_none, Toast.LENGTH_LONG).show()
                else -> install()
            }
        }
    }

    private fun install() {
        if (!packageManager.canRequestPackageInstalls()) {
            Toast.makeText(this, R.string.update_allow, Toast.LENGTH_LONG).show()
            try {
                installPermission.launch(
                    Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.fromParts("package", packageName, null)),
                )
            } catch (e: ActivityNotFoundException) {
                Toast.makeText(this, R.string.no_app, Toast.LENGTH_LONG).show()
            }
            return
        }
        Toast.makeText(this, R.string.update_downloading, Toast.LENGTH_LONG).show()
        lifecycleScope.launch {
            val ready = withContext(Dispatchers.IO) { runCatching { Updater.download(applicationContext, CarreteApi(server, token)) } }
            ready.onSuccess(::open)
            ready.onFailure {
                Log.w(TAG, "No se pudo bajar la versión nueva", it)
                Toast.makeText(this@MainActivity, R.string.error_network, Toast.LENGTH_LONG).show()
            }
        }
    }

    private fun open(intent: Intent) {
        try {
            startActivity(intent)
        } catch (e: ActivityNotFoundException) {
            Toast.makeText(this, R.string.no_app, Toast.LENGTH_LONG).show()
        }
    }

    private fun download(url: String, disposition: String?, mime: String?) {
        if (!ServerUrl.sameOrigin(server, url)) return
        val name = URLUtil.guessFileName(url, disposition, mime)
        val request = DownloadManager.Request(Uri.parse(url))
            .addRequestHeader("Cookie", CookieManager.getInstance().getCookie(url))
            .setTitle(name)
            .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED)
            .setDestinationInExternalPublicDir(Environment.DIRECTORY_PICTURES, "Carrete/$name")
        getSystemService(DownloadManager::class.java).enqueue(request)
        Toast.makeText(this, getString(R.string.downloading, name), Toast.LENGTH_SHORT).show()
    }

    private fun buildScreen(title: Int, text: Int, action: Int, onClick: () -> Unit): View {
        val pad = (24 * resources.displayMetrics.density).toInt()
        return LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            gravity = Gravity.CENTER
            setPadding(pad, pad, pad, pad)
            setBackgroundResource(R.color.background)
            isClickable = true // que los toques no lleguen a la web de debajo
            addView(TextView(context).apply { setText(title); title(22f); gravity = Gravity.CENTER })
            addView(TextView(context).apply { setText(text); gravity = Gravity.CENTER; setPadding(0, pad / 2, 0, pad) })
            addView(
                Button(context).primary().apply { setText(action); setOnClickListener { onClick() } },
                LinearLayout.LayoutParams(LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT),
            )
        }
    }

    companion object {
        private const val TAG = "Carrete"
        const val EXTRA_PATH = "ruta"
        private const val BACK_WAIT_MS = 500L
        private const val STATE_PATH = "ruta"
        private const val STATE_SPACE = "espacio"
        private const val STATE_ALBUM = "album"
        const val BACKUP_PATH = "/ajustes#copia-automatica"
        private val PATHS = setOf("/", "/subir", "/revisar", "/albumes", BACKUP_PATH)
        private val ALBUM = Regex("/albumes/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}")

        /** La pantalla que pide un aviso o un atajo. Otra app también puede abrir esta: solo valen las conocidas. */
        fun allowedPath(path: String?): String? = path?.takeIf { it in PATHS || ALBUM.matches(it) }

        private fun requestedPath(intent: Intent?): String? = allowedPath(intent?.getStringExtra(EXTRA_PATH))
    }
}
