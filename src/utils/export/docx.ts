/**
 * Word（.docx）导出：复用 ExportDocument AST，直接生成 OOXML 并用 fflate 打包。
 *
 * 不引入第三方 docx 库：项目已有 fflate（提升为直接依赖），手写最小但完整的
 * OOXML（段落 / 标题 / 列表 / 表格 / 代码 / 图片 / 链接）覆盖导出需求即可。
 */
import { zipSync, strToU8 } from 'fflate';
import type {
  ExportBlock,
  ExportDocument,
  ExportInline,
  ExportListItem,
  ExportMark,
  ExportTableCell,
} from './model';

export interface DocxImageData {
  base64: string;
  mime: string;
}

export interface DocxRenderOptions {
  fileName?: string | null;
  /** 原始图片 src → 字节；未提供时图片降级为 [图片: alt] */
  images?: Record<string, DocxImageData>;
}

const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_PIC = 'http://schemas.openxmlformats.org/drawingml/2006/picture';
const REL_BASE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitize(value: string): string {
  // OOXML 1.0 不允许 XML 1.0 非法控制字符，必须显式剔除（制表/换行/回车除外）。
  // eslint-disable-next-line no-control-regex
  return value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
}

function base64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

class DocxBuilder {
  private body = '';
  private rels: { id: string; target: string; type: string }[] = [];
  private images: { ext: string; bytes: Uint8Array }[] = [];
  private imageCount = 0;
  private linkCount = 0;
  private bookmarkCount = 0;

  constructor(private imageResolver: Record<string, DocxImageData>) {}

  buildFiles(document: ExportDocument): Record<string, Uint8Array> {
    this.body = '';
    for (const block of document.blocks) this.renderBlock(block);

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${NS_W}" xmlns:r="${NS_R}" xmlns:wp="${NS_WP}" xmlns:a="${NS_A}" xmlns:pic="${NS_PIC}"><w:body>${this.body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;

    const files: Record<string, Uint8Array> = {
      '[Content_Types].xml': strToU8(this.contentTypes()),
      '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="${REL_BASE}/officeDocument" Target="word/document.xml"/>
</Relationships>`),
      'word/document.xml': strToU8(documentXml),
      'word/styles.xml': strToU8(this.styles()),
      'word/numbering.xml': strToU8(this.numbering()),
      'word/_rels/document.xml.rels': strToU8(this.relsXml()),
      'docProps/core.xml': strToU8(this.coreProps(document)),
      'docProps/app.xml': strToU8(this.appProps()),
    };
    this.images.forEach((image, index) => {
      files[`word/media/image${index + 1}.${image.ext}`] = image.bytes;
    });
    return files;
  }

  private contentTypes(): string {
    const imageTypes = Array.from(new Set(this.images.map((img) => img.ext)))
      .map((ext) => {
        const mime = ext === 'jpg' ? 'jpeg' : ext;
        return `<Default Extension="${ext}" ContentType="image/${mime}"/>`;
      })
      .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  ${imageTypes}
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
  <Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/>
</Types>`;
  }

  private relsXml(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rIdStyles" Type="${REL_BASE}/styles" Target="styles.xml"/>
  <Relationship Id="rIdNumbering" Type="${REL_BASE}/numbering" Target="numbering.xml"/>
  ${this.rels
    .map(
      (rel) =>
        `<Relationship Id="${rel.id}" Type="${rel.type}" Target="${esc(rel.target)}" TargetMode="${
          rel.type.endsWith('/hyperlink') ? 'External' : 'Internal'
        }"/>`,
    )
    .join('')}
</Relationships>`;
  }

  private styles(): string {
    const headingStyles = [1, 2, 3, 4, 5, 6]
      .map(
        (level) =>
          `<w:style w:type="paragraph" w:styleId="Heading${level}"><w:name w:val="heading ${level}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${Math.max(20, 32 - level * 2)}"/></w:rPr></w:style>`,
      )
      .join('');
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${NS_W}">
  <w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="SimSun" w:hAnsi="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/></w:style>
  ${headingStyles}
  <w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:pPr><w:ind w:left="480"/></w:pPr><w:rPr><w:i/><w:color w:val="475569"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:pPr><w:shd w:val="clear" w:fill="F1F5F9"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/><w:sz w:val="19"/></w:rPr></w:style>
  <w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:color="CBD5E1"/></w:tblBorders></w:tblPr></w:style>
</w:styles>`;
  }

  private numbering(): string {
    const lvl = (fmt: string, text: string) =>
      `<w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="${fmt}"/><w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="420" w:hanging="360"/></w:pPr></w:lvl>`;
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:numbering xmlns:w="${NS_W}">
  <w:abstractNum w:abstractNumId="0">${lvl('bullet', '•')}</w:abstractNum>
  <w:abstractNum w:abstractNumId="1">${lvl('decimal', '%1.')}</w:abstractNum>
  <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
  <w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>
</w:numbering>`;
  }

  private coreProps(document: ExportDocument): string {
    const title = document.metadata.title || '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:title>${esc(sanitize(title))}</dc:title>
</cp:coreProperties>`;
  }

  private appProps(): string {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>MD Writer</Application></Properties>`;
  }

  private paragraph(text: string, style?: string): string {
    const pPr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
    return `<w:p>${pPr}<w:r><w:t xml:space="preserve">${esc(sanitize(text))}</w:t></w:r></w:p>`;
  }

  private renderBlock(block: ExportBlock): void {
    switch (block.kind) {
      case 'paragraph':
        this.body += `<w:p>${this.inlines(block.inlines)}</w:p>`;
        break;
      case 'heading': {
        const id = this.bookmarkCount++;
        this.body += `<w:p><w:pPr><w:pStyle w:val="Heading${Math.min(6, Math.max(1, block.level))}"/><w:bookmarkStart w:id="${id}" w:name="${esc(block.id)}"/><w:bookmarkEnd w:id="${id}"/></w:pPr>${this.inlines(block.inlines)}</w:p>`;
        break;
      }
      case 'blockquote':
        for (const child of block.blocks) {
          this.body += `<w:p><w:pPr><w:pStyle w:val="Quote"/></w:pPr>${this.inlinesFromBlock(child)}</w:p>`;
        }
        break;
      case 'bulletList':
        for (const item of block.items) this.renderListItem(item, 1);
        break;
      case 'orderedList':
        for (const item of block.items) this.renderListItem(item, 2);
        break;
      case 'taskList':
        for (const item of block.items) this.renderListItem(item, undefined, item.checked);
        break;
      case 'codeBlock':
        for (const line of block.code.split(/\r?\n/)) {
          this.body += `<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr><w:r><w:t xml:space="preserve">${esc(sanitize(line) || ' ')}</w:t></w:r></w:p>`;
        }
        break;
      case 'table':
        this.renderTable(block.rows);
        break;
      case 'mathBlock':
        this.body += this.paragraph(block.latex, 'Code');
        break;
      case 'mermaidBlock':
        this.body += this.paragraph(block.source, 'Code');
        break;
      case 'callout':
        this.body += this.paragraph(block.title || block.calloutType, 'Heading3');
        for (const child of block.blocks) this.renderBlock(child);
        break;
      case 'footnoteBlock':
        this.body += this.paragraph(`[^${block.label}]:`);
        for (const child of block.blocks) this.renderBlock(child);
        break;
      case 'abbreviationBlock':
        this.body += this.paragraph(`*[${block.label}]:`);
        for (const child of block.blocks) this.renderBlock(child);
        break;
      case 'tocBlock':
        this.body += this.paragraph('目录', 'Heading2');
        for (const item of block.items) {
          this.body += `<w:p><w:pPr><w:ind w:left="${(item.level - 1) * 360}"/></w:pPr><w:r><w:t xml:space="preserve">${esc(sanitize(item.text))}</w:t></w:r></w:p>`;
        }
        break;
      case 'horizontalRule':
        this.body += '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:color="CBD5E1"/></w:pBdr></w:pPr></w:p>';
        break;
    }
  }

  private renderListItem(item: ExportListItem, numId?: number, checked?: boolean): void {
    const numPr = numId ? `<w:numPr><w:ilvl w:val="0"/><w:numId w:val="${numId}"/></w:numPr>` : '';
    const checkbox = checked === undefined ? '' : `<w:r><w:t xml:space="preserve">${checked ? '☑ ' : '☐ '}</w:t></w:r>`;
    const first = item.blocks[0];
    if (first && (first.kind === 'paragraph' || first.kind === 'heading')) {
      this.body += `<w:p><w:pPr>${numPr}</w:pPr>${checkbox}${this.inlines(first.inlines)}</w:p>`;
      for (const child of item.blocks.slice(1)) this.renderBlock(child);
      return;
    }
    for (const child of item.blocks) this.renderBlock(child);
  }

  private renderTable(rows: { cells: ExportTableCell[] }[]): void {
    const columnCount = Math.max(1, ...rows.map((row) => row.cells.length));
    const grid = Array.from({ length: columnCount }, () => '<w:gridCol w:w="4680"/>').join('');
    const renderedRows = rows
      .map((row) => {
        const cells = row.cells
          .map((cell) => {
            const content = cell.blocks.map((block) => `<w:p>${this.inlinesFromBlock(block)}</w:p>`).join('');
            // 合并属性：colspan → gridSpan；rowspan → vMerge restart / covered → vMerge continue
            const span = cell.colspan && cell.colspan > 1 ? cell.colspan : 1;
            const tcPr: string[] = [`<w:tcW w:w="4680" w:type="dxa"/>`];
            if (span > 1) tcPr.push(`<w:gridSpan w:val="${span}"/>`);
            if (cell.rowspan && cell.rowspan > 1 && !cell.covered) {
              tcPr.push('<w:vMerge w:val="restart"/>');
            } else if (cell.covered) {
              tcPr.push('<w:vMerge/>');
            }
            return `<w:tc><w:tcPr>${tcPr.join('')}</w:tcPr>${content || '<w:p/>'}</w:tc>`;
          })
          .join('');
        return `<w:tr>${cells}</w:tr>`;
      })
      .join('');
    this.body += `<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="0" w:type="auto"/></w:tblPr><w:tblGrid>${grid}</w:tblGrid>${renderedRows}</w:tbl><w:p/>`;
  }

  private inlinesFromBlock(block: ExportBlock): string {
    if (block.kind === 'paragraph' || block.kind === 'heading') return this.inlines(block.inlines);
    return `<w:r><w:t xml:space="preserve">${esc(sanitize(this.plainBlockText(block)))}</w:t></w:r>`;
  }

  private plainBlockText(block: ExportBlock): string {
    switch (block.kind) {
      case 'paragraph':
      case 'heading':
        return block.inlines.map((inline) => this.plainInline(inline)).join('');
      case 'codeBlock':
        return block.code;
      case 'mathBlock':
        return block.latex;
      case 'mermaidBlock':
        return block.source;
      case 'tocBlock':
        return block.items.map((item) => item.text).join(' · ');
      default:
        return '';
    }
  }

  private plainInline(inline: ExportInline): string {
    switch (inline.kind) {
      case 'text':
        return inline.text;
      case 'image':
        return inline.alt;
      case 'mathInline':
        return inline.latex;
      case 'wikilink':
        return inline.alias || inline.target;
      case 'footnoteRef':
        return `[${inline.label}]`;
      case 'emoji':
        return inline.glyph;
      case 'hardBreak':
        return ' ';
    }
  }

  private inlines(inlines: ExportInline[]): string {
    let result = '';
    for (const inline of inlines) {
      if (inline.kind === 'image') {
        result += this.imageRun(inline.src, inline.alt);
        continue;
      }
      if (inline.kind === 'hardBreak') {
        result += '<w:r><w:br/></w:r>';
        continue;
      }
      const text = this.plainInline(inline);
      if (!text) continue;
      const run = `<w:r>${this.runProps(inline.marks)}<w:t xml:space="preserve">${esc(sanitize(text))}</w:t></w:r>`;
      const link = inline.marks.find((mark) => mark.kind === 'link');
      if (inline.kind === 'wikilink' && inline.headingId) {
        result += `<w:hyperlink w:anchor="${esc(inline.headingId)}">${run}</w:hyperlink>`;
      } else if (link && link.kind === 'link') {
        const rid = this.addHyperlink(link.href);
        result += `<w:hyperlink r:id="${rid}">${run}</w:hyperlink>`;
      } else {
        result += run;
      }
    }
    return result || '<w:r><w:t xml:space="preserve"> </w:t></w:r>';
  }

  private runProps(marks: ExportMark[]): string {
    const props: string[] = [];
    for (const mark of marks) {
      switch (mark.kind) {
        case 'bold': props.push('<w:b/>'); break;
        case 'italic': props.push('<w:i/>'); break;
        case 'strike': props.push('<w:strike/>'); break;
        case 'code': props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>'); break;
        case 'highlight': props.push('<w:highlight w:val="yellow"/>'); break;
        case 'superscript': props.push('<w:vertAlign w:val="superscript"/>'); break;
        case 'subscript': props.push('<w:vertAlign w:val="subscript"/>'); break;
        default: break;
      }
    }
    return props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  }

  private addHyperlink(href: string): string {
    const existing = this.rels.find((rel) => rel.type === `${REL_BASE}/hyperlink` && rel.target === href);
    if (existing) return existing.id;
    const id = `rIdLink${++this.linkCount}`;
    this.rels.push({ id, target: href, type: `${REL_BASE}/hyperlink` });
    return id;
  }

  private imageRun(src: string, alt: string): string {
    const data = this.imageResolver[src];
    if (!data) return `<w:r><w:t xml:space="preserve">[图片: ${esc(sanitize(alt || src))}]</w:t></w:r>`;

    const extMap: Record<string, string> = {
      'image/jpeg': 'jpeg', 'image/jpg': 'jpeg', 'image/png': 'png',
      'image/gif': 'gif', 'image/webp': 'webp', 'image/bmp': 'bmp',
    };
    const ext = extMap[data.mime.toLowerCase()] ?? 'png';
    const rid = `rIdImg${++this.imageCount}`;
    this.rels.push({ id: rid, target: `media/image${this.imageCount}.${ext}`, type: `${REL_BASE}/image` });
    this.images.push({ ext, bytes: base64ToBytes(data.base64) });
    const docPrId = this.imageCount;
    return `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">
<wp:extent cx="4572000" cy="3429000"/><wp:effectExtent l="0" t="0" r="0" b="0"/>
<wp:docPr id="${docPrId}" name="Picture ${docPrId}" descr="${esc(sanitize(alt))}"/>
<wp:cNvGraphicFramePr><a:graphicFrameLocks noChangeAspect="1"/></wp:cNvGraphicFramePr>
<a:graphic><a:graphicData uri="${NS_PIC}"><pic:pic><pic:nvPicPr><pic:cNvPr id="${docPrId}" name="Picture ${docPrId}"/><pic:cNvPicPr/></pic:nvPicPr>
<pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>
<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="4572000" cy="3429000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr>
</pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;
  }
}

/** 从 ExportDocument 生成 docx 二进制。 */
export function renderDocx(document: ExportDocument, options: DocxRenderOptions = {}): Uint8Array {
  return zipSync(new DocxBuilder(options.images ?? {}).buildFiles(document), { level: 6 });
}
