package com.dulos.doc

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.util.Base64
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.UUID

/**
 * Offline-first repository managing app-private documents, SAF document references,
 * recents history, favorites, and first-launch sample documents.
 */
class DocumentRepository(private val context: Context) {

    private val docsDir: File by lazy {
        File(context.filesDir, "documents").apply { mkdirs() }
    }
    private val indexFile: File by lazy {
        File(context.filesDir, "library.json")
    }

    init {
        ensureSeedDocuments()
    }

    @Synchronized
    fun ensureSeedDocuments() {
        if (indexFile.exists()) return
        val items = JSONArray()
        val now = System.currentTimeMillis()
        val samples = listOf(
            Triple(
                "Guia_Dulos_Doc.docx",
                "Bienvenida a Dulos Doc: guía rápida de lectura, edición profesional y control dual de tipografía.",
                true
            ),
            Triple(
                "Informe_Ejecutivo_Ejemplo.docx",
                "Resumen trimestral con tabla de indicadores, listas estructuradas, encabezados y notas.",
                false
            )
        )

        samples.forEachIndexed { idx, (assetName, preview, fav) ->
            runCatching {
                context.assets.open("samples/$assetName").use { input ->
                    val bytes = input.readBytes()
                    val id = UUID.randomUUID().toString()
                    val localFileName = "${id}_$assetName"
                    File(docsDir, localFileName).writeBytes(bytes)

                    items.put(
                        JSONObject().apply {
                            put("id", id)
                            put("name", assetName)
                            put("format", "docx")
                            put("sourceType", "local")
                            put("uri", localFileName)
                            put("sizeBytes", bytes.size.toLong())
                            put("lastModified", now - idx * 3600_000L)
                            put("lastOpened", now - idx * 1800_000L)
                            put("isFavorite", fav)
                            put("preview", preview)
                        }
                    )
                }
            }
        }
        saveIndex(items)
    }

    @Synchronized
    fun getLibraryJson(): String {
        val arr = loadIndex()
        val valid = JSONArray()
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            val sourceType = obj.optString("sourceType", "local")
            if (sourceType == "local") {
                val f = File(docsDir, obj.optString("uri"))
                if (f.exists()) {
                    obj.put("sizeBytes", f.length())
                    valid.put(obj)
                }
            } else {
                valid.put(obj)
            }
        }
        if (valid.length() != arr.length()) {
            saveIndex(valid)
        }
        return valid.toString()
    }

    @Synchronized
    fun registerOrUpdateSafUri(uri: Uri): JSONObject {
        val uriStr = uri.toString()
        val arr = loadIndex()
        val meta = queryUriMetadata(uri)
        val now = System.currentTimeMillis()

        for (i in 0 until arr.length()) {
            val existing = arr.getJSONObject(i)
            if (existing.optString("sourceType") == "saf" && existing.optString("uri") == uriStr) {
                existing.put("name", meta.first)
                existing.put("format", detectExtension(meta.first))
                if (meta.second > 0) existing.put("sizeBytes", meta.second)
                existing.put("lastOpened", now)
                saveIndex(arr)
                return existing
            }
        }

        val entry = JSONObject().apply {
            put("id", UUID.randomUUID().toString())
            put("name", meta.first)
            put("format", detectExtension(meta.first))
            put("sourceType", "saf")
            put("uri", uriStr)
            put("sizeBytes", meta.second)
            put("lastModified", now)
            put("lastOpened", now)
            put("isFavorite", false)
            put("preview", "Documento del dispositivo")
        }
        arr.put(entry)
        saveIndex(arr)
        return entry
    }

    @Synchronized
    fun readDocument(docId: String): JSONObject {
        val arr = loadIndex()
        val entry = findById(arr, docId)
            ?: return JSONObject().put("ok", false).put("error", "Documento no encontrado")

        val bytes: ByteArray = try {
            if (entry.optString("sourceType") == "local") {
                val f = File(docsDir, entry.optString("uri"))
                if (!f.exists()) {
                    return JSONObject().put("ok", false).put("error", "El archivo local ya no existe")
                }
                f.readBytes()
            } else {
                val uri = Uri.parse(entry.optString("uri"))
                context.contentResolver.openInputStream(uri)?.use { it.readBytes() }
                    ?: return JSONObject().put("ok", false).put("error", "No se pudo leer el archivo seleccionado")
            }
        } catch (e: Exception) {
            return JSONObject().put("ok", false).put("error", e.localizedMessage ?: "Error al leer archivo")
        }

        entry.put("lastOpened", System.currentTimeMillis())
        entry.put("sizeBytes", bytes.size.toLong())
        saveIndex(arr)

        val ext = entry.optString("format", detectExtension(entry.optString("name")))
        val result = JSONObject().apply {
            put("ok", true)
            put("id", entry.optString("id"))
            put("name", entry.optString("name"))
            put("format", ext)
            put("sourceType", entry.optString("sourceType"))
            put("isFavorite", entry.optBoolean("isFavorite", false))
            put("sizeBytes", bytes.size.toLong())
        }

        if (ext == "doc") {
            val detected = LegacyDocExtractor.inspectAndExtract(bytes)
            result.put("detectedFormat", detected.actualFormat)
            if (detected.extractedHtml != null) {
                result.put("legacyHtml", detected.extractedHtml)
            }
            if (detected.actualFormat == "docx" || detected.actualFormat == "rtf") {
                result.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
            }
        } else {
            result.put("detectedFormat", ext)
            result.put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP))
        }
        return result
    }

    @Synchronized
    fun createLocalDocument(
        fileName: String,
        format: String,
        base64Data: String,
        preview: String
    ): JSONObject {
        val cleanName = ensureExtension(fileName.trim().ifEmpty { "Documento_sin_titulo" }, format)
        val bytes = Base64.decode(base64Data, Base64.DEFAULT)
        val id = UUID.randomUUID().toString()
        val localFileName = "${id}_${sanitizeFileName(cleanName)}"
        File(docsDir, localFileName).writeBytes(bytes)

        val now = System.currentTimeMillis()
        val entry = JSONObject().apply {
            put("id", id)
            put("name", cleanName)
            put("format", format.lowercase())
            put("sourceType", "local")
            put("uri", localFileName)
            put("sizeBytes", bytes.size.toLong())
            put("lastModified", now)
            put("lastOpened", now)
            put("isFavorite", false)
            put("preview", preview.take(180))
        }

        val arr = loadIndex()
        arr.put(entry)
        saveIndex(arr)
        return JSONObject().put("ok", true).put("doc", entry)
    }

    @Synchronized
    fun saveDocument(
        docId: String,
        fileName: String,
        format: String,
        base64Data: String,
        preview: String
    ): JSONObject {
        val arr = loadIndex()
        val entry = findById(arr, docId)
            ?: return createLocalDocument(fileName, format, base64Data, preview)

        val bytes = Base64.decode(base64Data, Base64.DEFAULT)
        val now = System.currentTimeMillis()

        return try {
            if (entry.optString("sourceType") == "local") {
                val targetFile = File(docsDir, entry.optString("uri"))
                targetFile.writeBytes(bytes)
            } else {
                val uri = Uri.parse(entry.optString("uri"))
                context.contentResolver.openOutputStream(uri, "wt")?.use { out ->
                    out.write(bytes)
                    out.flush()
                } ?: return JSONObject().put("ok", false).put(
                    "error",
                    "Este archivo es de solo lectura. Usa 'Guardar como' para guardar una copia."
                )
            }
            if (fileName.isNotBlank()) {
                entry.put("name", ensureExtension(fileName.trim(), format))
            }
            entry.put("format", format.lowercase())
            entry.put("sizeBytes", bytes.size.toLong())
            entry.put("lastModified", now)
            entry.put("lastOpened", now)
            if (preview.isNotBlank()) entry.put("preview", preview.take(180))
            saveIndex(arr)
            JSONObject().put("ok", true).put("doc", entry)
        } catch (e: Exception) {
            JSONObject().put("ok", false).put(
                "error",
                "No se pudo sobrescribir el archivo (${e.localizedMessage ?: "permiso denegado"}). Usa 'Guardar como'."
            )
        }
    }

    @Synchronized
    fun writeToSafUri(uri: Uri, base64Data: String, preview: String): JSONObject {
        return try {
            val bytes = Base64.decode(base64Data, Base64.DEFAULT)
            context.contentResolver.openOutputStream(uri, "wt")?.use { out ->
                out.write(bytes)
                out.flush()
            } ?: return JSONObject().put("ok", false).put("error", "No se pudo abrir destino para escritura")

            val entry = registerOrUpdateSafUri(uri)
            val arr = loadIndex()
            val found = findById(arr, entry.getString("id"))
            if (found != null) {
                found.put("sizeBytes", bytes.size.toLong())
                found.put("lastModified", System.currentTimeMillis())
                if (preview.isNotBlank()) found.put("preview", preview.take(180))
                saveIndex(arr)
                JSONObject().put("ok", true).put("doc", found)
            } else {
                JSONObject().put("ok", true).put("doc", entry)
            }
        } catch (e: Exception) {
            JSONObject().put("ok", false).put("error", e.localizedMessage ?: "Error al guardar copia")
        }
    }

    @Synchronized
    fun toggleFavorite(docId: String): JSONObject {
        val arr = loadIndex()
        val entry = findById(arr, docId)
            ?: return JSONObject().put("ok", false).put("error", "Documento no encontrado")
        val next = !entry.optBoolean("isFavorite", false)
        entry.put("isFavorite", next)
        saveIndex(arr)
        return JSONObject().put("ok", true).put("isFavorite", next)
    }

    @Synchronized
    fun renameDocument(docId: String, newName: String): JSONObject {
        val arr = loadIndex()
        val entry = findById(arr, docId)
            ?: return JSONObject().put("ok", false).put("error", "Documento no encontrado")
        val format = entry.optString("format", "docx")
        val finalName = ensureExtension(newName.trim().ifEmpty { "Documento" }, format)
        entry.put("name", finalName)
        entry.put("lastModified", System.currentTimeMillis())
        saveIndex(arr)
        return JSONObject().put("ok", true).put("name", finalName)
    }

    @Synchronized
    fun deleteDocument(docId: String): JSONObject {
        val arr = loadIndex()
        val next = JSONArray()
        var deleted = false
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            if (obj.optString("id") == docId) {
                if (obj.optString("sourceType") == "local") {
                    File(docsDir, obj.optString("uri")).delete()
                }
                deleted = true
            } else {
                next.put(obj)
            }
        }
        saveIndex(next)
        return JSONObject().put("ok", deleted)
    }

    @Synchronized
    fun getShareableFile(docId: String): Pair<File, String>? {
        val arr = loadIndex()
        val entry = findById(arr, docId) ?: return null
        val name = entry.optString("name", "documento.docx")
        val mime = mimeForFormat(entry.optString("format", "docx"))
        if (entry.optString("sourceType") == "local") {
            val f = File(docsDir, entry.optString("uri"))
            return if (f.exists()) Pair(f, mime) else null
        }
        val uri = Uri.parse(entry.optString("uri"))
        val cacheDir = File(context.cacheDir, "shared").apply { mkdirs() }
        val tmp = File(cacheDir, sanitizeFileName(name))
        context.contentResolver.openInputStream(uri)?.use { input ->
            tmp.outputStream().use { output -> input.copyTo(output) }
        } ?: return null
        return Pair(tmp, mime)
    }

    private fun queryUriMetadata(uri: Uri): Pair<String, Long> {
        var name = "Documento.docx"
        var size = 0L
        runCatching {
            context.contentResolver.query(uri, null, null, null, null)?.use { cursor ->
                if (cursor.moveToFirst()) {
                    val nameIdx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                    val sizeIdx = cursor.getColumnIndex(OpenableColumns.SIZE)
                    if (nameIdx >= 0) {
                        val n = cursor.getString(nameIdx)
                        if (!n.isNullOrBlank()) name = n
                    }
                    if (sizeIdx >= 0 && !cursor.isNull(sizeIdx)) {
                        size = cursor.getLong(sizeIdx)
                    }
                }
            }
        }
        return Pair(name, size)
    }

    private fun loadIndex(): JSONArray {
        if (!indexFile.exists()) return JSONArray()
        return runCatching { JSONArray(indexFile.readText(Charsets.UTF_8)) }.getOrElse { JSONArray() }
    }

    private fun saveIndex(arr: JSONArray) {
        indexFile.writeText(arr.toString(2), Charsets.UTF_8)
    }

    private fun findById(arr: JSONArray, id: String): JSONObject? {
        for (i in 0 until arr.length()) {
            val obj = arr.getJSONObject(i)
            if (obj.optString("id") == id) return obj
        }
        return null
    }

    companion object {
        fun detectExtension(fileName: String): String {
            val ext = fileName.substringAfterLast('.', "").lowercase()
            return when (ext) {
                "docx", "doc", "rtf", "txt" -> ext
                else -> "docx"
            }
        }

        fun ensureExtension(name: String, format: String): String {
            val cleanFormat = format.lowercase().trimStart('.')
            return if (name.lowercase().endsWith(".$cleanFormat")) name else "$name.$cleanFormat"
        }

        fun sanitizeFileName(name: String): String =
            name.replace(Regex("[^a-zA-Z0-9._\\-áéíóúÁÉÍÓÚñÑ ]"), "_").take(80)

        fun mimeForFormat(format: String): String = when (format.lowercase()) {
            "docx" -> "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
            "doc" -> "application/msword"
            "rtf" -> "application/rtf"
            "txt" -> "text/plain"
            else -> "application/octet-stream"
        }
    }
}
