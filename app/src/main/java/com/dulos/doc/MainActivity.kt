package com.dulos.doc

import android.Manifest
import android.annotation.SuppressLint
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.print.PrintAttributes
import android.print.PrintManager
import android.speech.RecognitionListener
import android.speech.RecognizerIntent
import android.speech.SpeechRecognizer
import android.util.Base64
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.browser.customtabs.CustomTabColorSchemeParams
import androidx.browser.customtabs.CustomTabsIntent
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.webkit.WebViewAssetLoader
import org.json.JSONObject

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var repository: DocumentRepository
    private var printWebView: WebView? = null
    private var webReady: Boolean = false
    private var pendingIntentDocId: String? = null

    private var pendingSaveAsBase64: String? = null
    private var pendingSaveAsPreview: String = ""

    private var speechRecognizer: SpeechRecognizer? = null
    private var isDictating: Boolean = false
    private var dictationLanguage: String = "es-419"
    private var preferOfflineSpeech: Boolean = false
    private val mainHandler = Handler(Looper.getMainLooper())
    private var restartDictationRunnable: Runnable? = null

    private val audioPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        if (granted) {
            beginSpeechRecognitionSession()
        } else {
            isDictating = false
            emitDictationState(false, "Permiso de micrófono denegado", true)
            showNativeToast("Se necesita permiso de micrófono para el dictado por voz")
        }
    }

    private val fallbackSpeechLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val matches = result.data?.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS)
        val spoken = matches?.firstOrNull().orEmpty().trim()
        if (spoken.isNotEmpty()) {
            dispatchToJs("onVoiceDictationFinal", JSONObject().put("text", spoken).toString())
        }
        isDictating = false
        emitDictationState(false, "Dictado finalizado", false)
    }

    private val openDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.OpenDocument()
    ) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        takePersistablePermissionSafe(uri)
        val entry = repository.registerOrUpdateSafUri(uri)
        dispatchToJs("onNativeDocumentOpened", entry.toString())
    }

    private val createDocumentLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { result ->
        val uri = result.data?.data
        val payload = pendingSaveAsBase64
        val preview = pendingSaveAsPreview
        pendingSaveAsBase64 = null
        pendingSaveAsPreview = ""
        if (uri == null || payload == null) return@registerForActivityResult
        takePersistablePermissionSafe(uri)
        val saveResult = repository.writeToSafUri(uri, payload, preview)
        dispatchToJs("onNativeSaveAsCompleted", saveResult.toString())
    }

    private val imagePickerLauncher = registerForActivityResult(
        ActivityResultContracts.GetContent()
    ) { uri: Uri? ->
        if (uri == null) return@registerForActivityResult
        try {
            val mime = contentResolver.getType(uri) ?: "image/png"
            val bytes = contentResolver.openInputStream(uri)?.use { it.readBytes() } ?: return@registerForActivityResult
            if (bytes.size > 6 * 1024 * 1024) {
                showNativeToast("La imagen supera el límite de 6 MB")
                return@registerForActivityResult
            }
            val dataUrl = "data:$mime;base64,${Base64.encodeToString(bytes, Base64.NO_WRAP)}"
            val payload = JSONObject().put("dataUrl", dataUrl).toString()
            dispatchToJs("onNativeImagePicked", payload)
        } catch (e: Exception) {
            showNativeToast("No se pudo cargar la imagen")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, true)

        repository = DocumentRepository(applicationContext)

        webView = WebView(this)
        setContentView(webView)

        // Ensure clean insets handling for status bar / IME keyboard
        ViewCompat.setOnApplyWindowInsetsListener(webView) { view, insets ->
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime() or WindowInsetsCompat.Type.systemBars())
            view.setPadding(ime.left, 0, ime.right, ime.bottom)
            insets
        }

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            setSupportZoom(false)
            builtInZoomControls = false
            displayZoomControls = false
            textZoom = 100
            cacheMode = WebSettings.LOAD_DEFAULT
            mediaPlaybackRequiresUserGesture = true
        }

        webView.addJavascriptInterface(DulosWebBridge(this, repository), "AndroidBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun shouldInterceptRequest(
                view: WebView,
                request: WebResourceRequest
            ): WebResourceResponse? {
                return assetLoader.shouldInterceptRequest(request.url)
            }

            override fun shouldOverrideUrlLoading(
                view: WebView,
                request: WebResourceRequest
            ): Boolean {
                // Keep all internal app navigation inside the offline WebView
                val host = request.url.host.orEmpty()
                return host != "appassets.androidplatform.net"
            }

            override fun onPageFinished(view: WebView, url: String) {
                super.onPageFinished(view, url)
                webReady = true
                pendingIntentDocId?.let { docId ->
                    pendingIntentDocId = null
                    val payload = JSONObject().put("id", docId).toString()
                    dispatchToJs("onNativeDocumentOpened", payload)
                }
            }
        }

        setupBackNavigation()
        handleIncomingIntent(intent)

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleIncomingIntent(intent)
    }

    private fun handleIncomingIntent(intent: Intent?) {
        if (intent?.action == Intent.ACTION_VIEW && intent.data != null) {
            val uri = intent.data!!
            takePersistablePermissionSafe(uri)
            val entry = repository.registerOrUpdateSafUri(uri)
            val docId = entry.optString("id")
            if (webReady) {
                dispatchToJs("onNativeDocumentOpened", entry.toString())
            } else {
                pendingIntentDocId = docId
            }
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!webReady) {
                    finish()
                    return
                }
                webView.evaluateJavascript(
                    "(function(){ return window.DulosApp && window.DulosApp.onAndroidBack ? window.DulosApp.onAndroidBack() : 'exit'; })()"
                ) { raw ->
                    val cleaned = raw?.trim('"')
                    if (cleaned == "exit") {
                        exitApplication()
                    }
                }
            }
        })
    }

    fun launchOpenDocumentPicker() {
        // Include common document MIME types plus */* so devices with non-standard MIME registries
        // still allow picking .docx, .doc, .rtf, and .txt files cleanly.
        openDocumentLauncher.launch(
            arrayOf(
                "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                "application/msword",
                "application/rtf",
                "text/rtf",
                "text/plain",
                "application/octet-stream",
                "*/*"
            )
        )
    }

    fun launchSaveAsPicker(
        suggestedName: String,
        mimeType: String,
        base64Data: String,
        preview: String
    ) {
        pendingSaveAsBase64 = base64Data
        pendingSaveAsPreview = preview
        val intent = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE)
            type = mimeType.ifBlank { "application/octet-stream" }
            putExtra(Intent.EXTRA_TITLE, suggestedName)
        }
        createDocumentLauncher.launch(intent)
    }

    fun launchImagePicker() {
        imagePickerLauncher.launch("image/*")
    }

    @SuppressLint("SetJavaScriptEnabled")
    fun printOrExportHtmlToPdf(documentTitle: String, printableHtml: String) {
        val safeTitle = documentTitle.ifBlank { "Documento Dulos Doc" }
        val pwv = WebView(this)
        pwv.settings.javaScriptEnabled = false
        pwv.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView, url: String) {
                val printManager = getSystemService(Context.PRINT_SERVICE) as PrintManager
                val adapter = view.createPrintDocumentAdapter(safeTitle)
                val attributes = PrintAttributes.Builder()
                    .setMediaSize(PrintAttributes.MediaSize.NA_LETTER)
                    .setResolution(PrintAttributes.Resolution("pdf", "pdf", 300, 300))
                    .setMinMargins(PrintAttributes.Margins.NO_MARGINS)
                    .build()
                printManager.print("Dulos Doc - $safeTitle", adapter, attributes)
                printWebView = null
            }
        }
        printWebView = pwv
        pwv.loadDataWithBaseURL(
            "https://appassets.androidplatform.net/assets/www/",
            printableHtml,
            "text/html",
            "UTF-8",
            null
        )
    }

    fun shareDocumentById(docId: String) {
        val pair = repository.getShareableFile(docId)
        if (pair == null) {
            showNativeToast("No se pudo preparar el archivo para compartir")
            return
        }
        val (file, mime) = pair
        val uri = FileProvider.getUriForFile(this, "${BuildConfig.APPLICATION_ID}.fileprovider", file)
        val shareIntent = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        startActivity(Intent.createChooser(shareIntent, "Compartir documento"))
    }

    fun copyTextToClipboard(text: String) {
        if (text.isBlank()) {
            showNativeToast("Selecciona primero el texto que deseas copiar")
            return
        }
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Dulos Doc", text))
        showNativeToast("Texto copiado al portapapeles")
    }

    fun sharePlainText(text: String, subject: String) {
        if (text.isBlank()) {
            showNativeToast("Selecciona primero el texto que deseas compartir")
            return
        }
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, text)
            if (subject.isNotBlank()) {
                putExtra(Intent.EXTRA_SUBJECT, subject)
            }
        }
        startActivity(Intent.createChooser(sendIntent, "Compartir texto seleccionado"))
    }

    /**
     * Round-trip Google Translate integration:
     * 1) Prefers official Google Translate app via ACTION_PROCESS_TEXT or ACTION_SEND
     *    in the SAME task stack (no FLAG_ACTIVITY_NEW_TASK) so Back returns straight to Dulos Doc.
     * 2) Falls back to an in-app Chrome Custom Tab pre-filled with the selected text.
     */
    fun openGoogleTranslate(text: String) {
        val clean = text.trim()
        if (clean.isEmpty()) {
            showNativeToast("Selecciona primero el texto que deseas traducir")
            return
        }

        val translatePkg = "com.google.android.apps.translate"

        // 1. Official Android Google Translate overlay/activity via ACTION_PROCESS_TEXT
        val processIntent = Intent(Intent.ACTION_PROCESS_TEXT).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_PROCESS_TEXT, clean)
            putExtra(Intent.EXTRA_PROCESS_TEXT_READONLY, true)
            setPackage(translatePkg)
        }
        if (processIntent.resolveActivity(packageManager) != null) {
            runCatching {
                startActivity(processIntent)
                return
            }
        }

        // 2. Official Google Translate app via ACTION_SEND
        val sendIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, clean)
            setPackage(translatePkg)
        }
        if (sendIntent.resolveActivity(packageManager) != null) {
            runCatching {
                startActivity(sendIntent)
                return
            }
        }

        // 3. Round-trip Chrome Custom Tab pre-filled with the exact selected text
        val url = "https://translate.google.com/?sl=auto&tl=es&op=translate&text=${Uri.encode(clean.take(4500))}"
        launchRoundTripCustomTab(url)
    }

    /**
     * Round-trip Gemini integration:
     * Builds an explanation prompt for the selected passage, copies it to the clipboard,
     * and launches Gemini in the SAME task stack (app via ACTION_SEND so the prompt is
     * pasted directly into Gemini's chat composer, or Chrome Custom Tab fallback) so pressing
     * Android Back returns the user immediately to Dulos Doc.
     */
    fun openGeminiExplain(selectedText: String, documentTitle: String) {
        val clean = selectedText.trim()
        if (clean.isEmpty()) {
            showNativeToast("Selecciona primero la parte del texto para consultar en Gemini")
            return
        }

        val prompt = buildString {
            append("Explícame de forma clara, detallada y fácil de entender el siguiente texto")
            if (documentTitle.isNotBlank()) {
                append(" (del documento \"$documentTitle\")")
            }
            append(":\n\n\"")
            append(clean)
            append("\"")
        }

        // Always copy the prompt to clipboard as backup so the user can paste it anytime
        val clipboard = getSystemService(Context.CLIPBOARD_SERVICE) as ClipboardManager
        clipboard.setPrimaryClip(ClipData.newPlainText("Prompt Gemini - Dulos Doc", prompt))

        val geminiPkg = "com.google.android.apps.bard"

        // 1. Send prompt directly to official Gemini app chat composer (same task stack for Back return)
        val geminiShareIntent = Intent(Intent.ACTION_SEND).apply {
            type = "text/plain"
            putExtra(Intent.EXTRA_TEXT, prompt)
            setPackage(geminiPkg)
        }
        if (geminiShareIntent.resolveActivity(packageManager) != null) {
            runCatching {
                showNativeToast("Abriendo Gemini con el prompt listo...")
                startActivity(geminiShareIntent)
                return
            }
        }

        // 2. If Gemini app is installed but does not expose ACTION_SEND, launch it with prompt in clipboard
        val geminiLaunch = packageManager.getLaunchIntentForPackage(geminiPkg)
        if (geminiLaunch != null) {
            geminiLaunch.flags = geminiLaunch.flags and Intent.FLAG_ACTIVITY_NEW_TASK.inv()
            runCatching {
                showNativeToast("Prompt copiado al portapapeles. Pégalo en el chat de Gemini")
                startActivity(geminiLaunch)
                return
            }
        }

        // 3. Round-trip Chrome Custom Tab to Gemini web chat (supports full Google session + Back return)
        showNativeToast("Prompt copiado al portapapeles. Pégalo en el chat de Gemini")
        launchRoundTripCustomTab("https://gemini.google.com/app")
    }

    private fun launchRoundTripCustomTab(url: String) {
        val uri = Uri.parse(url)
        val brandColor = ContextCompat.getColor(this, R.color.brand_primary)
        val colorParams = CustomTabColorSchemeParams.Builder()
            .setToolbarColor(brandColor)
            .build()
        val customTabsIntent = CustomTabsIntent.Builder()
            .setDefaultColorSchemeParams(colorParams)
            .setShowTitle(true)
            .setUrlBarHidingEnabled(false)
            .build()
        runCatching {
            customTabsIntent.launchUrl(this, uri)
        }.onFailure {
            runCatching {
                startActivity(Intent(Intent.ACTION_VIEW, uri))
            }.onFailure {
                showNativeToast("No se encontró un navegador disponible en el dispositivo")
            }
        }
    }

    fun startVoiceDictation(languageTag: String) {
        dictationLanguage = languageTag.ifBlank { "es-419" }
        preferOfflineSpeech = false
        val hasPerm = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.RECORD_AUDIO
        ) == PackageManager.PERMISSION_GRANTED
        if (!hasPerm) {
            audioPermissionLauncher.launch(Manifest.permission.RECORD_AUDIO)
            return
        }
        beginSpeechRecognitionSession()
    }

    fun stopVoiceDictation() {
        isDictating = false
        restartDictationRunnable?.let { mainHandler.removeCallbacks(it) }
        restartDictationRunnable = null
        runCatching { speechRecognizer?.stopListening() }
        runCatching { speechRecognizer?.cancel() }
        emitDictationState(false, "Dictado detenido", false)
    }

    private fun buildSpeechIntent(offlineOnly: Boolean): Intent {
        return Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).apply {
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE, dictationLanguage)
            putExtra(RecognizerIntent.EXTRA_LANGUAGE_PREFERENCE, dictationLanguage)
            putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true)
            putExtra(RecognizerIntent.EXTRA_MAX_RESULTS, 1)
            putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, packageName)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_COMPLETE_SILENCE_LENGTH_MILLIS, 2200L)
            putExtra(RecognizerIntent.EXTRA_SPEECH_INPUT_POSSIBLY_COMPLETE_SILENCE_LENGTH_MILLIS, 1800L)
            if (offlineOnly) {
                putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                putExtra(
                    RecognizerIntent.EXTRA_ENABLE_FORMATTING,
                    RecognizerIntent.FORMATTING_OPTIMIZE_QUALITY
                )
            }
        }
    }

    private fun beginSpeechRecognitionSession() {
        if (!SpeechRecognizer.isRecognitionAvailable(this)) {
            // Fallback to system voice input activity if continuous service is unavailable
            val fallbackIntent = buildSpeechIntent(false).apply {
                putExtra(RecognizerIntent.EXTRA_PROMPT, "Habla para dictar en Dulos Doc...")
            }
            runCatching {
                isDictating = true
                emitDictationState(true, "Escuchando...", false)
                fallbackSpeechLauncher.launch(fallbackIntent)
            }.onFailure {
                isDictating = false
                emitDictationState(false, "Reconocimiento de voz no disponible en este dispositivo", true)
                showNativeToast("Este dispositivo no cuenta con servicio de reconocimiento de voz")
            }
            return
        }

        isDictating = true
        ensureSpeechRecognizer()
        emitDictationState(true, "Escuchando...", false)
        startListeningOnce()
    }

    private fun ensureSpeechRecognizer() {
        if (speechRecognizer != null) return
        val sr = SpeechRecognizer.createSpeechRecognizer(this)
        sr.setRecognitionListener(object : RecognitionListener {
            override fun onReadyForSpeech(params: Bundle?) {
                if (isDictating) emitDictationState(true, "Escuchando... habla con naturalidad", false)
            }

            override fun onBeginningOfSpeech() {
                if (isDictating) emitDictationState(true, "Captando voz...", false)
            }

            override fun onRmsChanged(rmsdB: Float) = Unit
            override fun onBufferReceived(buffer: ByteArray?) = Unit

            override fun onEndOfSpeech() {
                if (isDictating) emitDictationState(true, "Procesando ortografía...", false)
            }

            override fun onError(error: Int) {
                if (!isDictating) return
                when (error) {
                    SpeechRecognizer.ERROR_NO_MATCH,
                    SpeechRecognizer.ERROR_SPEECH_TIMEOUT -> {
                        scheduleNextDictationCycle(350L)
                    }
                    SpeechRecognizer.ERROR_NETWORK,
                    SpeechRecognizer.ERROR_NETWORK_TIMEOUT -> {
                        if (!preferOfflineSpeech) {
                            preferOfflineSpeech = true
                            emitDictationState(true, "Sin red · Intentando dictado offline...", false)
                            scheduleNextDictationCycle(400L)
                        } else {
                            isDictating = false
                            emitDictationState(false, "Sin conexión y sin paquete de voz offline instalado", true)
                        }
                    }
                    SpeechRecognizer.ERROR_RECOGNIZER_BUSY -> {
                        scheduleNextDictationCycle(600L)
                    }
                    SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS -> {
                        isDictating = false
                        emitDictationState(false, "Permiso de micrófono requerido", true)
                    }
                    else -> {
                        scheduleNextDictationCycle(500L)
                    }
                }
            }

            override fun onResults(results: Bundle?) {
                val matches = results?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val finalSpoken = matches?.firstOrNull().orEmpty().trim()
                if (finalSpoken.isNotEmpty()) {
                    dispatchToJs("onVoiceDictationFinal", JSONObject().put("text", finalSpoken).toString())
                }
                if (isDictating) {
                    scheduleNextDictationCycle(320L)
                }
            }

            override fun onPartialResults(partialResults: Bundle?) {
                if (!isDictating) return
                val matches = partialResults?.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION)
                val partial = matches?.firstOrNull().orEmpty().trim()
                if (partial.isNotEmpty()) {
                    dispatchToJs("onVoiceDictationPartial", JSONObject().put("text", partial).toString())
                }
            }

            override fun onEvent(eventType: Int, params: Bundle?) = Unit
        })
        speechRecognizer = sr
    }

    private fun startListeningOnce() {
        if (!isDictating) return
        runCatching {
            speechRecognizer?.startListening(buildSpeechIntent(preferOfflineSpeech))
        }.onFailure {
            isDictating = false
            emitDictationState(false, "No se pudo iniciar el micrófono", true)
        }
    }

    private fun scheduleNextDictationCycle(delayMs: Long) {
        restartDictationRunnable?.let { mainHandler.removeCallbacks(it) }
        val r = Runnable {
            if (isDictating) startListeningOnce()
        }
        restartDictationRunnable = r
        mainHandler.postDelayed(r, delayMs)
    }

    private fun emitDictationState(active: Boolean, status: String, isError: Boolean) {
        val payload = JSONObject().apply {
            put("active", active)
            put("status", status)
            put("isError", isError)
        }.toString()
        dispatchToJs("onVoiceDictationState", payload)
    }

    fun exitApplication() {
        stopVoiceDictation()
        finishAndRemoveTask()
    }

    fun showNativeToast(message: String) {
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    private fun takePersistablePermissionSafe(uri: Uri) {
        val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
        runCatching {
            contentResolver.takePersistableUriPermission(uri, flags)
        }.onFailure {
            runCatching {
                contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            }
        }
    }

    private fun dispatchToJs(handlerName: String, jsonPayload: String) {
        val escaped = JSONObject.quote(jsonPayload)
        webView.post {
            webView.evaluateJavascript(
                "window.DulosApp && window.DulosApp.$handlerName && window.DulosApp.$handlerName(JSON.parse($escaped));",
                null
            )
        }
    }

    override fun onPause() {
        if (isDictating) stopVoiceDictation()
        super.onPause()
    }

    override fun onDestroy() {
        stopVoiceDictation()
        speechRecognizer?.destroy()
        speechRecognizer = null
        printWebView?.destroy()
        printWebView = null
        webView.destroy()
        super.onDestroy()
    }
}
