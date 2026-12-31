/* ============================================================================
 * Dulos Doc - Main Application Controller
 * Offline-first mobile office suite with Dual Typography Control,
 * TipTap WYSIWYG editing, docx-preview faithful Reading Mode, and Android SAF bridge.
 * ============================================================================ */
(function () {
  'use strict';

  const hasAndroidBridge = () => typeof window.AndroidBridge !== 'undefined';

  // Browser-only localStorage fallback when previewing outside Android WebView
  const FallbackStore = {
    KEY: 'dulos_doc_fallback_lib_v1',
    load() {
      try {
        return JSON.parse(localStorage.getItem(this.KEY) || '[]');
      } catch {
        return [];
      }
    },
    save(list) {
      localStorage.setItem(this.KEY, JSON.stringify(list));
    },
  };

  const state = {
    screen: 'library', // 'library' | 'editor'
    libTab: 'recent',  // 'recent' | 'all' | 'favorites'
    libSearch: '',
    library: [],

    activeDoc: null, // { id, name, format, sourceType, isFavorite, rawDocxBytes, editedSinceOpen }
    isDirty: false,
    isReadingMode: false,
    ribbonTab: 'home',

    // Control A: Visual Reading Scale (80%..200%, 12sp..36sp) - NEVER modifies file
    readScalePct: 100,

    // Document metadata / layout
    headerText: '',
    footerText: '',
    layout: { margins: 'normal', orientation: 'portrait', pageSize: 'letter', columns: '1' },

    // Saved TipTap selection when interacting with font size / select inputs
    savedSelection: null,
    lastSelectedText: '',
    isDictating: false,
    dictationLang: 'es-419',
    webRecognition: null,
    editor: null,
  };

  const $ = (id) => document.getElementById(id);

  /* ==================== ACCESSIBILITY & HELPERS ==================== */
  let toastTimer = null;
  function showToast(msg) {
    const el = $('toast');
    if (!el) return;
    el.textContent = msg;
    el.hidden = false;
    $('a11y-status').textContent = msg;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.hidden = true;
    }, 2600);
  }

  function formatBytes(bytes) {
    const b = Number(bytes) || 0;
    if (b < 1024) return `${b} B`;
    if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
    return `${(b / (1024 * 1024)).toFixed(2)} MB`;
  }

  function formatRelativeDate(ts) {
    if (!ts) return '';
    try {
      return new Intl.DateTimeFormat('es', {
        day: '2-digit',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(ts));
    } catch {
      return new Date(ts).toLocaleDateString();
    }
  }

  function pctToSp(pct) {
    // 80% -> 12sp, 100% -> 16sp, 200% -> 36sp
    return Math.round(12 + ((pct - 80) / 120) * 24);
  }

  function extractPlainPreview(html) {
    const tmp = document.createElement('div');
    tmp.innerHTML = html || '';
    return (tmp.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 160);
  }

  /* ==================== NATIVE BRIDGE WRAPPERS ==================== */
  const Bridge = {
    getLibrary() {
      if (hasAndroidBridge()) {
        try {
          return JSON.parse(window.AndroidBridge.getLibraryJson() || '[]');
        } catch {
          return [];
        }
      }
      return FallbackStore.load();
    },
    readDocument(docId) {
      if (hasAndroidBridge()) {
        return JSON.parse(window.AndroidBridge.readDocument(docId));
      }
      const item = FallbackStore.load().find((d) => d.id === docId);
      if (!item) return { ok: false, error: 'Documento no encontrado' };
      return {
        ok: true,
        id: item.id,
        name: item.name,
        format: item.format,
        detectedFormat: item.format,
        base64: item.base64 || '',
        isFavorite: item.isFavorite,
      };
    },
    createLocal(name, format, base64, preview) {
      if (hasAndroidBridge()) {
        return JSON.parse(window.AndroidBridge.createLocalDocument(name, format, base64, preview));
      }
      const list = FallbackStore.load();
      const doc = {
        id: 'doc_' + Date.now(),
        name: name.endsWith('.' + format) ? name : `${name}.${format}`,
        format,
        sourceType: 'local',
        sizeBytes: Math.round((base64.length * 3) / 4),
        lastModified: Date.now(),
        lastOpened: Date.now(),
        isFavorite: false,
        preview,
        base64,
      };
      list.unshift(doc);
      FallbackStore.save(list);
      return { ok: true, doc };
    },
    saveDoc(docId, name, format, base64, preview) {
      if (hasAndroidBridge()) {
        return JSON.parse(window.AndroidBridge.saveDocument(docId, name, format, base64, preview));
      }
      const list = FallbackStore.load();
      const item = list.find((d) => d.id === docId);
      if (item) {
        item.name = name;
        item.format = format;
        item.base64 = base64;
        item.preview = preview;
        item.lastModified = Date.now();
        item.sizeBytes = Math.round((base64.length * 3) / 4);
        FallbackStore.save(list);
        return { ok: true, doc: item };
      }
      return this.createLocal(name, format, base64, preview);
    },
    toggleFavorite(docId) {
      if (hasAndroidBridge()) {
        return JSON.parse(window.AndroidBridge.toggleFavorite(docId));
      }
      const list = FallbackStore.load();
      const item = list.find((d) => d.id === docId);
      if (item) {
        item.isFavorite = !item.isFavorite;
        FallbackStore.save(list);
        return { ok: true, isFavorite: item.isFavorite };
      }
      return { ok: false };
    },
    renameDoc(docId, newName) {
      if (hasAndroidBridge()) {
        return JSON.parse(window.AndroidBridge.renameDocument(docId, newName));
      }
      const list = FallbackStore.load();
      const item = list.find((d) => d.id === docId);
      if (item) {
        item.name = newName;
        FallbackStore.save(list);
        return { ok: true, name: newName };
      }
      return { ok: false };
    },
    deleteDoc(docId) {
      if (hasAndroidBridge()) {
        return JSON.parse(window.AndroidBridge.deleteDocument(docId));
      }
      const list = FallbackStore.load().filter((d) => d.id !== docId);
      FallbackStore.save(list);
      return { ok: true };
    },
  };

  /* ==================== DIALOG HELPER (NATIVE <dialog>) ==================== */
  function openDialog(dialogEl) {
    return new Promise((resolve) => {
      dialogEl.returnValue = '';
      const onClose = () => {
        const val = dialogEl.returnValue || '';
        dialogEl.returnValue = '';
        dialogEl.removeEventListener('close', onClose);
        resolve(val);
      };
      dialogEl.addEventListener('close', onClose);
      dialogEl.showModal();
    });
  }

  function installDialogLightDismissFallback() {
    if ('closedBy' in HTMLDialogElement.prototype) return;
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      let pressedOut = false;
      dialog.addEventListener('pointerdown', (e) => {
        pressedOut = isOutside(e, dialog);
      });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOut && isOutside(e, dialog)) dialog.close();
      });
    });
  }

  function installToolbarFocusGroupFallback() {
    if ('focusGroup' in HTMLElement.prototype) return;
    document.querySelectorAll('[role="toolbar"]').forEach((bar) => {
      const getItems = () => Array.from(bar.querySelectorAll('button, select, input'));
      const items = getItems();
      items.forEach((el, i) => {
        el.tabIndex = i === 0 ? 0 : -1;
      });
      bar.addEventListener('focusin', ({ target }) => {
        const current = getItems();
        if (current.includes(target)) {
          current.forEach((el) => (el.tabIndex = el === target ? 0 : -1));
        }
      });
      bar.addEventListener('keydown', (e) => {
        if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
        const current = getItems().filter((el) => !el.hidden && el.offsetParent !== null);
        const idx = current.indexOf(document.activeElement);
        if (idx < 0) return;
        let nextIdx = null;
        if (e.key === 'ArrowRight') nextIdx = (idx + 1) % current.length;
        else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + current.length) % current.length;
        else if (e.key === 'Home') nextIdx = 0;
        else if (e.key === 'End') nextIdx = current.length - 1;
        if (nextIdx !== null) {
          e.preventDefault();
          current[nextIdx].focus();
        }
      });
    });
  }

  /* ==================== LIBRARY RENDERING ==================== */
  function refreshLibrary() {
    state.library = Bridge.getLibrary();
    renderLibrary();
  }

  function renderLibrary() {
    const listEl = $('doc-list');
    const emptyEl = $('lib-empty');
    const q = state.libSearch.trim().toLowerCase();

    let items = [...state.library];
    if (state.libTab === 'favorites') {
      items = items.filter((d) => d.isFavorite);
    }
    if (q) {
      items = items.filter(
        (d) =>
          (d.name || '').toLowerCase().includes(q) ||
          (d.preview || '').toLowerCase().includes(q)
      );
    }

    if (state.libTab === 'recent') {
      items.sort((a, b) => (b.lastOpened || b.lastModified || 0) - (a.lastOpened || a.lastModified || 0));
    } else if (state.libTab === 'all') {
      items.sort((a, b) => (a.name || '').localeCompare(b.name || '', 'es'));
    } else {
      items.sort((a, b) => (b.lastModified || 0) - (a.lastModified || 0));
    }

    listEl.innerHTML = '';
    if (items.length === 0) {
      emptyEl.hidden = false;
      $('lib-empty-text').textContent =
        state.libTab === 'favorites'
          ? 'Aún no tienes documentos marcados como favoritos.'
          : q
            ? 'No se encontraron documentos que coincidan con tu búsqueda.'
            : 'Crea un documento nuevo o abre uno desde tu dispositivo.';
      return;
    }

    emptyEl.hidden = true;
    const frag = document.createDocumentFragment();
    items.forEach((doc) => {
      const card = document.createElement('div');
      card.className = 'doc-card';

      const fmt = (doc.format || 'docx').toLowerCase();
      const badgeClass = fmt === 'rtf' ? 'doc-badge--rtf' : fmt === 'txt' ? 'doc-badge--txt' : fmt === 'doc' ? 'doc-badge--doc' : '';
      const sourceLabel = doc.sourceType === 'saf' ? 'Dispositivo' : 'Local';

      card.innerHTML = `
        <button type="button" class="doc-card-open" data-open-id="${doc.id}">
          <span class="doc-badge ${badgeClass}">${fmt.toUpperCase()}</span>
          <div class="doc-info">
            <div class="doc-name"></div>
            <div class="doc-preview"></div>
            <div class="doc-meta">${sourceLabel} · ${formatBytes(doc.sizeBytes)} · ${formatRelativeDate(doc.lastOpened || doc.lastModified)}</div>
          </div>
        </button>
        <div class="doc-card-actions">
          <button type="button" class="star-btn" data-fav-id="${doc.id}" aria-pressed="${Boolean(doc.isFavorite)}" aria-label="Marcar como favorito" title="Favorito">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" d="${
              doc.isFavorite
                ? 'M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z'
                : 'M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z'
            }"/></svg>
          </button>
          <button type="button" class="icon-btn icon-btn--subtle" data-del-id="${doc.id}" aria-label="Eliminar documento" title="Eliminar">
            <svg aria-hidden="true" viewBox="0 0 24 24"><path fill="currentColor" d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>
          </button>
        </div>
      `;
      card.querySelector('.doc-name').textContent = doc.name;
      card.querySelector('.doc-preview').textContent = doc.preview || 'Sin vista previa';
      frag.appendChild(card);
    });
    listEl.appendChild(frag);
  }

  /* ==================== TIPTAP EDITOR INITIALIZATION ==================== */
  function initEditor() {
    if (state.editor) return;
    state.editor = window.DulosTipTap.createEditor({
      element: $('tiptap-mount'),
      content: '<p></p>',
      onUpdate: () => {
        markDirty(true);
        if (state.activeDoc) state.activeDoc.editedSinceOpen = true;
        updateWordCount();
      },
      onSelectionUpdate: () => {
        saveCurrentSelection();
        syncToolbarWithSelection();
      },
    });
  }

  function saveCurrentSelection() {
    if (!state.editor) return;
    const { from, to } = state.editor.state.selection;
    state.savedSelection = { from, to };
    updateSelectionBar();
  }

  function getSelectedDocumentText() {
    const domSel = window.getSelection();
    if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed) {
      const anchorNode = domSel.anchorNode;
      const ws = $('workspace');
      if (ws && anchorNode && ws.contains(anchorNode)) {
        const txt = domSel.toString().trim();
        if (txt) return txt;
      }
    }
    if (!state.isReadingMode && state.editor) {
      const sel = state.editor.state.selection;
      if (sel && sel.from !== sel.to) {
        const txt = state.editor.state.doc.textBetween(sel.from, sel.to, '\n').trim();
        if (txt) return txt;
      }
      if (state.savedSelection && state.savedSelection.from !== state.savedSelection.to) {
        const { from, to } = state.savedSelection;
        const maxPos = state.editor.state.doc.content.size;
        if (from >= 0 && to <= maxPos && from < to) {
          const txt = state.editor.state.doc.textBetween(from, to, '\n').trim();
          if (txt) return txt;
        }
      }
    }
    return '';
  }

  function updateSelectionBar() {
    const bar = $('selection-action-bar');
    const btnTranslateRib = $('cmd-translate-sel');
    const btnGeminiRib = $('cmd-gemini-sel');
    if (!bar) return;
    if (state.screen !== 'editor') {
      bar.hidden = true;
      state.lastSelectedText = '';
      if (btnTranslateRib) btnTranslateRib.setAttribute('aria-disabled', 'true');
      if (btnGeminiRib) btnGeminiRib.setAttribute('aria-disabled', 'true');
      return;
    }
    const text = getSelectedDocumentText();
    if (text) {
      state.lastSelectedText = text;
      const words = text.split(/\s+/).filter(Boolean).length;
      $('selection-bar-info').textContent = `Selección: ${words} ${words === 1 ? 'palabra' : 'palabras'} · ${text.length} car.`;
      bar.hidden = false;
      if (btnTranslateRib) btnTranslateRib.setAttribute('aria-disabled', 'false');
      if (btnGeminiRib) btnGeminiRib.setAttribute('aria-disabled', 'false');
    } else {
      bar.hidden = true;
      if (btnTranslateRib) btnTranslateRib.setAttribute('aria-disabled', 'true');
      if (btnGeminiRib) btnGeminiRib.setAttribute('aria-disabled', 'true');
    }
  }

  function clearTextSelection() {
    window.getSelection()?.removeAllRanges();
    state.lastSelectedText = '';
    const bar = $('selection-action-bar');
    if (bar) bar.hidden = true;
    const btnTranslateRib = $('cmd-translate-sel');
    const btnGeminiRib = $('cmd-gemini-sel');
    if (btnTranslateRib) btnTranslateRib.setAttribute('aria-disabled', 'true');
    if (btnGeminiRib) btnGeminiRib.setAttribute('aria-disabled', 'true');
  }

  async function copySelectedText() {
    const text = getSelectedDocumentText() || state.lastSelectedText;
    if (!text) {
      showToast('Selecciona primero la parte del texto que deseas copiar');
      return;
    }
    if (hasAndroidBridge()) {
      window.AndroidBridge.copyTextToClipboard(text);
    } else {
      try {
        await navigator.clipboard.writeText(text);
        showToast('Texto copiado al portapapeles');
      } catch {
        showToast('No se pudo copiar al portapapeles');
      }
    }
  }

  async function shareSelectedText() {
    const text = getSelectedDocumentText() || state.lastSelectedText;
    if (!text) {
      showToast('Selecciona primero la parte del texto que deseas compartir');
      return;
    }
    const subject = state.activeDoc?.name || 'Dulos Doc';
    if (hasAndroidBridge()) {
      window.AndroidBridge.sharePlainText(text, subject);
    } else if (navigator.share) {
      try {
        await navigator.share({ title: subject, text });
      } catch {
        // User cancelled share
      }
    } else {
      await copySelectedText();
      showToast('Texto copiado (en Android abre WhatsApp y otras apps)');
    }
  }

  function translateSelectedText() {
    const text = getSelectedDocumentText() || state.lastSelectedText;
    if (!text) {
      showToast('Selecciona primero el texto que deseas traducir');
      return;
    }
    if (hasAndroidBridge()) {
      window.AndroidBridge.openGoogleTranslate(text);
    } else {
      const url = `https://translate.google.com/?sl=auto&tl=es&op=translate&text=${encodeURIComponent(text.slice(0, 4500))}`;
      window.open(url, '_blank', 'noopener');
    }
  }

  function translateWholeDocument() {
    const selected = getSelectedDocumentText();
    const fullText = selected || (state.editor ? state.editor.getText().trim() : '');
    if (!fullText) {
      showToast('El documento está vacío');
      return;
    }
    if (hasAndroidBridge()) {
      window.AndroidBridge.openGoogleTranslate(fullText);
    } else {
      const url = `https://translate.google.com/?sl=auto&tl=es&op=translate&text=${encodeURIComponent(fullText.slice(0, 4500))}`;
      window.open(url, '_blank', 'noopener');
    }
  }

  async function explainWithGemini() {
    const text = getSelectedDocumentText() || state.lastSelectedText;
    if (!text) {
      showToast('Selecciona primero la parte del documento para explicar con Gemini');
      return;
    }
    const title = state.activeDoc?.name || '';
    if (hasAndroidBridge()) {
      window.AndroidBridge.openGeminiExplain(text, title);
    } else {
      const prompt = `Explícame de forma clara, detallada y fácil de entender el siguiente texto${title ? ` (del documento "${title}")` : ''}:\n\n"${text}"`;
      try {
        await navigator.clipboard.writeText(prompt);
      } catch {
        // ignore clipboard failure outside secure context
      }
      showToast('Prompt copiado · Pégalo en Gemini');
      window.open('https://gemini.google.com/app', '_blank', 'noopener');
    }
  }

  /* ==================== VOICE DICTATION WITH ORTHOGRAPHY & GRAMMAR ==================== */
  function setDictationUI(active, statusText = '', isError = false) {
    state.isDictating = Boolean(active);
    const bar = $('dictation-bar');
    const dot = $('dictation-dot');
    const statusEl = $('dictation-status');
    const topBtn = $('btn-quick-dictate');
    const ribBtn = $('cmd-dictate-ribbon');

    if (topBtn) topBtn.setAttribute('aria-pressed', String(state.isDictating));
    if (ribBtn) ribBtn.setAttribute('aria-pressed', String(state.isDictating));
    if (bar) bar.hidden = !state.isDictating;
    if (dot) dot.classList.toggle('dictation-dot--active', state.isDictating);
    if (statusEl && statusText) statusEl.textContent = statusText;

    if (!state.isDictating && $('dictation-live-preview')) {
      $('dictation-live-preview').textContent =
        'Habla con naturalidad. Comandos: «coma», «punto y aparte», «abrir/cerrar interrogación».';
    }
    if (isError && statusText) {
      showToast(statusText);
    }
  }

  function startVoiceDictation() {
    if (state.screen !== 'editor' || !state.editor) return;
    if (state.isReadingMode) {
      exitReadingMode();
    }
    clearTextSelection();
    state.editor.commands.focus();
    const lang = $('sel-dictation-lang')?.value || state.dictationLang || 'es-419';
    state.dictationLang = lang;

    if (hasAndroidBridge()) {
      setDictationUI(true, 'Iniciando micrófono...', false);
      window.AndroidBridge.startVoiceDictation(lang);
      return;
    }

    // Web Speech API fallback for desktop browser preview
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      showToast('El dictado por voz está disponible en Android');
      return;
    }
    const rec = new SR();
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onstart = () => setDictationUI(true, 'Escuchando... habla con naturalidad', false);
    rec.onresult = (ev) => {
      let interim = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const transcript = ev.results[i][0]?.transcript || '';
        if (ev.results[i].isFinal) {
          insertDictatedText(transcript);
        } else {
          interim += transcript;
        }
      }
      if (interim && $('dictation-live-preview')) {
        $('dictation-live-preview').textContent = interim;
      }
    };
    rec.onerror = () => setDictationUI(false, 'Error en reconocimiento de voz', true);
    rec.onend = () => {
      if (state.isDictating) setDictationUI(false, 'Dictado detenido', false);
    };
    state.webRecognition = rec;
    rec.start();
  }

  function stopVoiceDictation() {
    if (hasAndroidBridge()) {
      window.AndroidBridge.stopVoiceDictation();
    } else if (state.webRecognition) {
      try {
        state.webRecognition.stop();
      } catch {
        // ignore
      }
      state.webRecognition = null;
    }
    setDictationUI(false, 'Dictado detenido', false);
  }

  function toggleVoiceDictation() {
    if (state.isDictating) stopVoiceDictation();
    else startVoiceDictation();
  }

  function insertDictatedText(rawText) {
    if (!rawText || !state.editor) return;
    const ed = state.editor;
    const { from } = ed.state.selection;
    const lookbackStart = Math.max(0, from - 80);
    const precedingText = ed.state.doc.textBetween(lookbackStart, from, '\n');

    const formatted = window.DulosDictationGrammar
      ? window.DulosDictationGrammar.formatDictation(rawText, {
          precedingText,
          lang: state.dictationLang,
          autoPeriod: true,
        })
      : { paragraphs: [rawText.trim()], needsLeadingSpace: precedingText.length > 0 };

    const paras = (formatted.paragraphs || []).filter((p) => p.length > 0);
    if (paras.length === 0) return;

    const chain = ed.chain().focus();
    paras.forEach((paraText, idx) => {
      if (idx === 0) {
        const prefix = formatted.needsLeadingSpace ? ' ' : '';
        const lines = paraText.split('\n');
        lines.forEach((line, lIdx) => {
          if (lIdx > 0) chain.setHardBreak();
          chain.insertContent(lIdx === 0 ? prefix + line : line);
        });
      } else {
        chain.splitBlock();
        const lines = paraText.split('\n');
        lines.forEach((line, lIdx) => {
          if (lIdx > 0) chain.setHardBreak();
          chain.insertContent(line);
        });
      }
    });
    chain.run();

    const previewEl = $('dictation-live-preview');
    if (previewEl) {
      previewEl.textContent = `Insertado: ${paras.join(' / ')}`;
    }
  }

  function markDirty(dirty) {
    state.isDirty = dirty;
    const badge = $('doc-save-state');
    if (dirty) {
      badge.textContent = 'Sin guardar';
      badge.classList.add('save-badge--dirty');
    } else {
      badge.textContent = 'Guardado';
      badge.classList.remove('save-badge--dirty');
    }
  }

  function updateWordCount() {
    if (!state.editor) return;
    const text = state.editor.getText() || '';
    const words = text.trim() ? text.trim().split(/\s+/).length : 0;
    const chars = text.length;
    $('status-words').textContent = `${words} palabras · ${chars} car.`;
  }

  /* ==================== SYNC TOOLBAR WITH ACTIVE SELECTION (CONTROL B) ==================== */
  function syncToolbarWithSelection() {
    const ed = state.editor;
    if (!ed) return;

    $('cmd-bold').setAttribute('aria-pressed', String(ed.isActive('bold')));
    $('cmd-italic').setAttribute('aria-pressed', String(ed.isActive('italic')));
    $('cmd-underline').setAttribute('aria-pressed', String(ed.isActive('underline')));
    $('cmd-strike').setAttribute('aria-pressed', String(ed.isActive('strike')));
    $('cmd-bullet-list').setAttribute('aria-pressed', String(ed.isActive('bulletList')));
    $('cmd-ordered-list').setAttribute('aria-pressed', String(ed.isActive('orderedList')));

    // Alignment
    const alignments = ['left', 'center', 'right', 'justify'];
    let matchedAlign = 'left';
    for (const a of alignments) {
      if (ed.isActive({ textAlign: a })) {
        matchedAlign = a;
        break;
      }
    }
    document.querySelectorAll('[data-align]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.align === matchedAlign));
    });

    // Font family & Real Font Size (8-72 pt)
    const ts = ed.getAttributes('textStyle') || {};
    if (ts.fontFamily) {
      const sel = $('sel-font-family');
      const primary = ts.fontFamily.split(',')[0].replace(/['"]/g, '').trim().toLowerCase();
      for (const opt of sel.options) {
        if (opt.value.toLowerCase().includes(primary)) {
          sel.value = opt.value;
          break;
        }
      }
    }

    let ptVal = 11;
    if (ts.fontSize) {
      const parsed = parseFloat(String(ts.fontSize));
      if (Number.isFinite(parsed)) ptVal = Math.round(parsed);
    } else if (ed.isActive('heading', { level: 1 })) {
      ptVal = 20;
    } else if (ed.isActive('heading', { level: 2 })) {
      ptVal = 15;
    } else if (ed.isActive('heading', { level: 3 })) {
      ptVal = 13;
    }
    if (document.activeElement !== $('inp-font-size')) {
      $('inp-font-size').value = String(Math.max(8, Math.min(72, ptVal)));
    }

    if (ts.color) {
      $('swatch-text-color').style.background = ts.color;
    }

    const hl = ed.getAttributes('highlight') || {};
    if (hl.color) {
      $('swatch-highlight').style.background = hl.color;
    }

    // Block style
    const blockSel = $('sel-block-style');
    if (ed.isActive('heading', { level: 1 })) blockSel.value = 'h1';
    else if (ed.isActive('heading', { level: 2 })) blockSel.value = 'h2';
    else if (ed.isActive('heading', { level: 3 })) blockSel.value = 'h3';
    else if (ed.isActive('blockquote')) blockSel.value = 'blockquote';
    else blockSel.value = 'p';

    // Line height
    const pAttrs = ed.getAttributes('paragraph');
    const hAttrs = ed.getAttributes('heading');
    const lh = pAttrs.lineHeight || hAttrs.lineHeight || '1.15';
    const lhSel = $('sel-line-height');
    if (Array.from(lhSel.options).some((o) => o.value === String(lh))) {
      lhSel.value = String(lh);
    }

    // Contextual table buttons
    const inTable = ed.isActive('table');
    $('table-ctx-sep').hidden = !inTable;
    $('table-ctx-group').hidden = !inTable;
  }

  function applyRealFontSize(pt) {
    const ed = state.editor;
    if (!ed) return;
    const clamped = Math.max(8, Math.min(72, Math.round(Number(pt) || 11)));
    $('inp-font-size').value = String(clamped);
    let chain = ed.chain().focus();
    if (state.savedSelection) {
      chain = chain.setTextSelection(state.savedSelection);
    }
    chain.setFontSize(`${clamped}pt`).run();
    showToast(`Fuente del documento: ${clamped} pt`);
  }

  function applyRealFontFamily(fontFamily) {
    const ed = state.editor;
    if (!ed) return;
    let chain = ed.chain().focus();
    if (state.savedSelection) {
      chain = chain.setTextSelection(state.savedSelection);
    }
    chain.setFontFamily(fontFamily).run();
  }

  /* ==================== LAYOUT & HEADER/FOOTER RENDERING ==================== */
  function applyLayoutToPaper() {
    const paper = $('paper-sheet');
    paper.className = [
      'paper-sheet',
      `margin-${state.layout.margins || 'normal'}`,
      `size-${state.layout.pageSize || 'letter'}`,
      `orient-${state.layout.orientation || 'portrait'}`,
      `cols-${state.layout.columns || '1'}`,
    ].join(' ');
    $('sel-margins').value = state.layout.margins || 'normal';
    $('sel-orientation').value = state.layout.orientation || 'portrait';
    $('sel-page-size').value = state.layout.pageSize || 'letter';
    $('sel-columns').value = state.layout.columns || '1';
  }

  function renderHeaderFooterBands() {
    const h = (state.headerText || '').trim();
    const f = (state.footerText || '').trim();
    $('doc-header-display').textContent = h;
    $('doc-header-display').hidden = !h;
    $('doc-footer-display').textContent = f;
    $('doc-footer-display').hidden = !f;

    $('reading-header-display').textContent = h;
    $('reading-header-display').hidden = !h;
    $('reading-footer-display').textContent = f;
    $('reading-footer-display').hidden = !f;
  }

  /* ==================== CONTROL A: READING MODE & VISUAL REFLOW SCALING ==================== */
  function updateReadingScaleUI() {
    const pct = state.readScalePct;
    const sp = pctToSp(pct);
    const scale = pct / 100;
    document.documentElement.style.setProperty('--read-scale', String(scale));

    $('read-slider-top').value = String(pct);
    $('bar-scale-slider').value = String(pct);
    $('read-reset-top').textContent = `${sp} sp · ${pct}%`;
    $('bar-scale-readout').textContent = `${sp}sp · ${pct}%`;
  }

  function annotateReflowFontSizes(container) {
    // Wrap tables in scrollable container so prose ALWAYS reflows to 100% width with zero horizontal page zoom
    container.querySelectorAll('table').forEach((tbl) => {
      if (!tbl.parentElement?.classList.contains('reading-table-wrap')) {
        const wrap = document.createElement('div');
        wrap.className = 'reading-table-wrap';
        tbl.parentNode.insertBefore(wrap, tbl);
        wrap.appendChild(tbl);
      }
    });

    // Record base pixel size of every text-bearing element BEFORE scaling,
    // so CSS calc(var(--base-fs) * var(--read-scale)) reflows cleanly with ZERO transform:scale()!
    const textEls = container.querySelectorAll('p, span, li, td, th, h1, h2, h3, h4, h5, h6, a, blockquote, strong, em, u, s, mark');
    textEls.forEach((el) => {
      const cs = window.getComputedStyle(el);
      const px = parseFloat(cs.fontSize);
      if (Number.isFinite(px) && px > 0) {
        // Normalize baseline ~16px for 11pt/14.6px body so 100% = 16sp
        el.style.setProperty('--base-fs', `${px}px`);
        el.setAttribute('data-base-fs', '1');
      }
      // Strip fixed inline widths that could block mobile reflow
      if (el.style && el.style.width && !el.closest('table')) {
        el.style.width = 'auto';
        el.style.maxWidth = '100%';
      }
    });
  }

  async function enterReadingMode() {
    if (state.isDictating) stopVoiceDictation();
    state.isReadingMode = true;
    $('ribbon-container').hidden = true;
    $('find-bar').hidden = true;
    $('reading-bar').hidden = false;
    $('paper-sheet').hidden = true;
    $('reading-surface').hidden = false;

    const pill = $('btn-toggle-reading');
    pill.setAttribute('aria-pressed', 'true');
    $('mode-pill-label').textContent = 'Editar';

    const readBody = $('reading-body');
    readBody.innerHTML = '';

    // Temporarily reset scale to 1 to capture accurate base font-sizes
    document.documentElement.style.setProperty('--read-scale', '1');

    // If this is an unmodified original .docx and docx-preview is available, use docx-preview
    // for ultra-faithful rendering (tables, lists, images, borders, styles) with automatic mobile reflow!
    const canUseDocxPreview =
      state.activeDoc &&
      state.activeDoc.rawDocxBytes &&
      !state.activeDoc.editedSinceOpen &&
      window.docx &&
      typeof window.docx.renderAsync === 'function';

    let renderedWithDocxPreview = false;
    if (canUseDocxPreview) {
      try {
        await window.docx.renderAsync(state.activeDoc.rawDocxBytes, readBody, null, {
          inWrapper: true,
          ignoreWidth: true,
          ignoreHeight: true,
          breakPages: false,
          useBase64URL: true,
        });
        renderedWithDocxPreview = true;
      } catch {
        renderedWithDocxPreview = false;
      }
    }

    if (!renderedWithDocxPreview) {
      const html = state.editor ? state.editor.getHTML() : '<p></p>';
      readBody.innerHTML = window.DOMPurify
        ? window.DOMPurify.sanitize(html, { ADD_ATTR: ['data-pt', 'data-indent', 'data-page-break', 'data-color', 'style', 'width'] })
        : html;
    }

    annotateReflowFontSizes(readBody);
    renderHeaderFooterBands();
    updateReadingScaleUI();
    $('workspace').scrollTop = 0;
  }

  function exitReadingMode() {
    state.isReadingMode = false;
    $('reading-bar').hidden = true;
    $('reading-surface').hidden = true;
    $('ribbon-container').hidden = false;
    $('paper-sheet').hidden = false;

    const pill = $('btn-toggle-reading');
    pill.setAttribute('aria-pressed', 'false');
    $('mode-pill-label').textContent = 'Lectura';
    // Editor always displays real document pt sizes unmodified
    document.documentElement.style.setProperty('--read-scale', '1');
    clearTextSelection();
  }

  function setVisualReadingScale(newPct, autoEnterReading = false) {
    const clamped = Math.max(80, Math.min(200, Math.round(newPct / 5) * 5));
    state.readScalePct = clamped;
    if (autoEnterReading && !state.isReadingMode) {
      enterReadingMode().then(() => {
        showToast(`Modo Lectura: ${pctToSp(clamped)} sp (${clamped}%) · Sin alterar archivo`);
      });
    } else {
      updateReadingScaleUI();
    }
  }

  /* ==================== OPEN / CREATE / SAVE DOCUMENTS ==================== */
  function showScreen(screen) {
    state.screen = screen;
    $('library-view').hidden = screen !== 'library';
    $('editor-view').hidden = screen !== 'editor';
    if (screen === 'library') {
      if (state.isDictating) stopVoiceDictation();
      exitReadingMode();
      refreshLibrary();
    }
  }

  async function openDocumentById(docId) {
    const res = Bridge.readDocument(docId);
    if (!res || !res.ok) {
      showToast(res?.error || 'No se pudo abrir el documento');
      return;
    }

    initEditor();
    const detected = (res.detectedFormat || res.format || 'docx').toLowerCase();
    let html = '<p></p>';
    let headerText = '';
    let footerText = '';
    let layout = { margins: 'normal', orientation: 'portrait', pageSize: 'letter', columns: '1' };
    let rawDocxBytes = null;

    try {
      if (detected === 'docx' && res.base64) {
        const bytes = window.DulosDocEngine.base64ToUint8Array(res.base64);
        rawDocxBytes = bytes.buffer;
        const parsed = await window.DulosDocEngine.parseDocxToRichModel(bytes.buffer.slice(0));
        html = parsed.html;
        headerText = parsed.headerText;
        footerText = parsed.footerText;
        layout = parsed.layout;
      } else if (detected === 'rtf' && res.base64) {
        const bytes = window.DulosDocEngine.base64ToUint8Array(res.base64);
        const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        html = window.DulosDocEngine.parseRtfToHtml(text);
      } else if (detected === 'txt' && res.base64) {
        const bytes = window.DulosDocEngine.base64ToUint8Array(res.base64);
        const text = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
        html = window.DulosDocEngine.parseTxtToHtml(text);
      } else if (res.legacyHtml) {
        html = window.DOMPurify ? window.DOMPurify.sanitize(res.legacyHtml) : res.legacyHtml;
      }
    } catch (err) {
      console.error(err);
      showToast('Se abrió el documento con compatibilidad básica');
    }

    state.activeDoc = {
      id: res.id,
      name: res.name,
      format: detected === 'doc_ole' ? 'doc' : detected,
      sourceType: res.sourceType || 'local',
      isFavorite: Boolean(res.isFavorite),
      rawDocxBytes,
      editedSinceOpen: false,
    };
    state.headerText = headerText;
    state.footerText = footerText;
    state.layout = layout;
    state.readScalePct = 100;

    $('doc-title-text').textContent = res.name;
    $('status-format').textContent = (res.format || 'docx').toUpperCase();

    state.editor.commands.setContent(html, false);
    applyLayoutToPaper();
    renderHeaderFooterBands();
    updateWordCount();
    syncToolbarWithSelection();
    updateReadingScaleUI();
    markDirty(false);
    showScreen('editor');
  }

  async function serializeActiveDocument(targetFormat) {
    const html = state.editor ? state.editor.getHTML() : '<p></p>';
    const fmt = (targetFormat || state.activeDoc?.format || 'docx').toLowerCase();
    const saveFmt = fmt === 'doc' ? 'docx' : fmt;
    let base64 = '';
    if (saveFmt === 'rtf') {
      base64 = window.DulosDocEngine.buildRtfBase64({ html });
    } else if (saveFmt === 'txt') {
      base64 = window.DulosDocEngine.buildTxtBase64({ html });
    } else {
      base64 = await window.DulosDocEngine.buildDocxBase64({
        html,
        headerText: state.headerText,
        footerText: state.footerText,
        layout: state.layout,
      });
    }
    return { base64, saveFmt, preview: extractPlainPreview(html) };
  }

  async function saveCurrentDocument() {
    if (!state.activeDoc) return false;
    try {
      // Legacy binary .doc is saved as modern .docx copy so user never loses rich formatting
      const origFmt = state.activeDoc.format;
      const { base64, saveFmt, preview } = await serializeActiveDocument(origFmt);
      let fileName = state.activeDoc.name;
      if (origFmt === 'doc') {
        fileName = fileName.replace(/\.doc$/i, '.docx');
        const created = Bridge.createLocal(fileName, 'docx', base64, preview);
        if (created.ok && created.doc) {
          state.activeDoc.id = created.doc.id;
          state.activeDoc.name = created.doc.name;
          state.activeDoc.format = 'docx';
          state.activeDoc.sourceType = 'local';
          $('doc-title-text').textContent = created.doc.name;
          $('status-format').textContent = 'DOCX';
          markDirty(false);
          showToast('Guardado como copia editable .docx');
          return true;
        }
      }

      const res = Bridge.saveDoc(state.activeDoc.id, fileName, saveFmt, base64, preview);
      if (res && res.ok) {
        if (saveFmt === 'docx') {
          state.activeDoc.rawDocxBytes = window.DulosDocEngine.base64ToUint8Array(base64).buffer;
          state.activeDoc.editedSinceOpen = false;
        }
        markDirty(false);
        showToast('Documento guardado');
        return true;
      } else {
        showToast(res?.error || 'No se pudo guardar');
        return false;
      }
    } catch (e) {
      console.error(e);
      showToast('Error al guardar el documento');
      return false;
    }
  }

  async function saveAsDocument() {
    if (!state.activeDoc) return;
    const { base64, saveFmt, preview } = await serializeActiveDocument(state.activeDoc.format);
    const baseName = state.activeDoc.name.replace(/\.[^.]+$/, '');
    const suggested = `${baseName}.${saveFmt}`;
    const mime =
      saveFmt === 'rtf'
        ? 'application/rtf'
        : saveFmt === 'txt'
          ? 'text/plain'
          : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

    if (hasAndroidBridge()) {
      window.AndroidBridge.saveAsWithSystemPicker(suggested, mime, base64, preview);
    } else {
      const blob = new Blob([window.DulosDocEngine.base64ToUint8Array(base64)], { type: mime });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = suggested;
      a.click();
      URL.revokeObjectURL(url);
      markDirty(false);
      showToast(`Exportado como ${suggested}`);
    }
  }

  async function promptNewDocument() {
    $('dlg-doc-name-title').textContent = 'Nuevo documento';
    $('inp-doc-name').value = 'Documento_Nuevo';
    $('wrap-doc-format').hidden = false;
    const action = await openDialog($('dlg-doc-name'));
    if (action !== 'confirm') return;

    const rawName = $('inp-doc-name').value.trim() || 'Documento_Nuevo';
    const format = $('sel-doc-format').value || 'docx';
    const starterHtml = '<h1>Nuevo documento</h1><p>Comienza a escribir aquí con Dulos Doc.</p>';

    let base64 = '';
    if (format === 'rtf') base64 = window.DulosDocEngine.buildRtfBase64({ html: starterHtml });
    else if (format === 'txt') base64 = window.DulosDocEngine.buildTxtBase64({ html: starterHtml });
    else base64 = await window.DulosDocEngine.buildDocxBase64({ html: starterHtml });

    const created = Bridge.createLocal(rawName, format, base64, 'Comienza a escribir aquí con Dulos Doc.');
    if (created && created.ok && created.doc) {
      await openDocumentById(created.doc.id);
    }
  }

  async function promptRenameActiveDoc() {
    if (!state.activeDoc) return;
    $('dlg-doc-name-title').textContent = 'Renombrar documento';
    $('inp-doc-name').value = state.activeDoc.name.replace(/\.[^.]+$/, '');
    $('wrap-doc-format').hidden = true;
    const action = await openDialog($('dlg-doc-name'));
    if (action !== 'confirm') return;

    const nextName = $('inp-doc-name').value.trim();
    if (!nextName) return;
    const res = Bridge.renameDoc(state.activeDoc.id, nextName);
    if (res && res.ok) {
      state.activeDoc.name = res.name;
      $('doc-title-text').textContent = res.name;
      showToast('Nombre actualizado');
    }
  }

  async function handleBackToLibrary() {
    if (state.isReadingMode) {
      exitReadingMode();
      return;
    }
    if (state.isDirty) {
      const choice = await openDialog($('dlg-unsaved'));
      if (choice === 'cancel' || choice === '') return;
      if (choice === 'save') {
        const ok = await saveCurrentDocument();
        if (!ok) return;
      }
    }
    showScreen('library');
  }

  async function confirmExitApp() {
    const saveBtn = $('btn-dlg-save-exit');
    const msg = $('dlg-exit-msg');
    const dirtyInEditor = state.screen === 'editor' && state.isDirty;
    saveBtn.hidden = !dirtyInEditor;
    msg.textContent = dirtyInEditor
      ? 'Tienes cambios sin guardar en el documento actual. ¿Qué deseas hacer antes de salir?'
      : '¿Estás seguro de que deseas cerrar Dulos Doc?';

    const choice = await openDialog($('dlg-exit'));
    if (choice === 'save-exit') {
      const ok = await saveCurrentDocument();
      if (ok && hasAndroidBridge()) window.AndroidBridge.requestExitApp();
    } else if (choice === 'exit') {
      if (hasAndroidBridge()) {
        window.AndroidBridge.requestExitApp();
      } else {
        showToast('En Android la aplicación se cerraría ahora.');
      }
    }
  }

  /* ==================== ANDROID PHYSICAL / GESTURE BACK HANDLER ==================== */
  function handleAndroidBack() {
    // 1. Close any open modal dialog first
    const openDialogs = Array.from(document.querySelectorAll('dialog[open]'));
    if (openDialogs.length > 0) {
      openDialogs[openDialogs.length - 1].close('');
      return 'handled';
    }

    // 2. Stop active voice dictation first
    if (state.isDictating) {
      stopVoiceDictation();
      showToast('Dictado por voz detenido');
      return 'handled';
    }

    // 2b. Close Find & Replace bar if open
    if (!$('find-bar').hidden) {
      $('find-bar').hidden = true;
      return 'handled';
    }

    // 2b. Clear active text selection bar if visible
    if (!$('selection-action-bar').hidden) {
      clearTextSelection();
      return 'handled';
    }

    // 3. In Editor view: Reading Mode -> Edit Mode -> Library (with unsaved check)
    if (state.screen === 'editor') {
      if (state.isReadingMode) {
        exitReadingMode();
        showToast('Modo Edición');
        return 'handled';
      }
      handleBackToLibrary();
      return 'handled';
    }

    // 4. In Library view: clear search -> return to Recents -> Exit confirmation dialog
    if (state.libSearch) {
      state.libSearch = '';
      $('lib-search').value = '';
      $('btn-clear-search').hidden = true;
      renderLibrary();
      return 'handled';
    }
    if (state.libTab !== 'recent') {
      switchLibraryTab('recent');
      return 'handled';
    }

    confirmExitApp();
    return 'handled';
  }

  /* ==================== FIND & REPLACE ==================== */
  function performFind(query) {
    if (!query || !state.editor) return;
    const text = state.editor.getText();
    const idx = text.toLowerCase().indexOf(query.toLowerCase());
    if (idx < 0) {
      showToast(`No se encontró "${query}"`);
      return;
    }
    // Locate exact ProseMirror document position
    let found = null;
    state.editor.state.doc.descendants((node, pos) => {
      if (found || !node.isText) return;
      const hit = node.text.toLowerCase().indexOf(query.toLowerCase());
      if (hit >= 0) {
        found = { from: pos + hit, to: pos + hit + query.length };
      }
    });
    if (found) {
      state.editor.chain().focus().setTextSelection(found).run();
      showToast(`Coincidencia seleccionada: "${query}"`);
    }
  }

  function performReplaceAll(query, replacement) {
    if (!query || !state.editor) return;
    const safeQuery = query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const regex = new RegExp(safeQuery, 'gi');
    const currentHtml = state.editor.getHTML();
    const tmp = document.createElement('div');
    tmp.innerHTML = currentHtml;
    let count = 0;

    const walker = document.createTreeWalker(tmp, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((n) => {
      if (regex.test(n.nodeValue)) {
        n.nodeValue = n.nodeValue.replace(regex, () => {
          count++;
          return replacement;
        });
      }
    });

    if (count > 0) {
      state.editor.commands.setContent(tmp.innerHTML, true);
      showToast(`Se reemplazaron ${count} coincidencia(s)`);
    } else {
      showToast(`No se encontró "${query}"`);
    }
  }

  /* ==================== TAB SWITCHERS ==================== */
  function switchLibraryTab(tab) {
    state.libTab = tab;
    document.querySelectorAll('[data-lib-tab]').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.libTab === tab));
    });
    renderLibrary();
  }

  function switchRibbonTab(tab) {
    state.ribbonTab = tab;
    document.querySelectorAll('[data-ribbon-tab]').forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.ribbonTab === tab));
    });
    ['home', 'insert', 'layout', 'view'].forEach((name) => {
      $('ribbon-' + name).hidden = name !== tab;
    });
  }

  /* ==================== EVENT WIRING ==================== */
  function bindEvents() {
    // Prevent toolbar & selection bar buttons from stealing text selection on touch/mouse
    document.querySelectorAll('.ribbon button, #selection-action-bar button').forEach((btn) => {
      btn.addEventListener('pointerdown', (e) => {
        saveCurrentSelection();
        const curText = getSelectedDocumentText();
        if (curText) state.lastSelectedText = curText;
        e.preventDefault();
      });
    });

    // Live selection watcher for both Edit Mode and Reading Mode
    document.addEventListener('selectionchange', () => {
      updateSelectionBar();
    });

    // Floating Selection Bar & Ribbon Copy/Share/Translate/Gemini buttons
    $('btn-sel-copy').addEventListener('click', copySelectedText);
    $('btn-sel-share').addEventListener('click', shareSelectedText);
    $('btn-sel-translate').addEventListener('click', translateSelectedText);
    $('btn-sel-gemini').addEventListener('click', explainWithGemini);
    $('btn-sel-clear').addEventListener('click', clearTextSelection);
    $('cmd-copy-sel').addEventListener('click', copySelectedText);
    $('cmd-share-sel').addEventListener('click', shareSelectedText);
    $('cmd-translate-sel').addEventListener('click', () => {
      if ($('cmd-translate-sel').getAttribute('aria-disabled') === 'true') {
        showToast('Selecciona primero el texto que deseas traducir');
        return;
      }
      translateSelectedText();
    });
    $('cmd-gemini-sel').addEventListener('click', () => {
      if ($('cmd-gemini-sel').getAttribute('aria-disabled') === 'true') {
        showToast('Selecciona primero la parte del texto para consultar en Gemini');
        return;
      }
      explainWithGemini();
    });
    $('cmd-translate-doc').addEventListener('click', translateWholeDocument);

    // Voice Dictation controls
    $('btn-quick-dictate').addEventListener('click', toggleVoiceDictation);
    $('cmd-dictate-ribbon').addEventListener('click', toggleVoiceDictation);
    $('btn-stop-dictation').addEventListener('click', stopVoiceDictation);
    $('sel-dictation-lang').addEventListener('change', (e) => {
      state.dictationLang = e.target.value || 'es-419';
      if (state.isDictating) {
        stopVoiceDictation();
        setTimeout(startVoiceDictation, 250);
      }
    });

    // Top bar & Exit buttons
    $('btn-exit-lib').addEventListener('click', confirmExitApp);
    $('btn-exit-editor').addEventListener('click', confirmExitApp);
    $('btn-about-lib').addEventListener('click', () => openDialog($('dlg-about')));
    $('cmd-about-editor').addEventListener('click', () => openDialog($('dlg-about')));
    $('btn-back-library').addEventListener('click', handleBackToLibrary);
    $('btn-doc-title').addEventListener('click', promptRenameActiveDoc);
    $('btn-quick-save').addEventListener('click', saveCurrentDocument);

    // Library actions
    $('btn-new-doc').addEventListener('click', promptNewDocument);
    $('btn-open-device').addEventListener('click', () => {
      if (hasAndroidBridge()) {
        window.AndroidBridge.openSystemFilePicker();
      } else {
        $('fallback-doc-input').click();
      }
    });

    $('fallback-doc-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const buf = await file.arrayBuffer();
      const b64 = window.DulosDocEngine.uint8ArrayToBase64(new Uint8Array(buf));
      const ext = (file.name.split('.').pop() || 'docx').toLowerCase();
      const res = Bridge.createLocal(file.name, ext, b64, 'Archivo abierto localmente');
      if (res.ok && res.doc) await openDocumentById(res.doc.id);
      e.target.value = '';
    });

    document.querySelectorAll('[data-lib-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchLibraryTab(btn.dataset.libTab));
    });

    $('lib-search').addEventListener('input', (e) => {
      state.libSearch = e.target.value;
      $('btn-clear-search').hidden = !state.libSearch;
      renderLibrary();
    });
    $('btn-clear-search').addEventListener('click', () => {
      state.libSearch = '';
      $('lib-search').value = '';
      $('btn-clear-search').hidden = true;
      renderLibrary();
    });

    // Delegated document list actions
    $('doc-list').addEventListener('click', async (e) => {
      const openBtn = e.target.closest('[data-open-id]');
      if (openBtn) {
        await openDocumentById(openBtn.dataset.openId);
        return;
      }
      const favBtn = e.target.closest('[data-fav-id]');
      if (favBtn) {
        Bridge.toggleFavorite(favBtn.dataset.favId);
        refreshLibrary();
        return;
      }
      const delBtn = e.target.closest('[data-del-id]');
      if (delBtn) {
        const docId = delBtn.dataset.delId;
        const doc = state.library.find((d) => d.id === docId);
        $('dlg-delete-msg').textContent = `¿Deseas eliminar "${doc?.name || 'este documento'}" de la biblioteca?`;
        const res = await openDialog($('dlg-delete'));
        if (res === 'delete') {
          Bridge.deleteDoc(docId);
          refreshLibrary();
          showToast('Documento eliminado');
        }
      }
    });

    // Ribbon tabs
    document.querySelectorAll('[data-ribbon-tab]').forEach((btn) => {
      btn.addEventListener('click', () => switchRibbonTab(btn.dataset.ribbonTab));
    });

    // Reading Mode Toggle
    $('btn-toggle-reading').addEventListener('click', () => {
      if (state.isReadingMode) exitReadingMode();
      else enterReadingMode();
    });
    $('cmd-view-reading').addEventListener('click', enterReadingMode);

    // Control A: Visual Reading Scaling (Top Reading Bar + Bottom Status Bar)
    $('read-dec').addEventListener('click', () => setVisualReadingScale(state.readScalePct - 10, false));
    $('read-inc').addEventListener('click', () => setVisualReadingScale(state.readScalePct + 10, false));
    $('read-slider-top').addEventListener('input', (e) => setVisualReadingScale(Number(e.target.value), false));
    $('read-reset-top').addEventListener('click', () => setVisualReadingScale(100, false));

    $('bar-scale-dec').addEventListener('click', () => setVisualReadingScale(state.readScalePct - 10, true));
    $('bar-scale-inc').addEventListener('click', () => setVisualReadingScale(state.readScalePct + 10, true));
    $('bar-scale-slider').addEventListener('input', (e) => setVisualReadingScale(Number(e.target.value), true));
    $('bar-scale-readout').addEventListener('click', () => setVisualReadingScale(100, false));

    // Control B: Real Document Formatting (Inicio Tab)
    $('cmd-undo').addEventListener('click', () => state.editor?.chain().focus().undo().run());
    $('cmd-redo').addEventListener('click', () => state.editor?.chain().focus().redo().run());

    $('sel-font-family').addEventListener('pointerdown', saveCurrentSelection);
    $('sel-font-family').addEventListener('change', (e) => applyRealFontFamily(e.target.value));

    $('inp-font-size').addEventListener('focus', saveCurrentSelection);
    $('inp-font-size').addEventListener('change', (e) => applyRealFontSize(e.target.value));
    $('inp-font-size').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        applyRealFontSize(e.target.value);
      }
    });
    $('cmd-fs-dec').addEventListener('click', () => {
      const cur = parseInt($('inp-font-size').value, 10) || 11;
      applyRealFontSize(Math.max(8, cur - 1));
    });
    $('cmd-fs-inc').addEventListener('click', () => {
      const cur = parseInt($('inp-font-size').value, 10) || 11;
      applyRealFontSize(Math.min(72, cur + 1));
    });

    $('cmd-bold').addEventListener('click', () => state.editor?.chain().focus().toggleBold().run());
    $('cmd-italic').addEventListener('click', () => state.editor?.chain().focus().toggleItalic().run());
    $('cmd-underline').addEventListener('click', () => state.editor?.chain().focus().toggleUnderline().run());
    $('cmd-strike').addEventListener('click', () => state.editor?.chain().focus().toggleStrike().run());

    $('inp-text-color').addEventListener('pointerdown', saveCurrentSelection);
    $('inp-text-color').addEventListener('input', (e) => {
      $('swatch-text-color').style.background = e.target.value;
      let chain = state.editor.chain().focus();
      if (state.savedSelection) chain = chain.setTextSelection(state.savedSelection);
      chain.setColor(e.target.value).run();
    });

    $('inp-highlight-color').addEventListener('pointerdown', saveCurrentSelection);
    $('inp-highlight-color').addEventListener('input', (e) => {
      $('swatch-highlight').style.background = e.target.value;
      let chain = state.editor.chain().focus();
      if (state.savedSelection) chain = chain.setTextSelection(state.savedSelection);
      chain.setHighlight({ color: e.target.value }).run();
    });
    $('cmd-clear-highlight').addEventListener('click', () => state.editor?.chain().focus().unsetHighlight().run());

    document.querySelectorAll('[data-align]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.editor?.chain().focus().setTextAlign(btn.dataset.align).run();
      });
    });

    $('cmd-bullet-list').addEventListener('click', () => state.editor?.chain().focus().toggleBulletList().run());
    $('cmd-ordered-list').addEventListener('click', () => state.editor?.chain().focus().toggleOrderedList().run());
    $('cmd-indent').addEventListener('click', () => state.editor?.chain().focus().increaseIndent().run());
    $('cmd-outdent').addEventListener('click', () => state.editor?.chain().focus().decreaseIndent().run());

    $('sel-line-height').addEventListener('change', (e) => {
      state.editor?.chain().focus().setLineHeight(e.target.value).run();
    });

    $('sel-block-style').addEventListener('change', (e) => {
      const val = e.target.value;
      const chain = state.editor?.chain().focus();
      if (!chain) return;
      if (val === 'p') chain.setParagraph().run();
      else if (val === 'h1') chain.setHeading({ level: 1 }).run();
      else if (val === 'h2') chain.setHeading({ level: 2 }).run();
      else if (val === 'h3') chain.setHeading({ level: 3 }).run();
      else if (val === 'blockquote') chain.toggleBlockquote().run();
    });

    $('cmd-clear-format').addEventListener('click', () => {
      state.editor?.chain().focus().unsetAllMarks().clearNodes().run();
      showToast('Formato limpiado');
    });

    // INSERTAR Tab
    $('cmd-insert-table').addEventListener('click', async () => {
      const choice = await openDialog($('dlg-table'));
      if (choice !== 'insert') return;
      const rows = Math.max(1, Math.min(30, parseInt($('inp-tbl-rows').value, 10) || 3));
      const cols = Math.max(1, Math.min(12, parseInt($('inp-tbl-cols').value, 10) || 3));
      const withHeaderRow = $('chk-tbl-header').checked;
      state.editor?.chain().focus().insertTable({ rows, cols, withHeaderRow }).run();
    });

    $('cmd-tbl-add-row').addEventListener('click', () => state.editor?.chain().focus().addRowAfter().run());
    $('cmd-tbl-add-col').addEventListener('click', () => state.editor?.chain().focus().addColumnAfter().run());
    $('cmd-tbl-del-row').addEventListener('click', () => state.editor?.chain().focus().deleteRow().run());
    $('cmd-tbl-del-col').addEventListener('click', () => state.editor?.chain().focus().deleteColumn().run());
    $('cmd-tbl-delete').addEventListener('click', () => state.editor?.chain().focus().deleteTable().run());

    $('cmd-insert-image').addEventListener('click', () => {
      if (hasAndroidBridge()) {
        window.AndroidBridge.openImagePicker();
      } else {
        $('fallback-image-input').click();
      }
    });

    $('fallback-image-input').addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          state.editor?.chain().focus().setImage({ src: reader.result }).run();
        }
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    const openHeaderFooterDialog = async () => {
      $('inp-doc-header').value = state.headerText || '';
      $('inp-doc-footer').value = state.footerText || '';
      const choice = await openDialog($('dlg-hf'));
      if (choice !== 'apply') return;
      state.headerText = $('inp-doc-header').value.trim();
      state.footerText = $('inp-doc-footer').value.trim();
      renderHeaderFooterBands();
      markDirty(true);
      if (state.activeDoc) state.activeDoc.editedSinceOpen = true;
      showToast('Encabezado y pie actualizados');
    };
    $('cmd-edit-header-footer').addEventListener('click', openHeaderFooterDialog);
    $('doc-header-display').addEventListener('click', openHeaderFooterDialog);
    $('doc-footer-display').addEventListener('click', openHeaderFooterDialog);

    $('cmd-insert-link').addEventListener('click', async () => {
      const prev = state.editor?.getAttributes('link')?.href || '';
      $('inp-link-url').value = prev;
      const choice = await openDialog($('dlg-link'));
      if (choice === 'remove') {
        state.editor?.chain().focus().unsetLink().run();
      } else if (choice === 'apply') {
        const url = $('inp-link-url').value.trim();
        if (url) state.editor?.chain().focus().setLink({ href: url }).run();
      }
    });

    $('cmd-insert-pagebreak').addEventListener('click', () => {
      state.editor?.chain().focus().insertPageBreak().run();
    });
    $('cmd-insert-hr').addEventListener('click', () => {
      state.editor?.chain().focus().setHorizontalRule().run();
    });
    $('cmd-insert-date').addEventListener('click', () => {
      const today = new Intl.DateTimeFormat('es', { dateStyle: 'long' }).format(new Date());
      state.editor?.chain().focus().insertContent(today).run();
    });

    // DISPOSICIÓN Tab
    ['sel-margins', 'sel-orientation', 'sel-page-size', 'sel-columns'].forEach((id) => {
      $(id).addEventListener('change', () => {
        state.layout = {
          margins: $('sel-margins').value,
          orientation: $('sel-orientation').value,
          pageSize: $('sel-page-size').value,
          columns: $('sel-columns').value,
        };
        applyLayoutToPaper();
        markDirty(true);
        if (state.activeDoc) state.activeDoc.editedSinceOpen = true;
      });
    });

    // VISTA Tab
    $('cmd-find-replace').addEventListener('click', () => {
      $('find-bar').hidden = !$('find-bar').hidden;
      if (!$('find-bar').hidden) $('find-input').focus();
    });
    $('btn-close-find').addEventListener('click', () => {
      $('find-bar').hidden = true;
    });
    $('btn-find-next').addEventListener('click', () => performFind($('find-input').value.trim()));
    $('btn-replace-all').addEventListener('click', () =>
      performReplaceAll($('find-input').value.trim(), $('replace-input').value)
    );

    $('cmd-save-as').addEventListener('click', saveAsDocument);
    $('cmd-print-pdf').addEventListener('click', () => {
      if (!state.activeDoc) return;
      const printable = window.DulosDocEngine.buildPrintableHtml({
        title: state.activeDoc.name,
        html: state.editor ? state.editor.getHTML() : '<p></p>',
        headerText: state.headerText,
        footerText: state.footerText,
        layout: state.layout,
      });
      if (hasAndroidBridge()) {
        window.AndroidBridge.printOrExportPdf(state.activeDoc.name, printable);
      } else {
        const w = window.open('', '_blank');
        if (w) {
          w.document.write(printable);
          w.document.close();
          w.print();
        }
      }
    });

    $('cmd-share-doc').addEventListener('click', async () => {
      if (!state.activeDoc) return;
      if (state.isDirty) await saveCurrentDocument();
      if (hasAndroidBridge()) {
        window.AndroidBridge.shareDocument(state.activeDoc.id);
      } else {
        showToast('Compartir disponible en Android');
      }
    });
  }

  /* ==================== GLOBAL CALLBACKS FROM KOTLIN ==================== */
  window.DulosApp = {
    onAndroidBack: handleAndroidBack,
    onNativeDocumentOpened(entry) {
      refreshLibrary();
      if (entry && entry.id) {
        openDocumentById(entry.id);
      }
    },
    onNativeSaveAsCompleted(result) {
      if (result && result.ok && result.doc) {
        if (state.activeDoc) {
          state.activeDoc.id = result.doc.id;
          state.activeDoc.name = result.doc.name;
          state.activeDoc.format = result.doc.format;
          state.activeDoc.sourceType = result.doc.sourceType;
          $('doc-title-text').textContent = result.doc.name;
          $('status-format').textContent = (result.doc.format || 'docx').toUpperCase();
        }
        markDirty(false);
        refreshLibrary();
        showToast(`Guardado como ${result.doc.name}`);
      } else {
        showToast(result?.error || 'No se pudo guardar la copia');
      }
    },
    onNativeImagePicked(payload) {
      if (payload && payload.dataUrl && state.editor) {
        state.editor.chain().focus().setImage({ src: payload.dataUrl }).run();
        showToast('Imagen insertada');
      }
    },
    onVoiceDictationState(payload) {
      if (!payload) return;
      setDictationUI(Boolean(payload.active), payload.status || '', Boolean(payload.isError));
    },
    onVoiceDictationPartial(payload) {
      if (payload && payload.text && $('dictation-live-preview')) {
        $('dictation-live-preview').textContent = `${payload.text}...`;
      }
    },
    onVoiceDictationFinal(payload) {
      if (payload && payload.text) {
        insertDictatedText(payload.text);
      }
    },
  };

  /* ==================== BOOTSTRAP ==================== */
  function bootstrap() {
    installDialogLightDismissFallback();
    installToolbarFocusGroupFallback();
    bindEvents();

    if (hasAndroidBridge()) {
      try {
        const info = JSON.parse(window.AndroidBridge.getAppInfo());
        $('about-version').textContent = `Versión ${info.versionName} · 100% Offline`;
      } catch {
        // default version text
      }
    }

    refreshLibrary();
    showScreen('library');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bootstrap);
  } else {
    bootstrap();
  }
})();
