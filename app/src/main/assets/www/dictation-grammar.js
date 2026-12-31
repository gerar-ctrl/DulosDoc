/* ============================================================================
 * Dulos Doc - Spanish Orthography & Grammar Post-Processor for Voice Dictation
 * Enforces RAE spacing, capitalization, paired ¿...? / ¡...!, unambiguous accents,
 * and spoken punctuation commands ("coma", "punto y aparte", etc.).
 * ============================================================================ */
(function (global) {
  'use strict';

  // Unambiguous Spanish words that never exist without tilde/ñ
  const UNAMBIGUOUS_ES_FIXES = {
    tambien: 'también',
    despues: 'después',
    ademas: 'además',
    todavia: 'todavía',
    segun: 'según',
    quiza: 'quizá',
    quizas: 'quizás',
    asi: 'así',
    ahi: 'ahí',
    aqui: 'aquí',
    alla: 'allá',
    detras: 'detrás',
    atras: 'atrás',
    jamas: 'jamás',
    facil: 'fácil',
    dificil: 'difícil',
    rapido: 'rápido',
    rapida: 'rápida',
    rapidamente: 'rápidamente',
    facilmente: 'fácilmente',
    dificilmente: 'difícilmente',
    ultimamente: 'últimamente',
    unicamente: 'únicamente',
    automaticamente: 'automáticamente',
    automatico: 'automático',
    automatica: 'automática',
    pagina: 'página',
    paginas: 'páginas',
    parrafo: 'párrafo',
    parrafos: 'párrafos',
    codigo: 'código',
    codigos: 'códigos',
    telefono: 'teléfono',
    telefonos: 'teléfonos',
    numero: 'número',
    numeros: 'números',
    musica: 'música',
    tecnologia: 'tecnología',
    energia: 'energía',
    economia: 'economía',
    geografia: 'geografía',
    biologia: 'biología',
    filosofia: 'filosofía',
    ortografia: 'ortografía',
    gramatica: 'gramática',
    matematica: 'matemática',
    matematicas: 'matemáticas',
    informatica: 'informática',
    espanol: 'español',
    espanola: 'española',
    manana: 'mañana',
    pequeno: 'pequeño',
    pequena: 'pequeña',
    pequenos: 'pequeños',
    pequenas: 'pequeñas',
    nino: 'niño',
    nina: 'niña',
    ninos: 'niños',
    ninas: 'niñas',
    senor: 'señor',
    senora: 'señora',
    senores: 'señores',
    habia: 'había',
    habian: 'habían',
    tenia: 'tenía',
    tenian: 'tenían',
    podria: 'podría',
    podrian: 'podrían',
    deberia: 'debería',
    deberian: 'deberían',
    estaria: 'estaría',
    haria: 'haría',
    tendria: 'tendría',
    vendria: 'vendría',
    sabria: 'sabría',
    diria: 'diría',
    queria: 'quería',
    dia: 'día',
    dias: 'días',
    pais: 'país',
    paises: 'países',
    raiz: 'raíz',
    maiz: 'maíz',
    cafe: 'café',
    sofa: 'sofá',
    arbol: 'árbol',
    lapiz: 'lápiz',
    carcel: 'cárcel',
    azucar: 'azúcar',
    angel: 'ángel',
    exito: 'éxito',
    medico: 'médico',
    medica: 'médica',
    tecnico: 'técnico',
    tecnica: 'técnica',
    basico: 'básico',
    basica: 'básica',
    logico: 'lógico',
    logica: 'lógica',
    unico: 'único',
    unica: 'única',
    ultimo: 'último',
    ultima: 'última',
    proximo: 'próximo',
    proxima: 'próxima',
    maximo: 'máximo',
    maxima: 'máxima',
    minimo: 'mínimo',
    minima: 'mínima',
    sabado: 'sábado',
    miercoles: 'miércoles',
    titulo: 'título',
    titulos: 'títulos',
    capitulo: 'capítulo',
    capitulos: 'capítulos',
    articulo: 'artículo',
    articulos: 'artículos',
    proposito: 'propósito',
    analisis: 'análisis',
    sintesis: 'síntesis',
    hipotesis: 'hipótesis',
    parentesis: 'paréntesis',
    enfasis: 'énfasis',
    metodo: 'método',
    metodos: 'métodos',
    periodo: 'período',
    caracteristica: 'característica',
    caracteristicas: 'características',
    estadistica: 'estadística',
    estadisticas: 'estadísticas',
    politica: 'política',
    publica: 'pública',
    publico: 'público',
    economico: 'económico',
    economica: 'económica',
    academico: 'académico',
    academica: 'académica',
    electronico: 'electrónico',
    electronica: 'electrónica',
    imagenes: 'imágenes',
    jovenes: 'jóvenes',
    origenes: 'orígenes',
    margenes: 'márgenes',
    examenes: 'exámenes',
    resumenes: 'resúmenes',
    volumenes: 'volúmenes',
  };

  function preserveCase(original, replacement) {
    if (!original) return replacement;
    if (original === original.toUpperCase() && original.length > 1) {
      return replacement.toUpperCase();
    }
    if (original[0] === original[0].toUpperCase()) {
      return replacement[0].toUpperCase() + replacement.slice(1);
    }
    return replacement;
  }

  function applySpokenCommands(text, isSpanish) {
    let s = String(text || '').trim();
    if (!s) return '';

    if (isSpanish) {
      // Multi-word commands first
      s = s.replace(/\b(punto y aparte|nuevo p[aá]rrafo|siguiente p[aá]rrafo)\b/gi, '.\n\n');
      s = s.replace(/\b(salto de l[ií]nea|nueva l[ií]nea)\b/gi, '\n');
      s = s.replace(/\b(punto y seguido|punto final)\b/gi, '. ');
      s = s.replace(/\bpunto y coma\b/gi, '; ');
      s = s.replace(/\bdos puntos\b/gi, ': ');
      s = s.replace(/\bpuntos suspensivos\b/gi, '... ');
      s = s.replace(/\b(abrir interrogaci[oó]n|signo de interrogaci[oó]n)\b/gi, '¿');
      s = s.replace(/\bcerrar interrogaci[oó]n\b/gi, '? ');
      s = s.replace(/\b(abrir exclamaci[oó]n|signo de exclamaci[oó]n)\b/gi, '¡');
      s = s.replace(/\bcerrar exclamaci[oó]n\b/gi, '! ');
      s = s.replace(/\babrir par[eé]ntesis\b/gi, '(');
      s = s.replace(/\bcerrar par[eé]ntesis\b/gi, ')');
      s = s.replace(/\babrir comillas\b/gi, '«');
      s = s.replace(/\bcerrar comillas\b/gi, '»');
      s = s.replace(/\bcoma\b/gi, ', ');
      // "punto" at the very end of an utterance -> period (avoids corrupting "el punto de vista")
      s = s.replace(/\s+punto$/i, '.');
    } else {
      s = s.replace(/\bnew paragraph\b/gi, '.\n\n');
      s = s.replace(/\bnew line\b/gi, '\n');
      s = s.replace(/\bquestion mark\b/gi, '? ');
      s = s.replace(/\bexclamation (mark|point)\b/gi, '! ');
      s = s.replace(/\bsemicolon\b/gi, '; ');
      s = s.replace(/\bcolon\b/gi, ': ');
      s = s.replace(/\bcomma\b/gi, ', ');
      s = s.replace(/\s+period$/i, '.');
    }
    return s;
  }

  function applySpanishAccents(text) {
    return text.replace(/\b([A-Za-zÁÉÍÓÚÜÑáéíóúüñ]{3,})\b/g, (word) => {
      const lower = word.toLowerCase();
      if (UNAMBIGUOUS_ES_FIXES[lower]) {
        return preserveCase(word, UNAMBIGUOUS_ES_FIXES[lower]);
      }
      // Singular Spanish nouns ending in "-cion" (length >= 5) always take an accent ("-ción")
      if (lower.length >= 5 && lower.endsWith('cion')) {
        const fixed = lower.slice(0, -4) + 'ción';
        return preserveCase(word, fixed);
      }
      return word;
    });
  }

  function ensureSpanishPairedMarks(text) {
    // Split by sentence terminators while keeping terminators
    const segments = text.split(/([.?!…]+|\n+)/);
    const out = [];
    for (let i = 0; i < segments.length; i++) {
      const cur = segments[i];
      const next = segments[i + 1] || '';
      if (next.includes('?') && cur && !cur.includes('¿')) {
        const trimmedLead = cur.match(/^(\s*)(.*)$/s);
        if (trimmedLead && trimmedLead[2].trim()) {
          out.push(trimmedLead[1] + '¿' + trimmedLead[2]);
          continue;
        }
      }
      if (next.includes('!') && cur && !cur.includes('¡')) {
        const trimmedLead = cur.match(/^(\s*)(.*)$/s);
        if (trimmedLead && trimmedLead[2].trim()) {
          out.push(trimmedLead[1] + '¡' + trimmedLead[2]);
          continue;
        }
      }
      out.push(cur);
    }
    let joined = out.join('');
    // Accent Spanish interrogative/exclamative pronouns right after ¿ or ¡ (RAE rule)
    const INT_EX_MAP = {
      que: 'qué',
      como: 'cómo',
      cuando: 'cuándo',
      donde: 'dónde',
      cual: 'cuál',
      cuales: 'cuáles',
      quien: 'quién',
      quienes: 'quiénes',
      cuanto: 'cuánto',
      cuanta: 'cuánta',
      cuantos: 'cuántos',
      cuantas: 'cuántas',
    };
    joined = joined.replace(/([¿¡])([A-Za-z]+)/g, (m, mark, w) => {
      const fixed = INT_EX_MAP[w.toLowerCase()];
      return fixed ? mark + preserveCase(w, fixed) : m;
    });
    joined = joined.replace(/¿([Cc]ómo)\s+estas\?/g, '¿$1 estás?');
    return joined;
  }

  function normalizeSpacingAndPunctuation(text) {
    let s = text;
    // Normalize horizontal spaces
    s = s.replace(/[ \t]+/g, ' ');
    // No spaces before closing punctuation
    s = s.replace(/\s+([,.;:?!)\]»])/g, '$1');
    // No spaces right after opening punctuation
    s = s.replace(/([¿¡(\[«])\s+/g, '$1');
    // Collapse accidental double punctuation (keep ellipsis ...)
    s = s.replace(/,{2,}/g, ',');
    s = s.replace(/\.{2}(?!\.)/g, '.');
    s = s.replace(/([.?!]),/g, '$1');
    s = s.replace(/,([.?!])/g, '$1');
    // Ensure one space after punctuation followed by a letter, digit, or opening mark
    s = s.replace(/([,.;:?!])([^\s\n,.;:?!)\]»"'])/g, '$1 $2');
    // Trim spaces around newlines
    s = s.replace(/[ \t]*\n[ \t]*/g, '\n');
    return s.trim();
  }

  function applyCapitalization(text, shouldCapitalizeStart) {
    let s = text;
    if (shouldCapitalizeStart) {
      s = s.replace(/^([¿¡(\[«"'\s]*)([a-záéíóúüñ])/, (_, pre, ch) => pre + ch.toUpperCase());
    }
    // Capitalize after sentence-ending punctuation or newline
    s = s.replace(
      /([.?!…]\s+|\n+)([¿¡(\[«"']*)([a-záéíóúüñ])/g,
      (_, sep, open, ch) => sep + open + ch.toUpperCase()
    );
    return s;
  }

  function formatDictation(rawSpeech, options = {}) {
    const precedingText = String(options.precedingText || '');
    const lang = String(options.lang || 'es-419').toLowerCase();
    const isSpanish = lang.startsWith('es');
    const autoPeriod = options.autoPeriod !== false;

    let s = applySpokenCommands(rawSpeech, isSpanish);
    if (!s) return { paragraphs: [], needsLeadingSpace: false };

    if (isSpanish) {
      s = applySpanishAccents(s);
    }

    s = normalizeSpacingAndPunctuation(s);

    if (isSpanish) {
      s = ensureSpanishPairedMarks(s);
    }

    // Determine whether we are starting a new sentence based on preceding editor text
    const trimmedPrev = precedingText.replace(/[ \t]+$/, '');
    const startsNewSentence =
      trimmedPrev.length === 0 || /[.?!…:\n]$/.test(trimmedPrev);

    s = applyCapitalization(s, startsNewSentence);

    // Add sentence-ending period for complete utterances when autoPeriod is enabled
    const paragraphs = s.split(/\n{2,}/).map((p) => p.trim());
    const formattedParagraphs = paragraphs.map((para, idx) => {
      if (!para) return '';
      if (autoPeriod && idx === paragraphs.length - 1) {
        const wordCount = para.split(/\s+/).filter(Boolean).length;
        if (wordCount >= 2 && !/[.?!…:;,\n]$/.test(para)) {
          return para + '.';
        }
      }
      return para;
    });

    const firstPara = formattedParagraphs[0] || '';
    const startsWithClosePunct = /^[,.;:?!)\]»]/.test(firstPara);
    const needsLeadingSpace =
      precedingText.length > 0 &&
      !/[\s\n¿¡(\[«]$/.test(precedingText) &&
      !startsWithClosePunct;

    return {
      paragraphs: formattedParagraphs,
      needsLeadingSpace,
    };
  }

  global.DulosDictationGrammar = {
    formatDictation,
  };
})(window);
