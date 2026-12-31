# Dulos Doc

Aplicación Android **100% offline-first** para leer y editar documentos enriquecidos (`.docx`, `.doc`, `.rtf`, `.txt`) con experiencia de ofimática móvil profesional.

## Características principales
- **Tema claro corporativo**: acento `#2B579A`, área de trabajo `#F3F2F1`, cinta compacta adaptable a móvil (**Inicio**, **Insertar**, **Disposición**, **Vista**).
- **Control dual de tipografía**:
  - **Escalado visual en Modo Lectura** (`A-` / `A+` y deslizador de `12sp` a `36sp` / `80%` a `200%`): reflujo automático al ancho de pantalla sin `transform: scale()` ni zoom horizontal, sin alterar el archivo original.
  - **Edición real y permanente** (pestaña **Inicio**): tamaño de fuente real de `8` a `72 pt` (entrada manual y botones `A↓`/`A↑`), familia tipográfica (`Calibri`, `Arial`, `Times New Roman`, `Georgia`, `Verdana`, `Courier New`, `Roboto`, `Cambria`, `Tahoma`, `Trebuchet MS`, `Garamond`), negrita, cursiva, subrayado, tachado, color, resaltado, alineación, interlineado y listas.
- **Selección, copia y compartido directo**: al seleccionar cualquier fragmento de texto (en Edición o Lectura), aparece la barra flotante para **copiar al portapapeles** o **compartir por WhatsApp** o cualquier aplicación instalada.
- **Traductor Google y Modo Gemini (ida y vuelta)**: al seleccionar texto se habilitan las herramientas **Traductor Google** (abre la ventana del traductor con el texto ya cargado) y **Gemini** (abre Gemini con un prompt listo solicitando explicar el fragmento seleccionado). Al pulsar *Atrás* en el celular, regresas directamente al mismo punto dentro de **Dulos Doc**.
- **Modo Dictado por Voz**: permite redactar texto usando solo la voz con reconocimiento continuo de Android y corrección automática de reglas ortográficas y gramaticales del español (mayúsculas, puntuación, signos `¿...?` y `¡...!`, tildes y comandos hablados como *«coma»* o *«punto y aparte»*).
- **Fidelidad y exportación**: soporte de tablas, listas, encabezados, pies de página, imágenes incrustadas, guardado local o por Android SAF (`Guardar como`), impresión y exportación a PDF.
- **Navegación Android completa**: soporte nativo del botón/gesto físico Atrás y botón de salida (`X`) con diálogo de confirmación.

## Compilación local del APK
```bash
./gradlew assembleRelease
```
El APK listo para instalar se genera en:
`app/build/outputs/apk/release/app-release.apk`

## Compilación automática en GitHub Actions
Al subir este repositorio a GitHub, el flujo `.github/workflows/build-apk.yml` compila el proyecto automáticamente y publica el artefacto **`DulosDoc.apk`** en la pestaña **Actions**.

---
**Diseñado por Gerardo Velázquez**
