package com.dulos.doc

import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * JavascriptInterface bridge exposed as window.AndroidBridge inside the local WebView.
 */
class DulosWebBridge(
    private val activity: MainActivity,
    private val repository: DocumentRepository
) {

    @JavascriptInterface
    fun getLibraryJson(): String = repository.getLibraryJson()

    @JavascriptInterface
    fun readDocument(docId: String): String = repository.readDocument(docId).toString()

    @JavascriptInterface
    fun createLocalDocument(
        fileName: String,
        format: String,
        base64Data: String,
        preview: String
    ): String = repository.createLocalDocument(fileName, format, base64Data, preview).toString()

    @JavascriptInterface
    fun saveDocument(
        docId: String,
        fileName: String,
        format: String,
        base64Data: String,
        preview: String
    ): String = repository.saveDocument(docId, fileName, format, base64Data, preview).toString()

    @JavascriptInterface
    fun toggleFavorite(docId: String): String = repository.toggleFavorite(docId).toString()

    @JavascriptInterface
    fun renameDocument(docId: String, newName: String): String =
        repository.renameDocument(docId, newName).toString()

    @JavascriptInterface
    fun deleteDocument(docId: String): String = repository.deleteDocument(docId).toString()

    @JavascriptInterface
    fun openSystemFilePicker() {
        activity.runOnUiThread { activity.launchOpenDocumentPicker() }
    }

    @JavascriptInterface
    fun saveAsWithSystemPicker(
        suggestedName: String,
        mimeType: String,
        base64Data: String,
        preview: String
    ) {
        activity.runOnUiThread {
            activity.launchSaveAsPicker(suggestedName, mimeType, base64Data, preview)
        }
    }

    @JavascriptInterface
    fun openImagePicker() {
        activity.runOnUiThread { activity.launchImagePicker() }
    }

    @JavascriptInterface
    fun printOrExportPdf(documentTitle: String, printableHtml: String) {
        activity.runOnUiThread {
            activity.printOrExportHtmlToPdf(documentTitle, printableHtml)
        }
    }

    @JavascriptInterface
    fun shareDocument(docId: String) {
        activity.runOnUiThread { activity.shareDocumentById(docId) }
    }

    @JavascriptInterface
    fun copyTextToClipboard(text: String) {
        activity.runOnUiThread { activity.copyTextToClipboard(text) }
    }

    @JavascriptInterface
    fun sharePlainText(text: String, subject: String) {
        activity.runOnUiThread { activity.sharePlainText(text, subject) }
    }

    @JavascriptInterface
    fun openGoogleTranslate(text: String) {
        activity.runOnUiThread { activity.openGoogleTranslate(text) }
    }

    @JavascriptInterface
    fun openGeminiExplain(selectedText: String, documentTitle: String) {
        activity.runOnUiThread { activity.openGeminiExplain(selectedText, documentTitle) }
    }

    @JavascriptInterface
    fun startVoiceDictation(languageTag: String) {
        activity.runOnUiThread { activity.startVoiceDictation(languageTag) }
    }

    @JavascriptInterface
    fun stopVoiceDictation() {
        activity.runOnUiThread { activity.stopVoiceDictation() }
    }

    @JavascriptInterface
    fun requestExitApp() {
        activity.runOnUiThread { activity.exitApplication() }
    }

    @JavascriptInterface
    fun showToast(message: String) {
        activity.runOnUiThread { activity.showNativeToast(message) }
    }

    @JavascriptInterface
    fun getAppInfo(): String {
        return JSONObject().apply {
            put("appName", "Dulos Doc")
            put("versionName", BuildConfig.VERSION_NAME)
            put("versionCode", BuildConfig.VERSION_CODE)
            put("author", "Gerardo Velázquez")
            put("offline", true)
        }.toString()
    }
}
