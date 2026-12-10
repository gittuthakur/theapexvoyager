/**
 * Minimal dependency-free PDF 1.4 writer (A4, standard Helvetica / Helvetica-Bold, WinAnsi-safe ASCII text).
 * The repository has no PDF library; this keeps the quotation PDF self-contained with no new dependency.
 * Text is sanitised to printable ASCII (the standard fonts have no rupee glyph, so callers use "Rs.").
 */

const W_REGULAR = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const W_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

export function toPdfText(input: string): string {
  return input
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/₹/g, 'Rs.').replace(/→/g, '->').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[•·]/g, '-').replace(/…/g, '...')
    .replace(/[\r\n\t]+/g, ' ').replace(/[^\x20-\x7E]/g, '');
}
const escapePdf = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

export function textWidth(text: string, size: number, bold = false): number {
  const table = bold ? W_BOLD : W_REGULAR;
  let total = 0;
  for (const ch of text) { const code = ch.charCodeAt(0); total += table[code - 32] ?? 556; }
  return (total * size) / 1000;
}

export function wrapText(text: string, maxWidth: number, size: number, bold = false): string[] {
  const out: string[] = [];
  for (const paragraph of toPdfText(text).split(/\n/)) {
    let line = '';
    for (const rawWord of paragraph.split(' ').filter(Boolean)) {
      let word = rawWord;
      while (textWidth(word, size, bold) > maxWidth) { // hard-break a single over-long token
        let cut = word.length - 1;
        while (cut > 1 && textWidth(word.slice(0, cut), size, bold) > maxWidth) cut--;
        if (line) { out.push(line); line = ''; }
        out.push(word.slice(0, cut)); word = word.slice(cut);
      }
      const candidate = line ? `${line} ${word}` : word;
      if (textWidth(candidate, size, bold) <= maxWidth) line = candidate; else { if (line) out.push(line); line = word; }
    }
    out.push(line);
  }
  return out.length ? out : [''];
}

export type Rgb = [number, number, number];
const rgb = (c: Rgb) => c.map(v => v.toFixed(3)).join(' ');
export const PAGE = { width: 595.28, height: 841.89, margin: 48, headerHeight: 62, footerHeight: 46 };

export class PdfBuilder {
  private pages: string[][] = [];
  y = 0;
  private decorators: Array<(ops: string[], pageNumber: number, total: number) => void> = [];

  get contentWidth() { return PAGE.width - PAGE.margin * 2; }
  get bottom() { return PAGE.footerHeight + 12; }

  constructor(private readonly title: string, decorate: (b: PdfBuilder, ops: string[], pageNumber: number, total: number) => void) {
    this.decorators.push((ops, n, t) => decorate(this, ops, n, t));
    this.newPage();
  }

  newPage() { this.pages.push([]); this.y = PAGE.height - PAGE.headerHeight - 22; }
  private get ops() { return this.pages[this.pages.length - 1]; }
  /** Starts a new page when fewer than `height` points remain above the footer. */
  ensureSpace(height: number) { if (this.y - height < this.bottom) this.newPage(); }

  rawText(ops: string[], text: string, x: number, y: number, size: number, bold: boolean, color: Rgb) {
    ops.push(`BT /${bold ? 'F2' : 'F1'} ${size} Tf ${rgb(color)} rg ${x.toFixed(2)} ${y.toFixed(2)} Td (${escapePdf(toPdfText(text))}) Tj ET`);
  }
  rawRect(ops: string[], x: number, y: number, w: number, h: number, fill: Rgb) { ops.push(`${rgb(fill)} rg ${x.toFixed(2)} ${y.toFixed(2)} ${w.toFixed(2)} ${h.toFixed(2)} re f`); }
  rawLine(ops: string[], x1: number, y1: number, x2: number, y2: number, color: Rgb, width = 0.6) { ops.push(`${width} w ${rgb(color)} RG ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`); }

  /** Wrapped paragraph at the cursor; flows across pages line by line. */
  paragraph(text: string, o: { size?: number; bold?: boolean; color?: Rgb; indent?: number; gap?: number; lineHeight?: number } = {}) {
    const size = o.size ?? 10; const lh = o.lineHeight ?? size * 1.4; const indent = o.indent ?? 0;
    for (const line of wrapText(text, this.contentWidth - indent, size, o.bold)) {
      this.ensureSpace(lh); this.y -= lh;
      this.rawText(this.ops, line, PAGE.margin + indent, this.y, size, o.bold ?? false, o.color ?? [0.12, 0.16, 0.22]);
    }
    this.y -= o.gap ?? 0;
  }
  bullet(text: string, o: { size?: number; color?: Rgb } = {}) {
    const size = o.size ?? 10; const lines = wrapText(text, this.contentWidth - 14, size); const lh = size * 1.4;
    lines.forEach((line, i) => { this.ensureSpace(lh); this.y -= lh; if (i === 0) this.rawText(this.ops, '-', PAGE.margin + 2, this.y, size, true, [0.15, 0.39, 0.92]); this.rawText(this.ops, line, PAGE.margin + 14, this.y, size, false, o.color ?? [0.12, 0.16, 0.22]); });
  }
  heading(text: string) {
    this.ensureSpace(46); this.y -= 14; // keep a heading with at least some following content
    this.y -= 14; this.rawText(this.ops, text.toUpperCase(), PAGE.margin, this.y, 11, true, [0.11, 0.31, 0.85]);
    this.y -= 5; this.rawLine(this.ops, PAGE.margin, this.y, PAGE.width - PAGE.margin, this.y, [0.74, 0.82, 0.98], 0.8); this.y -= 3;
  }
  /** Two-column label/value row. */
  row(label: string, value: string, labelWidth = 120) {
    const lines = wrapText(value || '-', this.contentWidth - labelWidth, 10); const lh = 14;
    lines.forEach((line, i) => { this.ensureSpace(lh); this.y -= lh; if (i === 0) this.rawText(this.ops, label, PAGE.margin, this.y, 9.5, true, [0.35, 0.4, 0.5]); this.rawText(this.ops, line, PAGE.margin + labelWidth, this.y, 10, false, [0.12, 0.16, 0.22]); });
  }
  /** Right-aligned amount row, optionally emphasised. */
  amountRow(label: string, amount: string, strong = false) {
    const size = strong ? 12 : 10; const lh = size * 1.7;
    this.ensureSpace(lh); this.y -= lh;
    this.rawText(this.ops, label, PAGE.margin + 8, this.y, size, strong, [0.12, 0.16, 0.22]);
    this.rawText(this.ops, amount, PAGE.width - PAGE.margin - 8 - textWidth(toPdfText(amount), size, strong), this.y, size, strong, strong ? [0.11, 0.31, 0.85] : [0.12, 0.16, 0.22]);
  }
  tintedBand(height: number) { this.ensureSpace(height); this.rawRect(this.ops, PAGE.margin, this.y - height, this.contentWidth, height, [0.93, 0.96, 1]); }
  space(points: number) { this.y -= points; }

  build(): Buffer {
    const total = this.pages.length;
    this.pages.forEach((ops, i) => this.decorators.forEach(d => d(ops, i + 1, total)));
    const objects: string[] = [];
    const pageIds = this.pages.map((_, i) => 5 + i * 2);
    objects[1] = '<< /Type /Catalog /Pages 2 0 R >>';
    objects[2] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${total} >>`;
    objects[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>';
    objects[4] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>';
    this.pages.forEach((ops, i) => {
      const stream = ops.join('\n');
      objects[5 + i * 2] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>`;
      objects[6 + i * 2] = `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`;
    });
    const infoId = objects.length;
    objects[infoId] = `<< /Title (${escapePdf(toPdfText(this.title))}) /Producer (The Apex Voyager India) >>`;
    let out = '%PDF-1.4\n';
    const offsets: number[] = [];
    for (let id = 1; id < objects.length; id++) { offsets[id] = out.length; out += `${id} 0 obj\n${objects[id]}\nendobj\n`; }
    const xref = out.length;
    out += `xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
    out += `trailer\n<< /Size ${objects.length} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(out, 'latin1');
  }
}
