/* ============================================================================
 * Dulos Doc - Offline Document Engine (.docx, .rtf, .txt, Print/PDF)
 * 100% local using bundled JSZip, mammoth fallback, and DOMPurify.
 * ============================================================================ */
(function (global) {
  'use strict';

  const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const R_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';

  const HIGHLIGHT_TO_HEX = {
    yellow: '#FFF176',
    green: '#B9F6CA',
    cyan: '#84FFFF',
    magenta: '#FF80AB',
    blue: '#82B1FF',
    red: '#FF8A80',
    darkBlue: '#5C6BC0',
    darkCyan: '#26A69A',
    darkGreen: '#66BB6A',
    darkMagenta: '#AB47BC',
    darkRed: '#EF5350',
    darkYellow: '#FDD835',
    darkGray: '#BDBDBD',
    lightGray: '#E0E0E0',
    black: '#212121',
  };

  const PAGE_DIMENSIONS = {
    letter: { w: 12240, h: 15840, css: 'letter' },
    a4: { w: 11906, h: 16838, css: 'A4' },
    legal: { w: 12240, h: 20160, css: 'legal' },
  };

  const MARGIN_TWIPS = {
    normal: { top: 1440, right: 1440, bottom: 1440, left: 1440, css: '2.54cm' },
    narrow: { top: 720, right: 720, bottom: 720, left: 720, css: '1.27cm' },
    moderate: { top: 1440, right: 1080, bottom: 1440, left: 1080, css: '2.54cm 1.91cm' },
    wide: { top: 1440, right: 2160, bottom: 1440, left: 2160, css: '2.54cm 3.81cm' },
  };

  function base64ToUint8Array(base64) {
    const clean = (base64 || '').replace(/\s+/g, '');
    const binary = atob(clean);
    const len = binary.length;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function uint8ArrayToBase64(bytes) {
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < bytes.length; i += chunk) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
    }
    return btoa(binary);
  }

  function escapeXml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function cssColorToHex(color) {
    if (!color) return null;
    const c = String(color).trim();
    if (/^#[0-9a-fA-F]{6}$/.test(c)) return c.slice(1).toUpperCase();
    if (/^#[0-9a-fA-F]{3}$/.test(c)) {
      return (c[1] + c[1] + c[2] + c[2] + c[3] + c[3]).toUpperCase();
    }
    const rgb = c.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgb) {
      const hex = (n) => Math.max(0, Math.min(255, parseInt(n, 10))).toString(16).padStart(2, '0');
      return (hex(rgb[1]) + hex(rgb[2]) + hex(rgb[3])).toUpperCase();
    }
    return null;
  }

  function parseXml(xmlText) {
    return new DOMParser().parseFromString(xmlText, 'application/xml');
  }

  function wAttr(el, name) {
    if (!el) return null;
    return el.getAttributeNS(W_NS, name) || el.getAttribute('w:' + name) || el.getAttribute(name);
  }

  function rAttr(el, name) {
    if (!el) return null;
    return el.getAttributeNS(R_NS, name) || el.getAttribute('r:' + name) || el.getAttribute(name);
  }

  function firstChild(el, localName) {
    if (!el) return null;
    for (let i = 0; i < el.childNodes.length; i++) {
      const n = el.childNodes[i];
      if (n.nodeType === 1 && n.localName === localName) return n;
    }
    return null;
  }

  function childrenByName(el, localName) {
    const out = [];
    if (!el) return out;
    for (let i = 0; i < el.childNodes.length; i++) {
      const n = el.childNodes[i];
      if (n.nodeType === 1 && n.localName === localName) out.push(n);
    }
    return out;
  }

  function guessImageMime(path) {
    const lower = (path || '').toLowerCase();
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.svg')) return 'image/svg+xml';
    return 'image/png';
  }

  /* ==================== DOCX READER (HIGH-FIDELITY OOXML -> RICH HTML) ==================== */
  async function parseDocxToRichModel(arrayBuffer) {
    const zip = await JSZip.loadAsync(arrayBuffer);
    const docEntry = zip.file('word/document.xml');
    if (!docEntry) {
      throw new Error('El archivo .docx no contiene word/document.xml');
    }

    const docXml = parseXml(await docEntry.async('string'));

    // 1. Parse relationships (images, hyperlinks, headers, footers)
    const relsMap = {};
    const relsEntry = zip.file('word/_rels/document.xml.rels');
    if (relsEntry) {
      const relsXml = parseXml(await relsEntry.async('string'));
      const relNodes = relsXml.getElementsByTagName('Relationship');
      for (let i = 0; i < relNodes.length; i++) {
        const rn = relNodes[i];
        const id = rn.getAttribute('Id');
        const target = rn.getAttribute('Target') || '';
        const type = rn.getAttribute('Type') || '';
        const targetMode = rn.getAttribute('TargetMode') || '';
        relsMap[id] = { target, type, targetMode };
      }
    }

    // 2. Load embedded images into data URLs
    const imageMap = {};
    for (const [rId, rel] of Object.entries(relsMap)) {
      if (rel.type.includes('/image')) {
        const normalized = rel.target.startsWith('/')
          ? rel.target.slice(1)
          : rel.target.startsWith('word/')
            ? rel.target
            : 'word/' + rel.target.replace(/^\.\//, '');
        const imgFile = zip.file(normalized);
        if (imgFile) {
          const b64 = await imgFile.async('base64');
          imageMap[rId] = `data:${guessImageMime(normalized)};base64,${b64}`;
        }
      }
    }

    // 3. Parse numbering.xml to differentiate bullet vs ordered lists
    const abstractFmt = {};
    const numIdToFmt = {};
    const numEntry = zip.file('word/numbering.xml');
    if (numEntry) {
      const numXml = parseXml(await numEntry.async('string'));
      const absList = numXml.getElementsByTagNameNS(W_NS, 'abstractNum');
      for (let i = 0; i < absList.length; i++) {
        const absId = wAttr(absList[i], 'abstractNumId');
        const lvls = absList[i].getElementsByTagNameNS(W_NS, 'lvl');
        const fmtEl = lvls.length ? firstChild(lvls[0], 'numFmt') : null;
        abstractFmt[absId] = wAttr(fmtEl, 'val') || 'bullet';
      }
      const nums = numXml.getElementsByTagNameNS(W_NS, 'num');
      for (let i = 0; i < nums.length; i++) {
        const numId = wAttr(nums[i], 'numId');
        const absRef = firstChild(nums[i], 'abstractNumId');
        const absId = wAttr(absRef, 'val');
        numIdToFmt[numId] = abstractFmt[absId] || 'bullet';
      }
    }

    // 4. Parse styles.xml for heading mapping and default font/size
    const styleMap = {};
    const stylesEntry = zip.file('word/styles.xml');
    if (stylesEntry) {
      const stylesXml = parseXml(await stylesEntry.async('string'));
      const styles = stylesXml.getElementsByTagNameNS(W_NS, 'style');
      for (let i = 0; i < styles.length; i++) {
        const st = styles[i];
        const id = wAttr(st, 'styleId');
        const nameEl = firstChild(st, 'name');
        const name = (wAttr(nameEl, 'val') || '').toLowerCase();
        const rPr = firstChild(st, 'rPr');
        const szEl = firstChild(rPr, 'sz');
        const rFonts = firstChild(rPr, 'rFonts');
        const colorEl = firstChild(rPr, 'color');
        styleMap[id] = {
          name,
          fontSizePt: szEl ? parseInt(wAttr(szEl, 'val'), 10) / 2 : null,
          fontFamily: rFonts ? (wAttr(rFonts, 'ascii') || wAttr(rFonts, 'hAnsi')) : null,
          color: colorEl ? wAttr(colorEl, 'val') : null,
        };
      }
    }

    // 5. Extract Header & Footer text if present
    async function extractBandText(kind) {
      const parts = [];
      for (const rel of Object.values(relsMap)) {
        if (rel.type.includes('/' + kind)) {
          const p = rel.target.startsWith('word/') ? rel.target : 'word/' + rel.target.replace(/^\.\//, '');
          const f = zip.file(p);
          if (f) {
            const xml = parseXml(await f.async('string'));
            const texts = Array.from(xml.getElementsByTagNameNS(W_NS, 't'))
              .map((t) => t.textContent || '')
              .join(' ')
              .replace(/\s+/g, ' ')
              .trim();
            if (texts) parts.push(texts);
          }
        }
      }
      return parts.join(' · ');
    }

    const headerText = await extractBandText('header');
    const footerText = await extractBandText('footer');

    // 6. Helper to convert a <w:r> run into HTML
    function renderRun(rEl) {
      const rPr = firstChild(rEl, 'rPr');
      let bold = false;
      let italic = false;
      let underline = false;
      let strike = false;
      let fontFamily = null;
      let fontSizePt = null;
      let color = null;
      let highlight = null;

      if (rPr) {
        const bEl = firstChild(rPr, 'b');
        if (bEl && wAttr(bEl, 'val') !== '0' && wAttr(bEl, 'val') !== 'false') bold = true;
        const iEl = firstChild(rPr, 'i');
        if (iEl && wAttr(iEl, 'val') !== '0' && wAttr(iEl, 'val') !== 'false') italic = true;
        const uEl = firstChild(rPr, 'u');
        if (uEl && wAttr(uEl, 'val') !== 'none') underline = true;
        const sEl = firstChild(rPr, 'strike') || firstChild(rPr, 'dstrike');
        if (sEl && wAttr(sEl, 'val') !== '0' && wAttr(sEl, 'val') !== 'false') strike = true;

        const rFonts = firstChild(rPr, 'rFonts');
        if (rFonts) {
          fontFamily = wAttr(rFonts, 'ascii') || wAttr(rFonts, 'hAnsi') || wAttr(rFonts, 'cs');
        }
        const szEl = firstChild(rPr, 'sz');
        if (szEl) {
          const halfPts = parseInt(wAttr(szEl, 'val'), 10);
          if (Number.isFinite(halfPts) && halfPts > 0) {
            fontSizePt = Math.max(8, Math.min(72, halfPts / 2));
          }
        }
        const cEl = firstChild(rPr, 'color');
        if (cEl) {
          const cVal = wAttr(cEl, 'val');
          if (cVal && cVal !== 'auto' && /^[0-9a-fA-F]{6}$/.test(cVal)) {
            color = '#' + cVal;
          }
        }
        const hlEl = firstChild(rPr, 'highlight');
        if (hlEl) {
          const hlVal = wAttr(hlEl, 'val');
          if (hlVal && hlVal !== 'none') {
            highlight = HIGHLIGHT_TO_HEX[hlVal] || '#FFF176';
          }
        }
        const shdEl = firstChild(rPr, 'shd');
        if (!highlight && shdEl) {
          const fill = wAttr(shdEl, 'fill');
          if (fill && fill !== 'auto' && fill !== 'FFFFFF' && /^[0-9a-fA-F]{6}$/.test(fill)) {
            highlight = '#' + fill;
          }
        }
      }

      let content = '';
      let hasPageBreak = false;

      for (let i = 0; i < rEl.childNodes.length; i++) {
        const child = rEl.childNodes[i];
        if (child.nodeType !== 1) continue;
        const name = child.localName;
        if (name === 't') {
          content += escapeHtml(child.textContent || '');
        } else if (name === 'tab') {
          content += '&emsp;';
        } else if (name === 'br') {
          if (wAttr(child, 'type') === 'page') {
            hasPageBreak = true;
          } else {
            content += '<br>';
          }
        } else if (name === 'drawing' || name === 'pict') {
          const blips = child.getElementsByTagNameNS(A_NS, 'blip');
          if (blips.length > 0) {
            const embedId = rAttr(blips[0], 'embed');
            const src = imageMap[embedId];
            if (src) {
              const extents = child.getElementsByTagName('wp:extent');
              let widthAttr = '';
              if (extents.length) {
                const cx = parseInt(extents[0].getAttribute('cx'), 10);
                if (Number.isFinite(cx) && cx > 0) {
                  const px = Math.min(640, Math.round(cx / 9525));
                  widthAttr = ` width="${px}px"`;
                }
              }
              content += `<img src="${src}" alt="Imagen del documento"${widthAttr}>`;
            }
          }
        }
      }

      if (!content && hasPageBreak) {
        return { html: '', hasPageBreak: true };
      }
      if (!content) return { html: '', hasPageBreak: false };

      // Skip wrapping pure <img> in text spans
      const isPureImg = /^<img\s[^>]+>$/.test(content);
      if (isPureImg) {
        return { html: content, hasPageBreak };
      }

      const styles = [];
      let dataPtAttr = '';
      if (fontFamily) styles.push(`font-family: ${escapeHtml(fontFamily)}`);
      if (fontSizePt) {
        styles.push(`font-size: ${fontSizePt}pt`);
        dataPtAttr = ` data-pt="${fontSizePt}"`;
      }
      if (color) styles.push(`color: ${color}`);

      let wrapped = content;
      if (styles.length) {
        wrapped = `<span style="${styles.join('; ')}"${dataPtAttr}>${wrapped}</span>`;
      }
      if (highlight) {
        wrapped = `<mark data-color="${highlight}" style="background-color: ${highlight}">${wrapped}</mark>`;
      }
      if (strike) wrapped = `<s>${wrapped}</s>`;
      if (underline) wrapped = `<u>${wrapped}</u>`;
      if (italic) wrapped = `<em>${wrapped}</em>`;
      if (bold) wrapped = `<strong>${wrapped}</strong>`;

      return { html: wrapped, hasPageBreak };
    }

    function renderParagraph(pEl) {
      const pPr = firstChild(pEl, 'pPr');
      let tag = 'p';
      let listType = null; // 'ul' | 'ol'
      const pStyles = [];
      let indentAttr = '';

      if (pPr) {
        const pStyleEl = firstChild(pPr, 'pStyle');
        const styleId = wAttr(pStyleEl, 'val') || '';
        const stInfo = styleMap[styleId];
        const lowerStyle = (styleId + ' ' + (stInfo?.name || '')).toLowerCase();
        if (/heading\s*1|t[ií]tulo\s*1|^title\b/.test(lowerStyle)) tag = 'h1';
        else if (/heading\s*2|t[ií]tulo\s*2|^subtitle\b/.test(lowerStyle)) tag = 'h2';
        else if (/heading\s*3|t[ií]tulo\s*3/.test(lowerStyle)) tag = 'h3';
        else if (/heading\s*4|t[ií]tulo\s*4/.test(lowerStyle)) tag = 'h4';

        const numPr = firstChild(pPr, 'numPr');
        if (numPr) {
          const numIdEl = firstChild(numPr, 'numId');
          const numId = wAttr(numIdEl, 'val');
          if (numId && numId !== '0') {
            const fmt = numIdToFmt[numId] || 'bullet';
            listType = fmt === 'bullet' ? 'ul' : 'ol';
          }
        }

        const jcEl = firstChild(pPr, 'jc');
        const jcVal = wAttr(jcEl, 'val');
        if (jcVal === 'center') pStyles.push('text-align: center');
        else if (jcVal === 'right' || jcVal === 'end') pStyles.push('text-align: right');
        else if (jcVal === 'both' || jcVal === 'distribute') pStyles.push('text-align: justify');

        const spacingEl = firstChild(pPr, 'spacing');
        if (spacingEl) {
          const line = parseInt(wAttr(spacingEl, 'line'), 10);
          const rule = wAttr(spacingEl, 'lineRule') || 'auto';
          if (Number.isFinite(line) && line > 0 && rule === 'auto') {
            const mult = Math.max(1.0, Math.min(3.0, Math.round((line / 240) * 100) / 100));
            pStyles.push(`line-height: ${mult}`);
          }
        }

        const indEl = firstChild(pPr, 'ind');
        if (indEl && !listType) {
          const leftTwips = parseInt(wAttr(indEl, 'left') || wAttr(indEl, 'start'), 10);
          if (Number.isFinite(leftTwips) && leftTwips >= 360) {
            const lvl = Math.min(8, Math.round(leftTwips / 480));
            if (lvl > 0) {
              indentAttr = ` data-indent="${lvl}"`;
              pStyles.push(`margin-left: ${lvl * 24}pt`);
            }
          }
        }
      }

      let inner = '';
      let pageBreakAfter = false;

      for (let i = 0; i < pEl.childNodes.length; i++) {
        const ch = pEl.childNodes[i];
        if (ch.nodeType !== 1) continue;
        if (ch.localName === 'r') {
          const res = renderRun(ch);
          inner += res.html;
          if (res.hasPageBreak) pageBreakAfter = true;
        } else if (ch.localName === 'hyperlink') {
          const rId = rAttr(ch, 'id');
          const href = relsMap[rId]?.target || '#';
          let linkInner = '';
          for (const run of childrenByName(ch, 'r')) {
            linkInner += renderRun(run).html;
          }
          if (linkInner) {
            inner += `<a href="${escapeHtml(href)}">${linkInner}</a>`;
          }
        }
      }

      const styleStr = pStyles.length ? ` style="${pStyles.join('; ')}"` : '';
      const html = `<${tag}${styleStr}${indentAttr}>${inner}</${tag}>`;
      return { html, listType, pageBreakAfter };
    }

    function renderTable(tblEl) {
      const rows = childrenByName(tblEl, 'tr');
      let out = '<table class="dulos-table"><tbody>';
      rows.forEach((tr, rowIdx) => {
        const trPr = firstChild(tr, 'trPr');
        const isHeaderRow = rowIdx === 0 && (!!firstChild(trPr, 'tblHeader'));
        out += '<tr>';
        for (const tc of childrenByName(tr, 'tc')) {
          const tcPr = firstChild(tc, 'tcPr');
          const shd = firstChild(tcPr, 'shd');
          const fill = wAttr(shd, 'fill');
          const bgStyle =
            fill && fill !== 'auto' && fill !== 'FFFFFF' && /^[0-9a-fA-F]{6}$/.test(fill)
              ? ` style="background-color: #${fill}"`
              : '';
          const cellTag = isHeaderRow ? 'th' : 'td';
          let cellInner = '';
          for (const p of childrenByName(tc, 'p')) {
            cellInner += renderParagraph(p).html;
          }
          out += `<${cellTag}${bgStyle}>${cellInner || '<p></p>'}</${cellTag}>`;
        }
        out += '</tr>';
      });
      out += '</tbody></table>';
      return out;
    }

    // 7. Walk body children
    const body = docXml.getElementsByTagNameNS(W_NS, 'body')[0];
    let htmlParts = [];
    let activeList = null;

    function closeList() {
      if (activeList) {
        htmlParts.push(`</${activeList}>`);
        activeList = null;
      }
    }

    let layout = { margins: 'normal', orientation: 'portrait', pageSize: 'letter', columns: '1' };

    if (body) {
      for (let i = 0; i < body.childNodes.length; i++) {
        const node = body.childNodes[i];
        if (node.nodeType !== 1) continue;
        if (node.localName === 'p') {
          const res = renderParagraph(node);
          if (res.listType) {
            if (activeList !== res.listType) {
              closeList();
              activeList = res.listType;
              htmlParts.push(`<${activeList}>`);
            }
            htmlParts.push(`<li>${res.html}</li>`);
          } else {
            closeList();
            htmlParts.push(res.html);
          }
          if (res.pageBreakAfter) {
            closeList();
            htmlParts.push('<div data-page-break="true" class="dulos-page-break"><span>Salto de página</span></div>');
          }
        } else if (node.localName === 'tbl') {
          closeList();
          htmlParts.push(renderTable(node));
        } else if (node.localName === 'sectPr') {
          const pgSz = firstChild(node, 'pgSz');
          if (pgSz) {
            const orient = wAttr(pgSz, 'orient');
            if (orient === 'landscape') layout.orientation = 'landscape';
            const h = parseInt(wAttr(pgSz, 'h'), 10);
            if (h > 18000) layout.pageSize = 'legal';
            else if (h > 16200) layout.pageSize = 'a4';
            else layout.pageSize = 'letter';
          }
          const pgMar = firstChild(node, 'pgMar');
          if (pgMar) {
            const left = parseInt(wAttr(pgMar, 'left'), 10);
            if (left <= 900) layout.margins = 'narrow';
            else if (left >= 1900) layout.margins = 'wide';
            else if (left <= 1200) layout.margins = 'moderate';
          }
          const cols = firstChild(node, 'cols');
          if (cols && wAttr(cols, 'num') === '2') layout.columns = '2';
        }
      }
      closeList();
    }

    let html = htmlParts.join('');
    // Fallback to mammoth if custom parser produced empty body on an exotic docx
    if (!html.replace(/<[^>]+>/g, '').trim() && !html.includes('<img') && global.mammoth) {
      const mRes = await global.mammoth.convertToHtml({ arrayBuffer });
      if (mRes && mRes.value) html = mRes.value;
    }

    if (global.DOMPurify) {
      html = global.DOMPurify.sanitize(html, {
        ADD_ATTR: ['data-pt', 'data-indent', 'data-page-break', 'data-color', 'style', 'width'],
      });
    }

    return {
      html: html || '<p></p>',
      headerText,
      footerText,
      layout,
    };
  }

  /* ==================== DOCX WRITER (RICH HTML -> VALID OOXML .docx) ==================== */
  async function buildDocxBase64({ html, headerText = '', footerText = '', layout = {} }) {
    const zip = new JSZip();
    const doc = new DOMParser().parseFromString(`<div id="root">${html || '<p></p>'}</div>`, 'text/html');
    const root = doc.getElementById('root');

    const mediaFiles = []; // { rId, fileName, ext, mime, bytes }
    const hyperlinkRels = []; // { rId, url }
    let nextRelId = 10;

    function registerImage(dataUrl) {
      const m = String(dataUrl || '').match(/^data:image\/([a-zA-Z0-9+.-]+);base64,(.+)$/);
      if (!m) return null;
      let ext = m[1].toLowerCase().replace('jpeg', 'jpg');
      if (ext === 'svg+xml') ext = 'png';
      const rId = `rId${nextRelId++}`;
      const fileName = `image${mediaFiles.length + 1}.${ext}`;
      mediaFiles.push({
        rId,
        fileName,
        ext,
        bytes: base64ToUint8Array(m[2]),
      });
      return rId;
    }

    function registerLink(url) {
      const rId = `rId${nextRelId++}`;
      hyperlinkRels.push({ rId, url });
      return rId;
    }

    function buildRunXml(text, state) {
      const rPrParts = [];
      if (state.fontFamily) {
        const cleanFont = state.fontFamily.split(',')[0].replace(/['"]/g, '').trim();
        if (cleanFont) {
          rPrParts.push(`<w:rFonts w:ascii="${escapeXml(cleanFont)}" w:hAnsi="${escapeXml(cleanFont)}" w:cs="${escapeXml(cleanFont)}"/>`);
        }
      }
      if (state.bold) rPrParts.push('<w:b/>');
      if (state.italic) rPrParts.push('<w:i/>');
      if (state.underline) rPrParts.push('<w:u w:val="single"/>');
      if (state.strike) rPrParts.push('<w:strike/>');
      if (state.colorHex) rPrParts.push(`<w:color w:val="${state.colorHex}"/>`);
      if (state.fontSizePt) {
        const half = Math.max(16, Math.min(144, Math.round(state.fontSizePt * 2)));
        rPrParts.push(`<w:sz w:val="${half}"/><w:szCs w:val="${half}"/>`);
      }
      if (state.highlightHex) {
        rPrParts.push(`<w:shd w:val="clear" w:color="auto" w:fill="${state.highlightHex}"/>`);
      }
      const rPr = rPrParts.length ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';
      return `<w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r>`;
    }

    function buildImageRunXml(rId, widthPx) {
      const px = Math.max(60, Math.min(580, parseInt(widthPx, 10) || 420));
      const cx = px * 9525;
      const cy = Math.round(px * 0.65) * 9525;
      const docPrId = mediaFiles.length;
      return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${docPrId}" name="Imagen ${docPrId}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="Imagen ${docPrId}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rId}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
    }

    function serializeInlineNodes(parentNode, inherited) {
      let xml = '';
      for (let i = 0; i < parentNode.childNodes.length; i++) {
        const node = parentNode.childNodes[i];
        if (node.nodeType === 3) {
          const txt = node.nodeValue || '';
          if (txt.length > 0) xml += buildRunXml(txt, inherited);
        } else if (node.nodeType === 1) {
          const tag = node.tagName.toLowerCase();
          if (tag === 'br') {
            xml += '<w:r><w:br/></w:r>';
            continue;
          }
          if (tag === 'img') {
            const src = node.getAttribute('src');
            const rId = registerImage(src);
            if (rId) {
              const wStyle = node.style?.width || node.getAttribute('width') || '420';
              xml += buildImageRunXml(rId, wStyle);
            }
            continue;
          }
          const next = { ...inherited };
          if (tag === 'strong' || tag === 'b') next.bold = true;
          if (tag === 'em' || tag === 'i') next.italic = true;
          if (tag === 'u') next.underline = true;
          if (tag === 's' || tag === 'del' || tag === 'strike') next.strike = true;
          if (tag === 'mark') {
            const bg = node.getAttribute('data-color') || node.style?.backgroundColor || '#FFF176';
            next.highlightHex = cssColorToHex(bg) || 'FFF176';
          }
          if (node.style?.fontFamily) next.fontFamily = node.style.fontFamily;
          const ptAttr = node.getAttribute('data-pt');
          if (ptAttr && Number.isFinite(parseFloat(ptAttr))) {
            next.fontSizePt = parseFloat(ptAttr);
          } else if (node.style?.fontSize) {
            const fs = node.style.fontSize.trim();
            if (fs.endsWith('pt')) next.fontSizePt = parseFloat(fs);
            else if (fs.endsWith('px')) next.fontSizePt = Math.round((parseFloat(fs) * 72) / 96 * 2) / 2;
          }
          if (node.style?.color) {
            const hex = cssColorToHex(node.style.color);
            if (hex) next.colorHex = hex;
          }
          if (node.style?.backgroundColor && tag !== 'mark') {
            const hex = cssColorToHex(node.style.backgroundColor);
            if (hex && hex !== 'FFFFFF') next.highlightHex = hex;
          }

          if (tag === 'a') {
            const href = node.getAttribute('href') || '';
            if (/^https?:\/\//i.test(href)) {
              const rId = registerLink(href);
              const linkState = { ...next, colorHex: next.colorHex || '2B579A', underline: true };
              xml += `<w:hyperlink r:id="${rId}">${serializeInlineNodes(node, linkState)}</w:hyperlink>`;
              continue;
            }
          }
          xml += serializeInlineNodes(node, next);
        }
      }
      return xml;
    }

    function buildParagraphXml(el, extraOpts = {}) {
      const tag = el.tagName.toLowerCase();
      const pPr = [];
      let defaultRunState = {};

      if (tag === 'h1') {
        pPr.push('<w:pStyle w:val="Heading1"/>');
        defaultRunState = { bold: true, fontSizePt: 20, colorHex: '2B579A' };
      } else if (tag === 'h2') {
        pPr.push('<w:pStyle w:val="Heading2"/>');
        defaultRunState = { bold: true, fontSizePt: 15, colorHex: '1E3F73' };
      } else if (tag === 'h3') {
        pPr.push('<w:pStyle w:val="Heading3"/>');
        defaultRunState = { bold: true, fontSizePt: 13, colorHex: '323130' };
      } else if (tag === 'h4') {
        pPr.push('<w:pStyle w:val="Heading4"/>');
        defaultRunState = { bold: true, fontSizePt: 11.5 };
      } else if (extraOpts.blockquote) {
        pPr.push('<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="2B579A"/></w:pBdr>');
        pPr.push('<w:ind w:left="480"/>');
        defaultRunState = { italic: true, colorHex: '605E5C' };
      }

      if (extraOpts.numId) {
        pPr.push(`<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${extraOpts.numId}"/></w:numPr>`);
      }

      const align = (el.style?.textAlign || '').toLowerCase();
      if (align === 'center') pPr.push('<w:jc w:val="center"/>');
      else if (align === 'right') pPr.push('<w:jc w:val="right"/>');
      else if (align === 'justify') pPr.push('<w:jc w:val="both"/>');

      const lh = parseFloat(el.style?.lineHeight);
      const spacingAttrs = ['w:after="140"'];
      if (Number.isFinite(lh) && lh > 0) {
        spacingAttrs.push(`w:line="${Math.round(lh * 240)}" w:lineRule="auto"`);
      }
      pPr.push(`<w:spacing ${spacingAttrs.join(' ')}/>`);

      const indentLvl = parseInt(el.getAttribute('data-indent') || '0', 10);
      if (indentLvl > 0 && !extraOpts.numId && !extraOpts.blockquote) {
        pPr.push(`<w:ind w:left="${indentLvl * 480}"/>`);
      }

      const runsXml = serializeInlineNodes(el, defaultRunState);
      return `<w:p><w:pPr>${pPr.join('')}</w:pPr>${runsXml}</w:p>`;
    }

    function buildTableXml(tblEl) {
      let xml =
        '<w:tbl><w:tblPr>' +
        '<w:tblW w:w="5000" w:type="pct"/>' +
        '<w:tblBorders>' +
        '<w:top w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>' +
        '<w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>' +
        '<w:bottom w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>' +
        '<w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>' +
        '<w:insideH w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>' +
        '<w:insideV w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>' +
        '</w:tblBorders>' +
        '<w:tblCellMar><w:top w:w="90" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:bottom w:w="90" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tblCellMar>' +
        '</w:tblPr>';

      const rows = tblEl.querySelectorAll('tr');
      rows.forEach((tr) => {
        const hasTh = !!tr.querySelector('th');
        xml += `<w:tr>${hasTh ? '<w:trPr><w:tblHeader/></w:trPr>' : ''}`;
        Array.from(tr.children).forEach((cell) => {
          const isTh = cell.tagName.toLowerCase() === 'th';
          const bgHex = cssColorToHex(cell.style?.backgroundColor) || (isTh ? 'E8EFF8' : null);
          const shd = bgHex ? `<w:shd w:val="clear" w:color="auto" w:fill="${bgHex}"/>` : '';
          let cellContent = '';
          const cellBlocks = Array.from(cell.children).filter((c) => /^(p|h[1-4]|ul|ol)$/i.test(c.tagName));
          if (cellBlocks.length > 0) {
            cellBlocks.forEach((blk) => {
              if (blk.tagName.toLowerCase() === 'ul' || blk.tagName.toLowerCase() === 'ol') {
                const nId = blk.tagName.toLowerCase() === 'ul' ? 1 : 2;
                Array.from(blk.children).forEach((li) => {
                  const p = li.querySelector('p') || li;
                  cellContent += buildParagraphXml(p, { numId: nId });
                });
              } else {
                cellContent += buildParagraphXml(blk);
              }
            });
          } else {
            cellContent = `<w:p>${serializeInlineNodes(cell, isTh ? { bold: true, colorHex: '1E3F73' } : {})}</w:p>`;
          }
          xml += `<w:tc><w:tcPr>${shd}</w:tcPr>${cellContent || '<w:p/>'}</w:tc>`;
        });
        xml += '</w:tr>';
      });

      xml += '</w:tbl>';
      return xml;
    }

    function serializeBlocks(container, extraOpts = {}) {
      let xml = '';
      for (let i = 0; i < container.childNodes.length; i++) {
        const node = container.childNodes[i];
        if (node.nodeType === 3) {
          const t = (node.nodeValue || '').trim();
          if (t) xml += `<w:p>${buildRunXml(t, {})}</w:p>`;
          continue;
        }
        if (node.nodeType !== 1) continue;
        const tag = node.tagName.toLowerCase();
        if (tag === 'p' || /^h[1-4]$/.test(tag)) {
          xml += buildParagraphXml(node, extraOpts);
        } else if (tag === 'blockquote') {
          xml += serializeBlocks(node, { ...extraOpts, blockquote: true });
        } else if (tag === 'ul' || tag === 'ol') {
          const numId = tag === 'ul' ? 1 : 2;
          Array.from(node.children).forEach((li) => {
            const p = li.querySelector('p') || li;
            xml += buildParagraphXml(p, { numId });
          });
        } else if (tag === 'table') {
          xml += buildTableXml(node);
        } else if (tag === 'hr') {
          xml += '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="C8C6C4"/></w:pBdr></w:pPr></w:p>';
        } else if (node.getAttribute('data-page-break') === 'true') {
          xml += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
        } else if (tag === 'img') {
          const rId = registerImage(node.getAttribute('src'));
          if (rId) xml += `<w:p>${buildImageRunXml(rId, node.style?.width || node.getAttribute('width') || '420')}</w:p>`;
        } else {
          xml += serializeBlocks(node, extraOpts);
        }
      }
      return xml;
    }

    const bodyXml = serializeBlocks(root) || '<w:p/>';

    // Page layout & margins
    const dim = PAGE_DIMENSIONS[layout.pageSize || 'letter'] || PAGE_DIMENSIONS.letter;
    const isLandscape = layout.orientation === 'landscape';
    const pgW = isLandscape ? dim.h : dim.w;
    const pgH = isLandscape ? dim.w : dim.h;
    const mar = MARGIN_TWIPS[layout.margins || 'normal'] || MARGIN_TWIPS.normal;
    const colsXml = layout.columns === '2' ? '<w:cols w:num="2" w:space="720"/>' : '<w:cols w:space="720"/>';

    const hasHeader = Boolean(headerText && headerText.trim());
    const hasFooter = Boolean(footerText && footerText.trim());
    const hdrRef = hasHeader ? '<w:headerReference w:type="default" r:id="rId3"/>' : '';
    const ftrRef = hasFooter ? '<w:footerReference w:type="default" r:id="rId4"/>' : '';

    const documentXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<w:body>' +
      bodyXml +
      '<w:sectPr>' +
      hdrRef +
      ftrRef +
      `<w:pgSz w:w="${pgW}" w:h="${pgH}"${isLandscape ? ' w:orient="landscape"' : ''}/>` +
      `<w:pgMar w:top="${mar.top}" w:right="${mar.right}" w:bottom="${mar.bottom}" w:left="${mar.left}" w:header="708" w:footer="708" w:gutter="0"/>` +
      colsXml +
      '</w:sectPr>' +
      '</w:body></w:document>';

    // Content Types
    const extraImageTypes = new Set(mediaFiles.map((m) => m.ext));
    let imageDefaults = '';
    extraImageTypes.forEach((ext) => {
      const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
      imageDefaults += `<Default Extension="${ext}" ContentType="${mime}"/>`;
    });

    const contentTypesXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      imageDefaults +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
      (hasHeader ? '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' : '') +
      (hasFooter ? '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' : '') +
      '</Types>';

    const rootRelsXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>';

    let docRelsItems =
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>';
    if (hasHeader) {
      docRelsItems += '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>';
    }
    if (hasFooter) {
      docRelsItems += '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>';
    }
    mediaFiles.forEach((m) => {
      docRelsItems += `<Relationship Id="${m.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.fileName}"/>`;
    });
    hyperlinkRels.forEach((h) => {
      docRelsItems += `<Relationship Id="${h.rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(h.url)}" TargetMode="External"/>`;
    });

    const docRelsXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      docRelsItems +
      '</Relationships>';

    const stylesXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:color w:val="2B579A"/><w:sz w:val="40"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:color w:val="1E3F73"/><w:sz w:val="30"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:rPr><w:b/><w:color w:val="323130"/><w:sz w:val="26"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:rPr><w:b/><w:sz w:val="23"/></w:rPr></w:style>' +
      '</w:styles>';

    const numberingXml =
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
      '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
      '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
      '</w:numbering>';

    zip.file('[Content_Types].xml', contentTypesXml);
    zip.file('_rels/.rels', rootRelsXml);
    zip.file('word/document.xml', documentXml);
    zip.file('word/_rels/document.xml.rels', docRelsXml);
    zip.file('word/styles.xml', stylesXml);
    zip.file('word/numbering.xml', numberingXml);

    if (hasHeader) {
      zip.file(
        'word/header1.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          `<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:color w:val="605E5C"/><w:sz w:val="18"/></w:rPr><w:t>${escapeXml(headerText.trim())}</w:t></w:r></w:p></w:hdr>`
      );
    }
    if (hasFooter) {
      zip.file(
        'word/footer1.xml',
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
          '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
          `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:color w:val="605E5C"/><w:sz w:val="18"/></w:rPr><w:t>${escapeXml(footerText.trim())}</w:t></w:r></w:p></w:ftr>`
      );
    }
    mediaFiles.forEach((m) => {
      zip.file(`word/media/${m.fileName}`, m.bytes);
    });

    return await zip.generateAsync({ type: 'base64', compression: 'DEFLATE' });
  }

  /* ==================== RTF READER & WRITER ==================== */
  function parseRtfToHtml(rtfText) {
    const src = String(rtfText || '');
    // Extract color table
    const colors = [null];
    const ctMatch = src.match(/\{\\colortbl\s*;?([\s\S]*?)\}/);
    if (ctMatch) {
      const entries = ctMatch[1].split(';');
      entries.forEach((entry) => {
        const r = entry.match(/\\red(\d+)/);
        const g = entry.match(/\\green(\d+)/);
        const b = entry.match(/\\blue(\d+)/);
        if (r && g && b) {
          colors.push(`rgb(${r[1]},${g[1]},${b[1]})`);
        } else {
          colors.push(null);
        }
      });
    }

    const skipGroups = new Set([
      'fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object',
      'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'listtable', 'listoverridetable'
    ]);

    const stack = [];
    let state = { b: false, i: false, u: false, strike: false, fs: null, cf: 0, align: 'left', skip: false };
    let paragraphs = [];
    let curRuns = [];
    let curText = '';

    function flushRun() {
      if (!curText) return;
      let html = escapeHtml(curText);
      const st = [];
      let dataPt = '';
      if (state.fs) {
        st.push(`font-size: ${state.fs}pt`);
        dataPt = ` data-pt="${state.fs}"`;
      }
      if (state.cf > 0 && colors[state.cf]) {
        st.push(`color: ${colors[state.cf]}`);
      }
      if (st.length) html = `<span style="${st.join('; ')}"${dataPt}>${html}</span>`;
      if (state.strike) html = `<s>${html}</s>`;
      if (state.u) html = `<u>${html}</u>`;
      if (state.i) html = `<em>${html}</em>`;
      if (state.b) html = `<strong>${html}</strong>`;
      curRuns.push(html);
      curText = '';
    }

    function flushParagraph() {
      flushRun();
      const alignStyle = state.align && state.align !== 'left' ? ` style="text-align: ${state.align}"` : '';
      paragraphs.push(`<p${alignStyle}>${curRuns.join('')}</p>`);
      curRuns = [];
    }

    let idx = 0;
    const len = src.length;
    while (idx < len) {
      const ch = src[idx];
      if (ch === '{') {
        flushRun();
        stack.push({ ...state });
        idx++;
        if (src[idx] === '\\' && src[idx + 1] === '*') {
          state.skip = true;
          idx += 2;
        }
      } else if (ch === '}') {
        flushRun();
        state = stack.pop() || state;
        idx++;
      } else if (ch === '\\') {
        idx++;
        if (idx >= len) break;
        const next = src[idx];
        if (next === '\\' || next === '{' || next === '}') {
          if (!state.skip) curText += next;
          idx++;
        } else if (next === '\'') {
          const hex = src.slice(idx + 1, idx + 3);
          idx += 3;
          if (!state.skip && /^[0-9a-fA-F]{2}$/.test(hex)) {
            curText += String.fromCharCode(parseInt(hex, 16));
          }
        } else if (next === '~') {
          if (!state.skip) curText += '\u00A0';
          idx++;
        } else if (next === '\r' || next === '\n') {
          if (!state.skip) flushParagraph();
          idx++;
        } else {
          let word = '';
          while (idx < len && /[a-zA-Z]/.test(src[idx])) word += src[idx++];
          let param = '';
          if (idx < len && (src[idx] === '-' || /[0-9]/.test(src[idx]))) {
            if (src[idx] === '-') param += src[idx++];
            while (idx < len && /[0-9]/.test(src[idx])) param += src[idx++];
          }
          if (idx < len && src[idx] === ' ') idx++;

          if (skipGroups.has(word)) {
            state.skip = true;
          } else if (!state.skip) {
            const pNum = param === '' ? null : parseInt(param, 10);
            if (word === 'par') flushParagraph();
            else if (word === 'line') { flushRun(); curRuns.push('<br>'); }
            else if (word === 'tab') curText += '\t';
            else if (word === 'b') { flushRun(); state.b = pNum !== 0; }
            else if (word === 'i') { flushRun(); state.i = pNum !== 0; }
            else if (word === 'ul') { flushRun(); state.u = pNum !== 0; }
            else if (word === 'ulnone') { flushRun(); state.u = false; }
            else if (word === 'strike') { flushRun(); state.strike = pNum !== 0; }
            else if (word === 'fs' && pNum) { flushRun(); state.fs = Math.max(8, Math.min(72, pNum / 2)); }
            else if (word === 'cf' && pNum !== null) { flushRun(); state.cf = pNum; }
            else if (word === 'qc') state.align = 'center';
            else if (word === 'qr') state.align = 'right';
            else if (word === 'qj') state.align = 'justify';
            else if (word === 'ql') state.align = 'left';
            else if (word === 'pard') { state.align = 'left'; }
            else if (word === 'plain') { flushRun(); state.b = false; state.i = false; state.u = false; state.strike = false; state.fs = null; state.cf = 0; }
            else if (word === 'u' && pNum !== null) {
              const code = pNum < 0 ? pNum + 65536 : pNum;
              curText += String.fromCharCode(code);
              if (src[idx] === '?') idx++;
            }
          }
        }
      } else if (ch === '\r' || ch === '\n') {
        idx++;
      } else {
        if (!state.skip) curText += ch;
        idx++;
      }
    }
    if (curText || curRuns.length) flushParagraph();
    return paragraphs.join('') || '<p></p>';
  }

  function escapeRtf(str) {
    let out = '';
    for (let i = 0; i < str.length; i++) {
      const code = str.charCodeAt(i);
      if (str[i] === '\\' || str[i] === '{' || str[i] === '}') {
        out += '\\' + str[i];
      } else if (code > 127) {
        const signed = code > 32767 ? code - 65536 : code;
        out += `\\u${signed}?`;
      } else {
        out += str[i];
      }
    }
    return out;
  }

  function buildRtfBase64({ html }) {
    const doc = new DOMParser().parseFromString(`<div id="root">${html || '<p></p>'}</div>`, 'text/html');
    const root = doc.getElementById('root');
    const blocks = [];

    function walkInline(node) {
      let out = '';
      for (const ch of node.childNodes) {
        if (ch.nodeType === 3) {
          out += escapeRtf(ch.nodeValue || '');
        } else if (ch.nodeType === 1) {
          const t = ch.tagName.toLowerCase();
          if (t === 'br') { out += '\\line '; continue; }
          let pre = '';
          let post = '';
          if (t === 'strong' || t === 'b') { pre += '{\\b '; post = '}' + post; }
          if (t === 'em' || t === 'i') { pre += '{\\i '; post = '}' + post; }
          if (t === 'u') { pre += '{\\ul '; post = '}' + post; }
          if (t === 's' || t === 'strike') { pre += '{\\strike '; post = '}' + post; }
          const pt = ch.getAttribute('data-pt');
          if (pt && Number.isFinite(parseFloat(pt))) {
            pre += `{\\fs${Math.round(parseFloat(pt) * 2)} `;
            post = '}' + post;
          }
          out += pre + walkInline(ch) + post;
        }
      }
      return out;
    }

    root.querySelectorAll('p, h1, h2, h3, h4, li').forEach((el) => {
      const t = el.tagName.toLowerCase();
      const align = (el.style?.textAlign || '').toLowerCase();
      const alignCmd = align === 'center' ? '\\qc ' : align === 'right' ? '\\qr ' : align === 'justify' ? '\\qj ' : '\\ql ';
      let prefix = '';
      if (t === 'h1') prefix = '\\b\\fs40 ';
      else if (t === 'h2') prefix = '\\b\\fs30 ';
      else if (t === 'h3') prefix = '\\b\\fs26 ';
      else if (t === 'li') prefix = '• ';
      blocks.push(`{\\pard${alignCmd}${prefix}${walkInline(el)}\\par}`);
    });

    const rtf = `{\\rtf1\\ansi\\deff0{\\fonttbl{\\f0 Calibri;}}\n${blocks.join('\n')}\n}`;
    return uint8ArrayToBase64(new TextEncoder().encode(rtf));
  }

  /* ==================== TXT READER & WRITER ==================== */
  function parseTxtToHtml(text) {
    const lines = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
    return lines.map((l) => (l.trim() === '' ? '<p></p>' : `<p>${escapeHtml(l)}</p>`)).join('');
  }

  function buildTxtBase64({ html }) {
    const doc = new DOMParser().parseFromString(`<div id="root">${html || ''}</div>`, 'text/html');
    const lines = [];
    doc.querySelectorAll('p, h1, h2, h3, h4, li, tr').forEach((el) => {
      if (el.tagName.toLowerCase() === 'tr') {
        const cells = Array.from(el.children).map((c) => (c.textContent || '').trim());
        lines.push(cells.join('\t'));
      } else if (!el.closest('tr')) {
        lines.push((el.textContent || '').replace(/\u00A0/g, ' '));
      }
    });
    const txt = lines.join('\n');
    return uint8ArrayToBase64(new TextEncoder().encode(txt));
  }

  /* ==================== PRINT / PDF HTML BUILDER ==================== */
  function buildPrintableHtml({ title, html, headerText = '', footerText = '', layout = {} }) {
    const dim = PAGE_DIMENSIONS[layout.pageSize || 'letter'] || PAGE_DIMENSIONS.letter;
    const mar = MARGIN_TWIPS[layout.margins || 'normal'] || MARGIN_TWIPS.normal;
    const orient = layout.orientation === 'landscape' ? 'landscape' : 'portrait';
    const colsCss = layout.columns === '2' ? 'column-count: 2; column-gap: 24pt;' : '';

    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title || 'Dulos Doc')}</title>
  <style>
    @page { size: ${dim.css} ${orient}; margin: ${mar.css}; }
    body {
      margin: 0;
      font-family: Calibri, Roboto, Arial, sans-serif;
      font-size: 11pt;
      line-height: 1.35;
      color: #201F1E;
    }
    .print-header {
      font-size: 9pt;
      color: #605E5C;
      text-align: right;
      border-bottom: 0.5pt solid #D2D0CE;
      padding-bottom: 6pt;
      margin-bottom: 14pt;
    }
    .print-footer {
      font-size: 9pt;
      color: #605E5C;
      text-align: center;
      border-top: 0.5pt solid #D2D0CE;
      padding-top: 6pt;
      margin-top: 18pt;
    }
    .print-body { ${colsCss} }
    p { margin: 0 0 8pt; }
    h1 { font-size: 20pt; color: #2B579A; margin: 12pt 0 6pt; }
    h2 { font-size: 15pt; color: #1E3F73; margin: 10pt 0 5pt; }
    h3 { font-size: 13pt; color: #323130; margin: 8pt 0 4pt; }
    table { width: 100%; border-collapse: collapse; margin: 10pt 0; page-break-inside: auto; }
    tr { page-break-inside: avoid; }
    th, td { border: 1px solid #BFBFBF; padding: 5pt 7pt; vertical-align: top; }
    th { background: #E8EFF8; color: #1E3F73; font-weight: bold; }
    img { max-width: 100%; height: auto; display: block; margin: 8pt auto; }
    .dulos-page-break { page-break-after: always; height: 0; border: 0; overflow: hidden; }
    .dulos-page-break span { display: none; }
  </style>
</head>
<body>
  ${headerText ? `<header class="print-header">${escapeHtml(headerText)}</header>` : ''}
  <main class="print-body">${html || '<p></p>'}</main>
  ${footerText ? `<footer class="print-footer">${escapeHtml(footerText)}</footer>` : ''}
</body>
</html>`;
  }

  global.DulosDocEngine = {
    base64ToUint8Array,
    uint8ArrayToBase64,
    parseDocxToRichModel,
    buildDocxBase64,
    parseRtfToHtml,
    buildRtfBase64,
    parseTxtToHtml,
    buildTxtBase64,
    buildPrintableHtml,
  };
})(window);
