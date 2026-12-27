import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';

type Content = Awaited<ReturnType<PDFPageProxy['getTextContent']>>;
type NarrationViewport = Pick<
  ReturnType<PDFPageProxy['getViewport']>,
  'width' | 'height' | 'userUnit' | 'convertToViewportPoint'
>;
type Piece = {
  index: number;
  text: string;
  x: number;
  right: number;
  y: number;
  height: number;
};
type Line = Piece & { pieces: Piece[] };
type Sheet = { lines: Line[]; width: number; height: number };
type Run = { index: number; start: number; end: number };

// Use PDF.js text-div indices even when whitespace or marginalia are omitted.
export function pdfLines(content: Content, viewport: NarrationViewport): Sheet {
  const pieces: Piece[] = [];
  let index = 0;
  for (const item of content.items) {
    if (!('str' in item)) continue;
    const i = index++;
    if (!item.str.trim()) continue;
    // Match the displayed page, including its rotation and crop box.
    const [x, y] = viewport.convertToViewportPoint(
      item.transform[4],
      item.transform[5]
    );
    pieces.push({
      index: i,
      text: item.str,
      x,
      right: x + item.width * viewport.userUnit,
      y,
      height: Math.max(1, item.height * viewport.userUnit),
    });
  }
  pieces.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Line[] = [];
  for (let i = 0; i < pieces.length;) {
    const first = pieces[i];
    const row = [first];
    i++;
    while (i < pieces.length && pieces[i].y - first.y < first.height * 0.32)
      row.push(pieces[i++]);
    row.sort((a, b) => a.x - b.x);
    let line: Line | undefined;
    for (const piece of row) {
      if (
        !line ||
        piece.x - line.right > Math.min(piece.height, line.height) * 1.25
      ) {
        line = { ...piece, pieces: [piece] };
        lines.push(line);
      } else {
        line.pieces.push(piece);
        line.text += ' ' + piece.text;
        line.right = Math.max(line.right, piece.right);
      }
    }
  }
  return { lines, width: viewport.width, height: viewport.height };
}

function margin(line: Line, sheet: Sheet) {
  if (line.y < sheet.height * 0.105) return 'top';
  if (line.y > sheet.height * 0.9) return 'bottom';
  return null;
}

function signature(line: Line) {
  return line.text
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/(?:strona|str\.)\s*\d+(?:\s*z\s*\d+)?$/iu, '#');
}

function bodyLines(sheet: Sheet, neighbors: Sheet[]) {
  return sheet.lines.filter((line) => {
    const edge = margin(line, sheet);
    if (!edge) return true;
    if (
      // allow-em-dash
      /^(?:[-–—•]\s*)?(?:(?:str(?:ona)?\.?|s\.)\s*)?\d{1,4}(?:\s*(?:\/|z)\s*\d+)?(?:\s*[-–—•])?$/iu.test(
        line.text.trim()
      )
    )
      return false;
    if (line.text.length > 120 || sheet.lines.length === 1) return true;
    return !neighbors.some((other) =>
      other.lines.some(
        (candidate) =>
          margin(candidate, other) === edge &&
          Math.abs(candidate.y / other.height - line.y / sheet.height) <
            0.012 &&
          signature(candidate) === signature(line) &&
          /\p{L}/u.test(line.text)
      )
    );
  });
}

// A column needs a repeated left edge and text on both sides of a gutter.
// Full-width lines (e.g. section titles) break the page into reading bands.
function readingOrder(lines: Line[], width: number) {
  const anchors = new Map<number, number>();
  for (const line of lines) {
    if (line.x < width * 0.23 || line.x > width * 0.8) continue;
    const x = Math.round(line.x / 4) * 4;
    anchors.set(x, (anchors.get(x) ?? 0) + 1);
  }
  const cuts: number[] = [];
  for (const [x, count] of [...anchors]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)) {
    if (count < 2 || cuts.some((c) => Math.abs(c - x) < width * 0.19)) continue;
    const right = lines.filter((l) => Math.abs(l.x - x) <= 3);
    const left = lines.filter(
      (l) =>
        l.right <= x - l.height * 0.65 &&
        l.x < x - width * 0.15 &&
        l.y >= right[0].y - l.height &&
        l.y <= right.at(-1)!.y + l.height
    );
    if (left.length >= 2) cuts.push(x - 4);
  }
  if (!cuts.length) return lines;
  cuts.sort((a, b) => a - b);
  const result: Line[] = [];
  const columns = Array.from({ length: cuts.length + 1 }, () => [] as Line[]);
  const flush = () => {
    for (const column of columns) {
      for (const line of column) result.push(line);
      column.length = 0;
    }
  };
  for (const line of lines) {
    if (cuts.some((c) => line.x < c && line.right > c)) {
      flush();
      result.push(line);
    } else {
      columns[cuts.filter((c) => line.x >= c).length].push(line);
    }
  }
  flush();
  return result;
}

export function narrateSheet(sheet: Sheet, neighbors: Sheet[]) {
  const lines = readingOrder(bodyLines(sheet, neighbors), sheet.width);
  const runs: Run[] = [];
  let text = '';
  let previous: Line | undefined;
  for (const line of lines) {
    if (previous) {
      const heading =
        previous.height > line.height * 1.14 ||
        (previous.text.length < 70 &&
          !/[.!?…]$/u.test(previous.text.trim()) &&
          line.y - previous.y > previous.height * 1.8);
      const paragraph =
        line.y - previous.y > previous.height * 1.85 ||
        line.height > previous.height * 1.14 ||
        (line.x - previous.x > line.height &&
          /[.!?…]$/u.test(previous.text.trim()));
      text += heading ? '\n\n\n' : paragraph ? '\n\n' : '\n';
    }
    let prior: Piece | undefined;
    for (const part of line.pieces) {
      if (
        prior &&
        part.x - prior.right > part.height * 0.1 &&
        !/\s$/u.test(text) &&
        !/^\s/u.test(part.text)
      )
        text += ' ';
      const start = text.length;
      text += part.text;
      runs.push({ index: part.index, start, end: text.length });
      prior = part;
    }
    previous = line;
  }
  return { text, runs };
}

const cache = new WeakMap<PDFDocumentProxy, Map<number, Promise<Sheet>>>();
function sheetFor(doc: PDFDocumentProxy, n: number) {
  let pages = cache.get(doc);
  if (!pages) {
    pages = new Map();
    cache.set(doc, pages);
  }
  const existing = pages.get(n);
  if (existing) return existing;
  const pending = doc
    .getPage(n)
    .then(async (page) =>
      pdfLines(await page.getTextContent(), page.getViewport({ scale: 1 }))
    );
  pages.set(n, pending);
  if (pages.size > 8) pages.delete(pages.keys().next().value!);
  void pending.catch(() => {
    if (pages.get(n) === pending) pages.delete(n);
  });
  return pending;
}

export async function readPdfNarration(doc: PDFDocumentProxy, n: number) {
  const sheet = await sheetFor(doc, n);
  const nearby = [n - 1, n + 1, n - 2, n + 2].filter(
    (p) => p >= 1 && p <= doc.numPages
  );
  const neighbors = await Promise.all(
    nearby.map((p) => sheetFor(doc, p).catch(() => null))
  );
  return narrateSheet(
    sheet,
    neighbors.filter((s) => s !== null)
  );
}
