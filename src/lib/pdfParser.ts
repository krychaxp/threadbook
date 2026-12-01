import * as pdfjsLib from 'pdfjs-dist';
import { BookImportError, type PdfExtractedPage } from '../types/book';

if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
}

export interface ExtractedPdfDocument {
  title: string;
  author: string;
  pages: PdfExtractedPage[];
}

export async function extractPdfInWorker(
  buffer: ArrayBuffer,
  fallbackTitle: string,
  onProgress?: (percent: number, message: string) => void
): Promise<ExtractedPdfDocument> {
  onProgress?.(10, 'Otwieranie dokumentu PDF...');

  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(buffer.slice(0)),
    useSystemFonts: true,
  });

  let pdf: Awaited<typeof loadingTask.promise>;
  try {
    pdf = await loadingTask.promise;
  } catch {
    throw new BookImportError(
      'CORRUPTED_FILE',
      'Nie udało się odczytać pliku PDF. Plik może być uszkodzony lub chroniony hasłem.'
    );
  }

  try {
    const numPages = pdf.numPages;
    if (numPages === 0) {
      throw new BookImportError(
        'EMPTY_BOOK',
        'Ten plik PDF nie zawiera żadnych stron.'
      );
    }

    onProgress?.(40, 'Odczytywanie metadanych i spisu treści...');

    let title = fallbackTitle;
    let author = 'Autor nieznany';

    try {
      const meta = await pdf.getMetadata();
      const info = meta.info as Record<string, unknown> | undefined;
      if (info) {
        if (typeof info.Title === 'string' && info.Title.trim()) {
          title = info.Title.trim();
        }
        if (typeof info.Author === 'string' && info.Author.trim()) {
          author = info.Author.trim();
        }
      }
    } catch {
      // Metadata is optional
    }

    // Resolve top-level + level-2 outline entries -> pageNumber (1-based)
    const chapterByPage = new Map<number, string>();
    try {
      const outline = await pdf.getOutline();
      type OutlineNode = NonNullable<typeof outline>[number];

      const collectOutline = async (
        entries: OutlineNode[],
        parentTitle?: string,
        depth = 0
      ) => {
        for (const entry of entries) {
          const rawTitle = entry.title?.replace(/\s+/g, ' ').trim();
          if (!rawTitle) continue;
          const displayTitle = parentTitle
            ? `${parentTitle} › ${rawTitle}`
            : rawTitle;
          try {
            let destArray: unknown[] | null = null;
            if (typeof entry.dest === 'string') {
              destArray = await pdf.getDestination(entry.dest);
            } else if (Array.isArray(entry.dest)) {
              destArray = entry.dest;
            }
            if (destArray && destArray[0]) {
              const pageIdx = await pdf.getPageIndex(
                destArray[0] as Parameters<typeof pdf.getPageIndex>[0]
              );
              const pageNum = pageIdx + 1;
              if (!chapterByPage.has(pageNum)) {
                chapterByPage.set(pageNum, displayTitle);
              }
            }
          } catch {
            // Skip unresolvable outline destination
          }
          if (depth < 1 && entry.items && entry.items.length > 0) {
            await collectOutline(entry.items, rawTitle, depth + 1);
          }
        }
      };

      if (outline && outline.length > 0) {
        await collectOutline(outline);
      }
    } catch {
      // Outline is optional
    }

    onProgress?.(82, `Indeksowanie ${numPages} stron PDF...`);

    const pages: PdfExtractedPage[] = [];
    for (let pageNum = 1; pageNum <= numPages; pageNum++) {
      pages.push({
        pageNumber: pageNum,
        items: [],
        chapterHint: chapterByPage.get(pageNum),
      });
    }

    return {
      title,
      author,
      pages,
    };
  } finally {
    await loadingTask.destroy();
  }
}
