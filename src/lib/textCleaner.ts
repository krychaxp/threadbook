import {
  BookImportError,
  type ChapterContent,
  type PdfExtractedPage,
  type PdfTextItem,
  type RawPostDraft,
} from '../types/book';

export interface VisualLine {
  text: string;
  y: number;
  xStart: number;
  xEnd: number;
  height: number;
  isBold?: boolean;
  paragraphBreakBefore: boolean;
}

const STANDALONE_PAGE_NUM_RE =
  // allow-em-dash
  /^(?:[-–—•[\]()\s]*\d{1,5}[-–—•[\]()\s]*|(?:str\.?|strona|page|p\.|s\.)\s*\d{1,5}(?:\s*(?:z|of|\/)\s*\d{1,5})?|[-–—\s]*[ivxlcdm]{1,6}[-–—\s]*)$/i;

const CHAPTER_HEADING_RE =
  /^(?:(?:rozdział|rozdz\.?|część|księga|tom|chapter|part|book|section)\s+(?:\d+|[ivxlcdm]+|pierwszy|drugi|trzeci|czwarty|piąty|szósty|siódmy|ósmy|dziewiąty|dziesiąty|jedenasty|dwunasty)\b[^\n]{0,80}|(?:prolog|epilog|wstęp|przedmowa|zakończenie|posłowie|prologue|epilogue|introduction|preface|conclusion))$/i;

const SENTENCE_END_RE = /[.!?…]["”»’')\]]*$/;
const HYPHEN_END_RE = /(\p{L})[-\u00AD\u2010]$/u;
const SOFT_HYPHEN_END_RE = /(\p{L})\u00AD$/u;
const LOWERCASE_START_RE = /^\p{Ll}/u;
// allow-em-dash
const PARAGRAPH_START_RE = /^(?:[\p{Lu}„"«(]|[—–-]\s+\S|\d+[.)]\s+\S)/u;

function groupItemsByRow(items: PdfTextItem[]): PdfTextItem[][] {
  const valid = items.filter(
    (it) => it.str.length > 0 && (it.height === undefined || it.height >= 3.5)
  );
  if (valid.length === 0) return [];

  // Sort primarily by Y descending (top to bottom), then X ascending (left to right)
  valid.sort((a, b) => {
    const tol = Math.max(2.5, Math.min(a.height || 10, b.height || 10) * 0.45);
    if (Math.abs(a.y - b.y) > tol) {
      return b.y - a.y;
    }
    return a.x - b.x;
  });

  const groups: PdfTextItem[][] = [];
  for (const item of valid) {
    const lastGroup = groups[groups.length - 1];
    if (!lastGroup) {
      groups.push([item]);
      continue;
    }
    const refY = lastGroup[0].y;
    const refH = Math.max(item.height || 10, lastGroup[0].height || 10);
    const tol = Math.max(2.5, refH * 0.45);
    if (Math.abs(item.y - refY) <= tol) {
      lastGroup.push(item);
    } else {
      groups.push([item]);
    }
  }

  return groups;
}

function buildLinesForRegion(items: PdfTextItem[]): VisualLine[] {
  const groups = groupItemsByRow(items);
  if (groups.length === 0) return [];

  const rawLines: Array<{
    text: string;
    y: number;
    xStart: number;
    xEnd: number;
    height: number;
    isBold: boolean;
  }> = [];

  for (const group of groups) {
    group.sort((a, b) => a.x - b.x);
    let lineText = '';
    let prevEnd = group[0].x;
    let maxH = 0;
    let boldChars = 0;
    let totalChars = 0;

    for (let i = 0; i < group.length; i++) {
      const it = group[i];
      const h = it.height || 11;
      if (h > maxH) maxH = h;

      const charLen = it.str.trim().length;
      totalChars += charLen;
      if (it.isBold) boldChars += charLen;

      if (i > 0) {
        const gap = it.x - prevEnd;
        const avgCharW = Math.max(3, h * 0.42);
        const needsSpace =
          gap > Math.max(1.8, avgCharW * 0.3) &&
          !lineText.endsWith(' ') &&
          !it.str.startsWith(' ');
        if (needsSpace) {
          lineText += ' ';
        }
      }

      lineText += it.str;
      prevEnd = Math.max(
        prevEnd,
        it.x + (it.width || it.str.length * h * 0.45)
      );
    }

    const normalized = lineText.replace(/\s+/g, ' ').trim();
    if (normalized.length > 0) {
      rawLines.push({
        text: normalized,
        y: group[0].y,
        xStart: group[0].x,
        xEnd: prevEnd,
        height: maxH || 11,
        isBold: totalChars > 0 && boldChars / totalChars >= 0.7,
      });
    }
  }

  if (rawLines.length === 0) return [];

  const deltas: number[] = [];
  for (let i = 1; i < rawLines.length; i++) {
    const dy = rawLines[i - 1].y - rawLines[i].y;
    if (dy > 2 && dy < rawLines[i].height * 3.5) {
      deltas.push(dy);
    }
  }
  deltas.sort((a, b) => a - b);
  const baseLineStep =
    deltas.length > 0
      ? deltas[Math.floor((deltas.length - 1) * 0.35)]
      : rawLines[0].height * 1.25;

  return rawLines.map((line, idx) => {
    let paragraphBreakBefore = false;
    if (idx > 0) {
      const dy = rawLines[idx - 1].y - line.y;
      if (dy > baseLineStep * 1.42) {
        paragraphBreakBefore = true;
      }
    }
    return {
      ...line,
      paragraphBreakBefore,
    };
  });
}

/**
 * Reconstruct visual lines from raw PDF.js text items on a single page,
 * automatically detecting and separating two-column layouts so columns read
 * top-to-bottom left first, then top-to-bottom right.
 */
export function buildVisualLinesFromPdfItems(
  items: PdfTextItem[],
  pageWidth?: number
): VisualLine[] {
  const valid = items.filter(
    (it) =>
      it.str.trim().length > 0 && (it.height === undefined || it.height >= 3.5)
  );
  if (valid.length === 0) return [];

  const maxX = Math.max(...valid.map((it) => it.x + (it.width || 20)));
  const minX = Math.min(...valid.map((it) => it.x));
  const contentSpan = maxX - minX;
  const midX = minX + contentSpan * 0.5;
  const gutterHalf = Math.max(4, contentSpan * 0.02);
  void pageWidth;

  // Verify genuine 2-column layout row-by-row: fragmented single-column lines
  // (e.g. Polish diacritics split into separate PDF.js runs) touch across midX,
  // whereas real 2-column pages leave an open horizontal gutter on paired rows.
  const rows = groupItemsByRow(valid);
  let splitColumnRows = 0;
  let continuousCrossMidRows = 0;

  for (const row of rows) {
    row.sort((a, b) => a.x - b.x);
    let maxLeftEnd = -Infinity;
    let minRightStart = Infinity;
    let crossesMidItem = false;
    let rowH = 10;

    for (const it of row) {
      const h = it.height || 10;
      if (h > rowH) rowH = h;
      const itemEnd = it.x + (it.width || it.str.length * h * 0.45);
      if (it.x < midX - gutterHalf && itemEnd > midX + gutterHalf) {
        crossesMidItem = true;
      } else if (itemEnd <= midX + gutterHalf) {
        if (itemEnd > maxLeftEnd) maxLeftEnd = itemEnd;
      } else if (it.x >= midX - gutterHalf) {
        if (it.x < minRightStart) minRightStart = it.x;
      }
    }

    const minColumnGap = Math.max(10, rowH * 1.1);
    if (crossesMidItem) {
      continuousCrossMidRows++;
    } else if (maxLeftEnd > -Infinity && minRightStart < Infinity) {
      if (minRightStart - maxLeftEnd >= minColumnGap) {
        splitColumnRows++;
      } else {
        continuousCrossMidRows++;
      }
    }
  }

  const leftItems: PdfTextItem[] = [];
  const rightItems: PdfTextItem[] = [];
  const spanningItems: PdfTextItem[] = [];

  for (const it of valid) {
    const itemEnd =
      it.x + (it.width || it.str.length * (it.height || 10) * 0.45);
    if (itemEnd <= midX - gutterHalf) {
      leftItems.push(it);
    } else if (it.x >= midX + gutterHalf) {
      rightItems.push(it);
    } else {
      spanningItems.push(it);
    }
  }

  const isTwoColumn =
    valid.length >= 12 &&
    leftItems.length >= 5 &&
    rightItems.length >= 5 &&
    spanningItems.length / valid.length <= 0.2 &&
    splitColumnRows >= 4 &&
    continuousCrossMidRows <= Math.max(2, Math.floor(rows.length * 0.2));

  if (!isTwoColumn) {
    return buildLinesForRegion(valid);
  }

  const leftTopY = Math.max(...leftItems.map((i) => i.y));
  const rightTopY = Math.max(...rightItems.map((i) => i.y));
  const colTopY = Math.max(leftTopY, rightTopY);

  const leftBotY = Math.min(...leftItems.map((i) => i.y));
  const rightBotY = Math.min(...rightItems.map((i) => i.y));
  const colBotY = Math.min(leftBotY, rightBotY);

  const hasVerticalOverlap =
    Math.min(leftTopY, rightTopY) > Math.max(leftBotY, rightBotY) + 20;

  if (!hasVerticalOverlap) {
    return buildLinesForRegion(valid);
  }

  const topSpan = spanningItems.filter((it) => it.y >= colTopY - 4);
  const bottomSpan = spanningItems.filter((it) => it.y <= colBotY + 4);
  const midSpan = spanningItems.filter(
    (it) => it.y < colTopY - 4 && it.y > colBotY + 4
  );

  // Assign any mid-page spanning items (e.g. slight bleed) to left or right by center X
  for (const it of midSpan) {
    const cx = it.x + (it.width || 0) * 0.5;
    if (cx <= midX) {
      leftItems.push(it);
    } else {
      rightItems.push(it);
    }
  }

  const topLines = buildLinesForRegion(topSpan);
  const leftLines = buildLinesForRegion(leftItems);
  const rightLines = buildLinesForRegion(rightItems);
  const bottomLines = buildLinesForRegion(bottomSpan);

  if (leftLines.length > 0 && topLines.length > 0) {
    leftLines[0].paragraphBreakBefore = true;
  }
  if (rightLines.length > 0) {
    rightLines[0].paragraphBreakBefore = true;
  }
  if (bottomLines.length > 0) {
    bottomLines[0].paragraphBreakBefore = true;
  }

  return [...topLines, ...leftLines, ...rightLines, ...bottomLines];
}

function normalizeEdgeLine(line: string): string {
  return line.trim().replace(/\d+/g, '#').replace(/\s+/g, ' ').toLowerCase();
}

export function isStandalonePageNumber(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed || trimmed.length > 30) return false;
  return STANDALONE_PAGE_NUM_RE.test(trimmed);
}

/**
 * Strip repeating headers, footers, and standalone page numbers across multiple pages.
 */
export function stripHeadersAndFooters(
  pageLines: VisualLine[][]
): VisualLine[][] {
  const pageCount = pageLines.length;
  if (pageCount === 0) return [];

  const topCounts = new Map<string, number>();
  const bottomCounts = new Map<string, number>();

  if (pageCount >= 3) {
    for (const lines of pageLines) {
      if (lines.length === 0) continue;
      const topCandidates = lines.slice(0, Math.min(2, lines.length));
      const seenTop = new Set<string>();
      for (const l of topCandidates) {
        if (l.text.length <= 90) {
          const norm = normalizeEdgeLine(l.text);
          if (norm && !seenTop.has(norm)) {
            seenTop.add(norm);
            topCounts.set(norm, (topCounts.get(norm) ?? 0) + 1);
          }
        }
      }

      const bottomCandidates = lines.slice(Math.max(0, lines.length - 2));
      const seenBottom = new Set<string>();
      for (const l of bottomCandidates) {
        if (l.text.length <= 90) {
          const norm = normalizeEdgeLine(l.text);
          if (norm && !seenBottom.has(norm)) {
            seenBottom.add(norm);
            bottomCounts.set(norm, (bottomCounts.get(norm) ?? 0) + 1);
          }
        }
      }
    }
  }

  const repeatThreshold = Math.max(3, Math.ceil(pageCount * 0.3));

  return pageLines.map((lines) => {
    if (lines.length === 0) return [];

    return lines.filter((line, idx) => {
      const isTopEdge = idx < 2;
      const isBottomEdge = idx >= lines.length - 2;

      if ((isTopEdge || isBottomEdge) && isStandalonePageNumber(line.text)) {
        return false;
      }

      if (pageCount >= 3 && line.text.length <= 90) {
        const norm = normalizeEdgeLine(line.text);
        if (isTopEdge && (topCounts.get(norm) ?? 0) >= repeatThreshold) {
          return false;
        }
        if (isBottomEdge && (bottomCounts.get(norm) ?? 0) >= repeatThreshold) {
          return false;
        }
      }

      return true;
    });
  });
}

/**
 * Rejoin two lines, handling end-of-line hyphenation cleanly.
 */
export function joinLinesWithHyphenation(prev: string, next: string): string {
  const trimmedPrev = prev.trimEnd();
  const trimmedNext = next.trimStart();

  if (!trimmedPrev) return trimmedNext;
  if (!trimmedNext) return trimmedPrev;

  if (SOFT_HYPHEN_END_RE.test(trimmedPrev)) {
    return trimmedPrev.slice(0, -1) + trimmedNext;
  }

  if (HYPHEN_END_RE.test(trimmedPrev) && LOWERCASE_START_RE.test(trimmedNext)) {
    return trimmedPrev.slice(0, -1) + trimmedNext;
  }

  // allow-em-dash
  if (/\s[-–—]$/.test(trimmedPrev)) {
    return `${trimmedPrev} ${trimmedNext}`;
  }

  return `${trimmedPrev} ${trimmedNext}`;
}

export function looksLikeChapterHeading(
  line: string,
  meta?: { height?: number; bodyHeight?: number; isBold?: boolean }
): boolean {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 90) return false;
  if (CHAPTER_HEADING_RE.test(trimmed)) return true;

  // Typography-based heading heuristic when font metadata is available
  if (meta?.bodyHeight && meta.height) {
    const noticeablyLarger = meta.height >= meta.bodyHeight * 1.26;
    const isShortTitle =
      trimmed.length <= 75 && !/[.!?]$/.test(trimmed) && /\p{L}/u.test(trimmed);
    if (noticeablyLarger && isShortTitle) {
      return true;
    }
    const boldNumberedSection =
      meta.isBold &&
      /^(?:\d{1,2}\.?\s+[\p{Lu}]|[IVXLCDM]+\.\s+)/u.test(trimmed) &&
      trimmed.length <= 70;
    if (boldNumberedSection) {
      return true;
    }
  }

  return false;
}

function estimateBodyFontHeight(lines: VisualLine[]): number {
  const counts = new Map<number, number>();
  for (const line of lines) {
    if (line.text.length < 20) continue;
    const rounded = Math.round(line.height * 2) / 2;
    counts.set(rounded, (counts.get(rounded) ?? 0) + line.text.length);
  }
  let bestHeight = 12;
  let bestWeight = -1;
  for (const [h, weight] of counts.entries()) {
    if (weight > bestWeight) {
      bestWeight = weight;
      bestHeight = h;
    }
  }
  return bestHeight;
}

/**
 * Merge cleaned visual lines across pages into paragraphs, preserving typography headings.
 */
export function mergeLinesIntoParagraphs(lines: VisualLine[]): string[] {
  return mergeLinesWithHeadingMarks(lines).map((item) => item.text);
}

interface MarkedParagraph {
  text: string;
  isHeading: boolean;
}

function mergeLinesWithHeadingMarks(lines: VisualLine[]): MarkedParagraph[] {
  if (lines.length === 0) return [];

  const bodyHeight = estimateBodyFontHeight(lines);
  const lengths = lines
    .map((l) => l.text.length)
    .filter((len) => len > 20)
    .sort((a, b) => a - b);
  const typicalLen =
    lengths.length > 0 ? lengths[Math.floor(lengths.length * 0.75)] : 65;

  const paragraphs: MarkedParagraph[] = [];
  let buffer = '';
  let bufferIsHeading = false;
  let prevLineLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const text = line.text.trim();
    if (!text) continue;

    const lineIsHeading = looksLikeChapterHeading(text, {
      height: line.height,
      bodyHeight,
      isBold: line.isBold,
    });

    if (!buffer) {
      buffer = text;
      bufferIsHeading = lineIsHeading;
      prevLineLen = text.length;
      continue;
    }

    const isShortPrevLine = prevLineLen < typicalLen * 0.76;
    const prevEndedSentence = SENTENCE_END_RE.test(buffer);
    const nextStartsParagraph = PARAGRAPH_START_RE.test(text);
    const prevHyphenated =
      HYPHEN_END_RE.test(buffer) && LOWERCASE_START_RE.test(text);

    // Keep multi-line larger-font headings together if consecutive lines share heading scale
    const continueMultilineHeading =
      bufferIsHeading && lineIsHeading && !line.paragraphBreakBefore;

    const shouldBreak =
      !continueMultilineHeading &&
      (line.paragraphBreakBefore ||
        lineIsHeading ||
        bufferIsHeading ||
        (!prevHyphenated &&
          prevEndedSentence &&
          isShortPrevLine &&
          nextStartsParagraph));

    if (shouldBreak) {
      paragraphs.push({
        text: buffer.replace(/\s+/g, ' ').trim(),
        isHeading: bufferIsHeading,
      });
      buffer = text;
      bufferIsHeading = lineIsHeading;
    } else {
      buffer = joinLinesWithHyphenation(buffer, text);
    }

    prevLineLen = text.length;
  }

  if (buffer.trim()) {
    paragraphs.push({
      text: buffer.replace(/\s+/g, ' ').trim(),
      isHeading: bufferIsHeading,
    });
  }

  return paragraphs.filter((p) => p.text.length > 0);
}

/**
 * Clean raw string pages (useful for plain-text PDF page dumps and unit tests).
 */
export function cleanRawPageTexts(rawPages: string[]): string[] {
  const visualPages: VisualLine[][] = rawPages.map((pageText) => {
    const rawLines = pageText.replace(/\r\n/g, '\n').split('\n');
    const lines: VisualLine[] = [];
    let sawBlankLine = false;

    for (const raw of rawLines) {
      const trimmed = raw.replace(/\s+/g, ' ').trim();
      if (!trimmed) {
        sawBlankLine = true;
        continue;
      }
      lines.push({
        text: trimmed,
        y: 0,
        xStart: 0,
        xEnd: trimmed.length,
        height: 12,
        paragraphBreakBefore: sawBlankLine && lines.length > 0,
      });
      sawBlankLine = false;
    }
    return lines;
  });

  const stripped = stripHeadersAndFooters(visualPages);
  const allLines = stripped.flat();
  return mergeLinesIntoParagraphs(allLines);
}

/**
 * Clean extracted PDF pages (with coordinates & optional outline hints) into chapters of paragraphs.
 * Throws BookImportError('SCANNED_PDF') if the PDF appears to have no text layer.
 */
export function cleanPdfPagesToChapters(
  pages: PdfExtractedPage[],
  fallbackBookTitle: string
): ChapterContent[] {
  if (pages.length === 0) {
    throw new BookImportError(
      'EMPTY_BOOK',
      'Plik PDF nie zawiera żadnych stron do odczytu.'
    );
  }

  const rawVisualPages = pages.map((p) =>
    buildVisualLinesFromPdfItems(p.items, p.pageWidth)
  );

  const totalAlnumChars = rawVisualPages
    .flat()
    .map((l) => (l.text.match(/[\p{L}\p{N}]/gu) ?? []).length)
    .reduce((acc, n) => acc + n, 0);

  if (
    totalAlnumChars < 25 ||
    (pages.length >= 3 && totalAlnumChars / pages.length < 3)
  ) {
    throw new BookImportError(
      'SCANNED_PDF',
      'Ten plik PDF nie zawiera warstwy tekstowej (wygląda na skan). ThreadBook obsługuje obecnie wyłącznie pliki PDF z tekstem możliwym do zaznaczenia.'
    );
  }

  const strippedPages = stripHeadersAndFooters(rawVisualPages);
  const hasOutlineHints = pages.some((p) => Boolean(p.chapterHint));

  if (hasOutlineHints) {
    const chapterBuckets: Array<{ title: string; lines: VisualLine[] }> = [];
    let currentTitle = fallbackBookTitle || 'Treść książki';

    for (let i = 0; i < strippedPages.length; i++) {
      const hint = pages[i].chapterHint?.trim();
      if (hint && hint !== currentTitle) {
        currentTitle = hint;
        chapterBuckets.push({ title: currentTitle, lines: [] });
      } else if (chapterBuckets.length === 0) {
        chapterBuckets.push({ title: currentTitle, lines: [] });
      }
      chapterBuckets[chapterBuckets.length - 1].lines.push(...strippedPages[i]);
    }

    const chapters: ChapterContent[] = [];
    for (const bucket of chapterBuckets) {
      const paragraphs = mergeLinesIntoParagraphs(bucket.lines);
      if (paragraphs.length > 0) {
        chapters.push({
          chapterTitle: bucket.title,
          chapterIndex: chapters.length,
          paragraphs,
        });
      }
    }
    if (chapters.length > 0) return chapters;
  }

  const markedParagraphs = mergeLinesWithHeadingMarks(strippedPages.flat());
  return splitMarkedParagraphsByHeadings(markedParagraphs, fallbackBookTitle);
}

/**
 * Clean extracted PDF pages into a strict 1-post-per-page list (1 strona PDF = 1 post).
 * Preserves exact page count even when individual pages are blank/image-only.
 */
export function cleanPdfPagesToPerPagePosts(
  pages: PdfExtractedPage[],
  fallbackBookTitle: string
): RawPostDraft[] {
  if (pages.length === 0) {
    throw new BookImportError(
      'EMPTY_BOOK',
      'Plik PDF nie zawiera żadnych stron do odczytu.'
    );
  }

  const rawVisualPages = pages.map((p) =>
    buildVisualLinesFromPdfItems(p.items, p.pageWidth)
  );

  const totalAlnumChars = rawVisualPages
    .flat()
    .map((l) => (l.text.match(/[\p{L}\p{N}]/gu) ?? []).length)
    .reduce((acc, n) => acc + n, 0);

  if (
    totalAlnumChars < 25 ||
    (pages.length >= 3 && totalAlnumChars / pages.length < 3)
  ) {
    throw new BookImportError(
      'SCANNED_PDF',
      'Ten plik PDF nie zawiera warstwy tekstowej (wygląda na skan). ThreadBook obsługuje obecnie wyłącznie pliki PDF z tekstem możliwym do zaznaczenia.'
    );
  }

  const strippedPages = stripHeadersAndFooters(rawVisualPages);
  const hasOutlineHints = pages.some((p) => Boolean(p.chapterHint));

  let currentChapterTitle = fallbackBookTitle || 'Treść książki';
  let currentChapterIndex = 0;

  return strippedPages.map((pageLines, i) => {
    const hint = pages[i].chapterHint?.trim();
    if (hint && hint !== currentChapterTitle) {
      currentChapterTitle = hint;
      if (i > 0) currentChapterIndex++;
    }

    const marked = mergeLinesWithHeadingMarks(pageLines);

    if (!hasOutlineHints) {
      const headingPara = marked.find((p) => p.isHeading);
      if (headingPara && headingPara.text !== currentChapterTitle) {
        currentChapterTitle = headingPara.text;
        if (i > 0) currentChapterIndex++;
      }
    }

    const bodyParts = marked.map((p) => p.text).filter(Boolean);
    const content =
      bodyParts.length > 0 ? bodyParts.join('\n\n') : '(Strona bez tekstu)';

    return {
      index: i,
      content,
      chapterTitle: currentChapterTitle,
      chapterIndex: currentChapterIndex,
    };
  });
}

function splitMarkedParagraphsByHeadings(
  paragraphs: MarkedParagraph[],
  fallbackTitle: string
): ChapterContent[] {
  if (paragraphs.length === 0) return [];

  const chapters: ChapterContent[] = [];
  let currentTitle = fallbackTitle || 'Treść główna';
  let currentParagraphs: string[] = [];

  for (const para of paragraphs) {
    if (para.isHeading) {
      if (currentParagraphs.length > 0) {
        chapters.push({
          chapterTitle: currentTitle,
          chapterIndex: chapters.length,
          paragraphs: currentParagraphs,
        });
        currentParagraphs = [];
      }
      currentTitle = para.text;
      continue;
    }
    currentParagraphs.push(para.text);
  }

  if (currentParagraphs.length > 0) {
    chapters.push({
      chapterTitle: currentTitle,
      chapterIndex: chapters.length,
      paragraphs: currentParagraphs,
    });
  } else if (chapters.length === 0 && paragraphs.length > 0) {
    chapters.push({
      chapterTitle: currentTitle,
      chapterIndex: 0,
      paragraphs: paragraphs.map((p) => p.text),
    });
  }

  return chapters;
}

export function splitParagraphsByInlineHeadings(
  paragraphs: string[],
  fallbackTitle: string
): ChapterContent[] {
  return splitMarkedParagraphsByHeadings(
    paragraphs.map((text) => ({
      text,
      isHeading: looksLikeChapterHeading(text),
    })),
    fallbackTitle
  );
}
