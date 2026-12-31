import JSZip from 'jszip';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '../app/src/main/assets/samples');
fs.mkdirSync(outDir, { recursive: true });

// Generate a clean, valid 360x64 corporate blue (#2B579A) PNG banner without native dependencies
function createBannerPng() {
  const width = 360;
  const height = 64;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowOff = y * (width * 4 + 1);
    raw[rowOff] = 0; // filter none
    for (let x = 0; x < width; x++) {
      const p = rowOff + 1 + x * 4;
      // Subtle corporate blue gradient (#2B579A -> #1E3F73) with accent bar
      const t = x / width;
      const isAccent = x < 14;
      raw[p] = isAccent ? 232 : Math.round(43 + (30 - 43) * t);
      raw[p + 1] = isAccent ? 239 : Math.round(87 + (63 - 87) * t);
      raw[p + 2] = isAccent ? 248 : Math.round(154 + (115 - 154) * t);
      raw[p + 3] = 255;
    }
  }
  const crcTable = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcTable[n] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const t = Buffer.from(type, 'ascii');
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
    return Buffer.concat([len, t, data, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function createSampleDocx({ fileName, headerText, footerText, bodyXml, includeBanner }) {
  const zip = new JSZip();
  const banner = includeBanner ? createBannerPng() : null;

  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      (banner ? '<Default Extension="png" ContentType="image/png"/>' : '') +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>' +
      '<Override PartName="/word/header1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.header+xml"/>' +
      '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>' +
      '</Types>'
  );

  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '</Relationships>'
  );

  zip.file(
    'word/_rels/document.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>' +
      '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>' +
      '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
      (banner
        ? '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/banner.png"/>'
        : '') +
      '</Relationships>'
  );

  zip.file(
    'word/styles.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>' +
      '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:rPr><w:b/><w:color w:val="2B579A"/><w:sz w:val="40"/></w:rPr></w:style>' +
      '<w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:rPr><w:b/><w:color w:val="1E3F73"/><w:sz w:val="30"/></w:rPr></w:style>' +
      '</w:styles>'
  );

  zip.file(
    'word/numbering.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:numbering xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
      '<w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum>' +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
      '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
      '</w:numbering>'
  );

  zip.file(
    'word/header1.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:hdr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:p><w:pPr><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:color w:val="605E5C"/><w:sz w:val="18"/></w:rPr><w:t>${headerText}</w:t></w:r></w:p></w:hdr>`
  );

  zip.file(
    'word/footer1.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:ftr xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:color w:val="605E5C"/><w:sz w:val="18"/></w:rPr><w:t>${footerText}</w:t></w:r></w:p></w:ftr>`
  );

  if (banner) {
    zip.file('word/media/banner.png', banner);
  }

  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" ' +
      'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
      '<w:body>' +
      bodyXml +
      '<w:sectPr>' +
      '<w:headerReference w:type="default" r:id="rId3"/>' +
      '<w:footerReference w:type="default" r:id="rId4"/>' +
      '<w:pgSz w:w="12240" w:h="15840"/>' +
      '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>' +
      '</w:sectPr>' +
      '</w:body></w:document>'
  );

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  fs.writeFileSync(path.join(outDir, fileName), buf);
  console.log(`Generated ${fileName} (${buf.length} bytes)`);
}

const bannerRunXml =
  '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:drawing>' +
  '<wp:inline distT="0" distB="0" distL="0" distR="0" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing">' +
  '<wp:extent cx="3429000" cy="609600"/><wp:docPr id="1" name="Banner Dulos Doc"/>' +
  '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">' +
  '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
  '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
  '<pic:nvPicPr><pic:cNvPr id="1" name="Banner Dulos Doc"/><pic:cNvPicPr/></pic:nvPicPr>' +
  '<pic:blipFill><a:blip r:embed="rId5"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
  '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="3429000" cy="609600"/></a:xfrm>' +
  '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic>' +
  '</wp:inline></w:drawing></w:r></w:p>';

await createSampleDocx({
  fileName: 'Guia_Dulos_Doc.docx',
  headerText: 'Dulos Doc · Guía de Bienvenida',
  footerText: 'Diseñado por Gerardo Velázquez · Suite Ofimática Offline',
  includeBanner: true,
  bodyXml:
    bannerRunXml +
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="2B579A"/><w:sz w:val="40"/></w:rPr><w:t>Bienvenido a Dulos Doc</w:t></w:r></w:p>' +
    '<w:p><w:r><w:rPr><w:sz w:val="24"/></w:rPr><w:t>Dulos Doc es tu aplicación móvil 100% local para leer y editar documentos enriquecidos (.docx, .doc, .rtf y .txt) sin depender de conexión a internet.</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="1E3F73"/><w:sz w:val="30"/></w:rPr><w:t>Control Dual de Tipografía</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Modo Lectura (Escalado Visual): </w:t></w:r><w:r><w:t>Usa A− / A+ o el deslizador inferior (12sp a 36sp · 80% a 200%) para reajustar el texto con reflujo automático al ancho del teléfono sin alterar el archivo original.</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Edición Real del Documento: </w:t></w:r><w:r><w:t>Selecciona cualquier texto en la pestaña Inicio para cambiar de forma permanente la familia tipográfica y el tamaño exacto entre 8 y 72 pt.</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Copiar y Compartir Selección: </w:t></w:r><w:r><w:t>Mantén presionado y selecciona cualquier pasaje para copiarlo o enviarlo directamente por WhatsApp u otra aplicación.</w:t></w:r></w:p>' +
    '<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:color="BFBFBF"/><w:left w:val="single" w:sz="4" w:color="BFBFBF"/><w:bottom w:val="single" w:sz="4" w:color="BFBFBF"/><w:right w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideH w:val="single" w:sz="4" w:color="BFBFBF"/><w:insideV w:val="single" w:sz="4" w:color="BFBFBF"/></w:tblBorders></w:tblPr>' +
    '<w:tr><w:trPr><w:tblHeader/></w:trPr><w:tc><w:tcPr><w:shd w:val="clear" w:fill="E8EFF8"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:color w:val="1E3F73"/></w:rPr><w:t>Formato</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:shd w:val="clear" w:fill="E8EFF8"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:color w:val="1E3F73"/></w:rPr><w:t>Lectura</w:t></w:r></w:p></w:tc><w:tc><w:tcPr><w:shd w:val="clear" w:fill="E8EFF8"/></w:tcPr><w:p><w:r><w:rPr><w:b/><w:color w:val="1E3F73"/></w:rPr><w:t>Guardado</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>.docx</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Alta fidelidad</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Nativo completo</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>.rtf / .txt</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Compatible</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Nativo completo</w:t></w:r></w:p></w:tc></w:tr>' +
    '<w:tr><w:tc><w:p><w:r><w:t>.doc</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Extractor local</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>Copia a .docx</w:t></w:r></w:p></w:tc></w:tr>' +
    '</w:tbl>' +
    '<w:p><w:r><w:rPr><w:i/><w:color w:val="605E5C"/></w:rPr><w:t>Consejo: prueba seleccionar esta oración para cambiar su fuente a Georgia 16 pt o compartirla al instante.</w:t></w:r></w:p>',
});

await createSampleDocx({
  fileName: 'Informe_Ejecutivo_Ejemplo.docx',
  headerText: 'Informe Operativo Trimestral',
  footerText: 'Documento de muestra · Dulos Doc',
  includeBanner: false,
  bodyXml:
    '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="2B579A"/><w:sz w:val="36"/></w:rPr><w:t>Informe Ejecutivo Trimestral</w:t></w:r></w:p>' +
    '<w:p><w:r><w:t>Este documento de ejemplo permite verificar el renderizado fiel de encabezados, listas numeradas, tablas financieras y exportación directa a PDF sin conexión.</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:rPr><w:b/><w:color w:val="1E3F73"/><w:sz w:val="28"/></w:rPr><w:t>Objetivos Clave</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Consolidar la documentación operativa en formato estándar abierto.</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Facilitar la lectura cómoda en pantallas móviles con reflujo automático.</w:t></w:r></w:p>' +
    '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="2"/></w:numPr></w:pPr><w:r><w:t>Permitir edición rápida en terreno y envío directo de fragmentos clave.</w:t></w:r></w:p>',
});
