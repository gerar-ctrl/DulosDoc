package com.dulos.doc

import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.charset.Charset

/**
 * Self-contained offline parser for legacy binary .doc (OLE2 Compound File Binary Format) files.
 * Also sniffs files with a .doc extension that are actually DOCX (ZIP), RTF, or HTML.
 */
object LegacyDocExtractor {

    data class DetectionResult(
        val actualFormat: String, // "docx", "rtf", "html", "doc_ole", "txt"
        val extractedHtml: String? = null
    )

    fun inspectAndExtract(bytes: ByteArray): DetectionResult {
        if (bytes.size >= 4 &&
            bytes[0] == 0x50.toByte() &&
            bytes[1] == 0x4B.toByte() &&
            bytes[2] == 0x03.toByte() &&
            bytes[3] == 0x04.toByte()
        ) {
            return DetectionResult("docx")
        }

        val headStr = String(bytes, 0, minOf(bytes.size, 256), Charsets.ISO_8859_1).trimStart()
        if (headStr.startsWith("{\\rtf", ignoreCase = true)) {
            return DetectionResult("rtf")
        }
        if (headStr.startsWith("<html", ignoreCase = true) ||
            headStr.startsWith("<!doctype html", ignoreCase = true)
        ) {
            val html = String(bytes, Charsets.UTF_8)
            return DetectionResult("html", html)
        }

        // OLE2 Compound Binary File signature: D0 CF 11 E0 A1 B1 1A E1
        val isOle = bytes.size >= 512 &&
            bytes[0] == 0xD0.toByte() &&
            bytes[1] == 0xCF.toByte() &&
            bytes[2] == 0x11.toByte() &&
            bytes[3] == 0xE0.toByte() &&
            bytes[4] == 0xA1.toByte() &&
            bytes[5] == 0xB1.toByte() &&
            bytes[6] == 0x1A.toByte() &&
            bytes[7] == 0xE1.toByte()

        if (!isOle) {
            val plain = String(bytes, Charsets.UTF_8)
            return DetectionResult("txt", plainTextToHtml(plain))
        }

        val extracted = runCatching { extractFromOle2(bytes) }.getOrNull()
        val finalText = if (!extracted.isNullOrBlank()) {
            extracted
        } else {
            extractFallbackText(bytes)
        }
        return DetectionResult("doc_ole", docRawTextToHtml(finalText))
    }

    private fun extractFromOle2(bytes: ByteArray): String? {
        val bb = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        val sectorShift = bb.getShort(0x1E).toInt() and 0xFFFF
        val miniSectorShift = bb.getShort(0x20).toInt() and 0xFFFF
        val sectorSize = 1 shl sectorShift
        val miniSectorSize = 1 shl miniSectorShift
        if (sectorSize != 512 && sectorSize != 4096) return null

        val firstDirSector = bb.getInt(0x30)
        val miniCutoff = bb.getInt(0x38)
        val firstMiniFatSector = bb.getInt(0x3C)
        val firstDifatSector = bb.getInt(0x44)
        val numDifatSectors = bb.getInt(0x48)

        // Collect FAT sector numbers from header DIFAT (109 entries at offset 0x4C)
        val fatSectors = mutableListOf<Int>()
        for (i in 0 until 109) {
            val sec = bb.getInt(0x4C + i * 4)
            if (sec >= 0) fatSectors.add(sec)
        }
        var difatSec = firstDifatSector
        var difatRemaining = numDifatSectors
        while (difatSec >= 0 && difatRemaining > 0) {
            val off = (difatSec + 1) * sectorSize
            if (off + sectorSize > bytes.size) break
            val entriesPerSec = (sectorSize / 4) - 1
            for (i in 0 until entriesPerSec) {
                val sec = bb.getInt(off + i * 4)
                if (sec >= 0) fatSectors.add(sec)
            }
            difatSec = bb.getInt(off + entriesPerSec * 4)
            difatRemaining--
        }

        // Build FAT table
        val fat = mutableListOf<Int>()
        for (fSec in fatSectors) {
            val off = (fSec + 1) * sectorSize
            if (off + sectorSize > bytes.size) continue
            for (i in 0 until sectorSize / 4) {
                fat.add(bb.getInt(off + i * 4))
            }
        }

        fun readChain(startSector: Int, maxLen: Int = Int.MAX_VALUE): ByteArray {
            val out = ArrayList<Byte>()
            var cur = startSector
            val visited = HashSet<Int>()
            while (cur >= 0 && cur < fat.size && visited.add(cur) && out.size < maxLen) {
                val off = (cur + 1) * sectorSize
                if (off < 0 || off + sectorSize > bytes.size) break
                val take = minOf(sectorSize, maxLen - out.size)
                for (i in 0 until take) out.add(bytes[off + i])
                cur = fat[cur]
            }
            return out.toByteArray()
        }

        // Read Directory Stream
        val dirBytes = readChain(firstDirSector)
        val dirBb = ByteBuffer.wrap(dirBytes).order(ByteOrder.LITTLE_ENDIAN)

        data class DirEntry(val name: String, val type: Int, val startSec: Int, val size: Int)
        val entries = mutableListOf<DirEntry>()
        var offset = 0
        while (offset + 128 <= dirBytes.size) {
            val nameLen = dirBb.getShort(offset + 64).toInt() and 0xFFFF
            val type = dirBytes[offset + 66].toInt() and 0xFF
            val startSec = dirBb.getInt(offset + 116)
            val size = dirBb.getInt(offset + 120)
            if (type != 0 && nameLen in 2..64) {
                val nameStr = String(dirBytes, offset, nameLen - 2, Charsets.UTF_16LE)
                entries.add(DirEntry(nameStr, type, startSec, size))
            }
            offset += 128
        }

        val root = entries.firstOrNull { it.type == 5 }
        val miniStream = if (root != null && root.startSec >= 0) readChain(root.startSec, root.size) else ByteArray(0)
        val miniFatBytes = if (firstMiniFatSector >= 0) readChain(firstMiniFatSector) else ByteArray(0)
        val miniFat = IntArray(miniFatBytes.size / 4)
        if (miniFat.isNotEmpty()) {
            val mbb = ByteBuffer.wrap(miniFatBytes).order(ByteOrder.LITTLE_ENDIAN)
            for (i in miniFat.indices) miniFat[i] = mbb.getInt(i * 4)
        }

        fun readStream(entry: DirEntry): ByteArray {
            if (entry.size < miniCutoff && miniStream.isNotEmpty() && miniFat.isNotEmpty()) {
                val out = ArrayList<Byte>(entry.size)
                var cur = entry.startSec
                val visited = HashSet<Int>()
                while (cur >= 0 && cur < miniFat.size && visited.add(cur) && out.size < entry.size) {
                    val off = cur * miniSectorSize
                    if (off + miniSectorSize > miniStream.size) break
                    val take = minOf(miniSectorSize, entry.size - out.size)
                    for (i in 0 until take) out.add(miniStream[off + i])
                    cur = miniFat[cur]
                }
                return out.toByteArray()
            }
            return readChain(entry.startSec, entry.size)
        }

        val wordDocEntry = entries.firstOrNull { it.name == "WordDocument" } ?: return null
        val wordDoc = readStream(wordDocEntry)
        if (wordDoc.size < 0x1B0) return null

        val wbb = ByteBuffer.wrap(wordDoc).order(ByteOrder.LITTLE_ENDIAN)
        val flags = wbb.getShort(0x0A).toInt() and 0xFFFF
        val isEncrypted = (flags and 0x0100) != 0
        if (isEncrypted) return null

        val use1Table = (flags and 0x0200) != 0
        val tableName = if (use1Table) "1Table" else "0Table"
        val tableEntry = entries.firstOrNull { it.name == tableName } ?: return null
        val tableStream = readStream(tableEntry)

        // Read ccpText (character count of main document) at FIB offset 0x004C
        val ccpText = wbb.getInt(0x004C)
        // Read fcClx and lcbClx at FibRgFcLcb97 (offset 0x01A2 in WordDocument)
        val fcClx = wbb.getInt(0x01A2)
        val lcbClx = wbb.getInt(0x01A6)
        if (fcClx < 0 || lcbClx <= 0 || fcClx + lcbClx > tableStream.size) return null

        // Walk Clx structure to locate PlcPcd (type 0x02)
        var pos = fcClx
        val end = fcClx + lcbClx
        val tbb = ByteBuffer.wrap(tableStream).order(ByteOrder.LITTLE_ENDIAN)
        while (pos < end) {
            val clxt = tableStream[pos].toInt() and 0xFF
            pos++
            if (clxt == 0x01) {
                if (pos + 2 > end) break
                val cbGrpprl = tbb.getShort(pos).toInt() and 0xFFFF
                pos += 2 + cbGrpprl
            } else if (clxt == 0x02) {
                if (pos + 4 > end) break
                val lcbPlcPcd = tbb.getInt(pos)
                pos += 4
                if (lcbPlcPcd <= 0 || pos + lcbPlcPcd > end) break

                // PlcPcd has (n + 1) 4-byte CPs followed by n 8-byte PCDs
                val pieceCount = (lcbPlcPcd - 4) / 12
                if (pieceCount <= 0) break
                val cpBase = pos
                val pcdBase = pos + (pieceCount + 1) * 4

                val cp1252 = Charset.forName("windows-1252")
                val sb = StringBuilder()
                for (i in 0 until pieceCount) {
                    val cpStart = tbb.getInt(cpBase + i * 4)
                    val cpEnd = tbb.getInt(cpBase + (i + 1) * 4)
                    if (ccpText > 0 && cpStart >= ccpText) break
                    val charCount = minOf(cpEnd, if (ccpText > 0) ccpText else cpEnd) - cpStart
                    if (charCount <= 0) continue

                    val fcRaw = tbb.getInt(pcdBase + i * 8 + 2)
                    val isAnsi = (fcRaw and 0x40000000) != 0
                    val fc = fcRaw and 0x3FFFFFFF
                    if (isAnsi) {
                        val byteOffset = fc / 2
                        val byteLen = charCount
                        if (byteOffset >= 0 && byteOffset + byteLen <= wordDoc.size) {
                            sb.append(String(wordDoc, byteOffset, byteLen, cp1252))
                        }
                    } else {
                        val byteOffset = fc
                        val byteLen = charCount * 2
                        if (byteOffset >= 0 && byteOffset + byteLen <= wordDoc.size) {
                            sb.append(String(wordDoc, byteOffset, byteLen, Charsets.UTF_16LE))
                        }
                    }
                }
                return sb.toString()
            } else {
                break
            }
        }
        return null
    }

    private fun extractFallbackText(bytes: ByteArray): String {
        val sb = StringBuilder()
        var current = StringBuilder()
        var i = 0
        while (i + 1 < bytes.size) {
            val ch = ((bytes[i + 1].toInt() and 0xFF) shl 8) or (bytes[i].toInt() and 0xFF)
            val c = ch.toChar()
            if (c == '\r' || c == '\n' || c == '\t' || (ch in 32..126) || (ch in 160..255)) {
                current.append(c)
            } else {
                if (current.length >= 12) {
                    sb.append(current).append('\r')
                }
                current = StringBuilder()
            }
            i += 2
        }
        if (current.length >= 12) sb.append(current)
        return sb.toString()
    }

    private fun docRawTextToHtml(raw: String): String {
        val cleaned = raw
            .replace("\u0013", "")
            .replace("\u0014", "")
            .replace("\u0015", "")
            .replace("\u0001", "")
            .replace("\u0008", "")
            .replace("\u000C", "\r---PAGEBREAK---\r")
            .replace("\r\n", "\r")
            .replace("\n", "\r")

        val lines = cleaned.split('\r')
        val out = StringBuilder()
        val pendingTableRows = mutableListOf<List<String>>()

        fun flushTable() {
            if (pendingTableRows.isEmpty()) return
            out.append("<table class=\"dulos-table\"><tbody>")
            for (row in pendingTableRows) {
                out.append("<tr>")
                for (cell in row) {
                    out.append("<td><p>").append(escapeHtml(cell.trim())).append("</p></td>")
                }
                out.append("</tr>")
            }
            out.append("</tbody></table>")
            pendingTableRows.clear()
        }

        val currentRow = mutableListOf<String>()
        for (line in lines) {
            if (line == "---PAGEBREAK---") {
                flushTable()
                out.append("<div data-page-break=\"true\" class=\"dulos-page-break\"><span>Salto de página</span></div>")
                continue
            }
            if (line.contains('\u0007')) {
                val parts = line.split('\u0007')
                val cellText = parts.firstOrNull().orEmpty().replace('\u000B', '\n')
                if (cellText.isEmpty() && currentRow.isNotEmpty()) {
                    pendingTableRows.add(currentRow.toList())
                    currentRow.clear()
                } else {
                    currentRow.add(cellText)
                }
            } else {
                if (currentRow.isNotEmpty()) {
                    pendingTableRows.add(currentRow.toList())
                    currentRow.clear()
                }
                flushTable()
                val trimmed = line.replace('\u000B', ' ').trim()
                if (trimmed.isNotEmpty()) {
                    out.append("<p>").append(escapeHtml(trimmed)).append("</p>")
                }
            }
        }
        if (currentRow.isNotEmpty()) {
            pendingTableRows.add(currentRow.toList())
        }
        flushTable()

        return if (out.isEmpty()) "<p></p>" else out.toString()
    }

    private fun plainTextToHtml(text: String): String {
        val lines = text.replace("\r\n", "\n").replace("\r", "\n").split('\n')
        return lines.joinToString("") { line ->
            if (line.isBlank()) "<p></p>" else "<p>${escapeHtml(line)}</p>"
        }
    }

    private fun escapeHtml(s: String): String =
        s.replace("&", "&amp;")
            .replace("<", "&lt;")
            .replace(">", "&gt;")
            .replace("\"", "&quot;")
}
