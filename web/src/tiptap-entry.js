import { Editor, Extension, Node, mergeAttributes } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import TextStyle from '@tiptap/extension-text-style';
import FontFamily from '@tiptap/extension-font-family';
import Color from '@tiptap/extension-color';
import Highlight from '@tiptap/extension-highlight';
import TextAlign from '@tiptap/extension-text-align';
import Table from '@tiptap/extension-table';
import TableRow from '@tiptap/extension-table-row';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import Image from '@tiptap/extension-image';
import Link from '@tiptap/extension-link';

/**
 * Custom FontSize extension (8pt to 72pt real document font size).
 * Stores exact pt value as inline style "font-size: Xpt" and data-pt attribute
 * so Reading Mode visual scaling never mutates the underlying document size.
 */
const FontSize = Extension.create({
  name: 'fontSize',
  addOptions() {
    return {
      types: ['textStyle'],
    };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          fontSize: {
            default: null,
            parseHTML: (element) => {
              const raw = element.getAttribute('data-pt') || element.style?.fontSize;
              if (!raw) return null;
              const trimmed = String(raw).trim();
              if (/^\d+(\.\d+)?$/.test(trimmed)) return `${trimmed}pt`;
              if (trimmed.endsWith('px')) {
                const pt = Math.round((parseFloat(trimmed) * 72) / 96 * 2) / 2;
                return `${Math.max(8, Math.min(72, pt))}pt`;
              }
              return trimmed;
            },
            renderHTML: (attributes) => {
              if (!attributes.fontSize) return {};
              const val = String(attributes.fontSize).trim();
              const ptStr = val.endsWith('pt') ? val : `${val}pt`;
              const ptNum = parseFloat(ptStr);
              return {
                style: `font-size: ${ptStr}`,
                'data-pt': Number.isFinite(ptNum) ? String(ptNum) : undefined,
              };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setFontSize:
        (fontSize) =>
        ({ chain }) => {
          const val = String(fontSize).endsWith('pt') ? String(fontSize) : `${fontSize}pt`;
          return chain().setMark('textStyle', { fontSize: val }).run();
        },
      unsetFontSize:
        () =>
        ({ chain }) => {
          return chain()
            .setMark('textStyle', { fontSize: null })
            .removeEmptyTextStyle()
            .run();
        },
    };
  },
});

/**
 * Custom LineHeight + Paragraph Spacing + Indent extension on paragraphs and headings.
 */
const ParagraphFormat = Extension.create({
  name: 'paragraphFormat',
  addOptions() {
    return {
      types: ['paragraph', 'heading'],
    };
  },
  addGlobalAttributes() {
    return [
      {
        types: this.options.types,
        attributes: {
          lineHeight: {
            default: null,
            parseHTML: (element) => element.style?.lineHeight || null,
            renderHTML: (attributes) => {
              if (!attributes.lineHeight) return {};
              return { style: `line-height: ${attributes.lineHeight}` };
            },
          },
          indent: {
            default: 0,
            parseHTML: (element) => {
              const attr = element.getAttribute('data-indent');
              if (attr) return Math.max(0, Math.min(8, parseInt(attr, 10) || 0));
              const ml = element.style?.marginLeft;
              if (ml && ml.endsWith('pt')) {
                return Math.max(0, Math.min(8, Math.round(parseFloat(ml) / 24)));
              }
              return 0;
            },
            renderHTML: (attributes) => {
              if (!attributes.indent || attributes.indent <= 0) return {};
              const pt = attributes.indent * 24;
              return {
                'data-indent': String(attributes.indent),
                style: `margin-left: ${pt}pt`,
              };
            },
          },
        },
      },
    ];
  },
  addCommands() {
    return {
      setLineHeight:
        (lineHeight) =>
        ({ commands }) => {
          return this.options.types.every((type) =>
            commands.updateAttributes(type, { lineHeight: String(lineHeight) })
          );
        },
      increaseIndent:
        () =>
        ({ state, commands }) => {
          const { from, to } = state.selection;
          let handled = false;
          state.doc.nodesBetween(from, to, (node) => {
            if (this.options.types.includes(node.type.name)) {
              const next = Math.min(8, (node.attrs.indent || 0) + 1);
              commands.updateAttributes(node.type.name, { indent: next });
              handled = true;
            }
          });
          return handled;
        },
      decreaseIndent:
        () =>
        ({ state, commands }) => {
          const { from, to } = state.selection;
          let handled = false;
          state.doc.nodesBetween(from, to, (node) => {
            if (this.options.types.includes(node.type.name)) {
              const next = Math.max(0, (node.attrs.indent || 0) - 1);
              commands.updateAttributes(node.type.name, { indent: next });
              handled = true;
            }
          });
          return handled;
        },
    };
  },
});

/**
 * Custom PageBreak node for document pagination.
 */
const PageBreak = Node.create({
  name: 'pageBreak',
  group: 'block',
  atom: true,
  parseHTML() {
    return [{ tag: 'div[data-page-break]' }, { tag: 'hr.page-break' }];
  },
  renderHTML({ HTMLAttributes }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-page-break': 'true',
        class: 'dulos-page-break',
        contenteditable: 'false',
      }),
      ['span', {}, 'Salto de página'],
    ];
  },
  addCommands() {
    return {
      insertPageBreak:
        () =>
        ({ chain }) => {
          return chain().insertContent({ type: this.name }).run();
        },
    };
  },
});

/**
 * Extended Image node allowing base64 data URIs and width preservation.
 */
const DulosImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (el) => el.getAttribute('width') || el.style?.width || null,
        renderHTML: (attrs) => (attrs.width ? { style: `max-width: 100%; width: ${attrs.width}` } : {}),
      },
    };
  },
});

/**
 * Extended TableCell / TableHeader preserving background color & width.
 */
const DulosTableCell = TableCell.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (el) => el.style?.backgroundColor || null,
        renderHTML: (attrs) =>
          attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {},
      },
    };
  },
});

const DulosTableHeader = TableHeader.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      backgroundColor: {
        default: null,
        parseHTML: (el) => el.style?.backgroundColor || null,
        renderHTML: (attrs) =>
          attrs.backgroundColor ? { style: `background-color: ${attrs.backgroundColor}` } : {},
      },
    };
  },
});

window.DulosTipTap = {
  createEditor({ element, content, onUpdate, onSelectionUpdate }) {
    return new Editor({
      element,
      content,
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3, 4] },
          history: { depth: 100 },
        }),
        Underline,
        TextStyle,
        FontFamily.configure({ types: ['textStyle'] }),
        FontSize,
        Color.configure({ types: ['textStyle'] }),
        Highlight.configure({ multicolor: true }),
        TextAlign.configure({
          types: ['heading', 'paragraph'],
          alignments: ['left', 'center', 'right', 'justify'],
        }),
        ParagraphFormat,
        PageBreak,
        Table.configure({
          resizable: false,
          HTMLAttributes: { class: 'dulos-table' },
        }),
        TableRow,
        DulosTableHeader,
        DulosTableCell,
        DulosImage.configure({
          inline: false,
          allowBase64: true,
        }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          HTMLAttributes: { rel: 'noopener noreferrer' },
        }),
      ],
      onUpdate,
      onSelectionUpdate,
    });
  },
};
