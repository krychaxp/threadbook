import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import {
  MAX_CONTEXT_TEXT_CHARS,
  MAX_CURRENT_TEXT_CHARS,
  normalizeTextForQuiz,
} from './quizTypes';

export function joinPdfText(
  items: Awaited<ReturnType<PDFPageProxy['getTextContent']>>['items'],
  onRun?: (index: number, start: number, end: number) => void
) {
  let buffer = '';
  items.forEach((item, index) => {
    if (
      !item ||
      typeof item !== 'object' ||
      !('str' in item) ||
      typeof item.str !== 'string' ||
      !item.str
    )
      return;
    if (buffer && !buffer.endsWith('\n') && !buffer.endsWith(' ')) {
      buffer += ' ';
    }
    const start = buffer.length;
    buffer += item.str;
    onRun?.(index, start, buffer.length);
    if (item.hasEOL) buffer += '\n';
  });
  return buffer;
}

export async function readPdfPageText(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<string> {
  if (pageNumber < 1 || pageNumber > pdfDoc.numPages) return '';
  const page = await pdfDoc.getPage(pageNumber);
  try {
    const content = await page.getTextContent();
    return joinPdfText(content.items);
  } finally {
    page.cleanup();
  }
}

export async function extractPdfPageTextContext(
  pdfDoc: PDFDocumentProxy,
  pageNumber: number
): Promise<{
  previousText?: string;
  currentText: string;
  nextText?: string;
}> {
  const [prevRaw, currentRaw, nextRaw] = await Promise.all([
    pageNumber > 1
      ? readPdfPageText(pdfDoc, pageNumber - 1).catch(() => '')
      : Promise.resolve(''),
    readPdfPageText(pdfDoc, pageNumber),
    pageNumber < pdfDoc.numPages
      ? readPdfPageText(pdfDoc, pageNumber + 1).catch(() => '')
      : Promise.resolve(''),
  ]);

  const previousText = normalizeTextForQuiz(prevRaw, MAX_CONTEXT_TEXT_CHARS);
  const currentText = normalizeTextForQuiz(currentRaw, MAX_CURRENT_TEXT_CHARS);
  const nextText = normalizeTextForQuiz(nextRaw, MAX_CONTEXT_TEXT_CHARS);

  return {
    ...(previousText ? { previousText } : {}),
    currentText,
    ...(nextText ? { nextText } : {}),
  };
}
