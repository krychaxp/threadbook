import {
  cleanPdfPagesToChapters,
  cleanPdfPagesToPerPagePosts,
} from '../lib/textCleaner';
import { splitChaptersIntoPosts } from '../lib/postSplitter';
import {
  BookImportError,
  type BookImportErrorCode,
  type ChapterContent,
  type PdfExtractedPage,
  type RawPostDraft,
} from '../types/book';

export type WorkerRequest =
  | {
      type: 'clean-pdf';
      pages: PdfExtractedPage[];
      fallbackTitle: string;
    }
  | {
      type: 'process-pdf';
      pages: PdfExtractedPage[];
      fallbackTitle: string;
    }
  | {
      type: 'process-pdf-per-page';
      pages: PdfExtractedPage[];
      fallbackTitle: string;
    }
  | {
      type: 'process-chapters';
      chapters: ChapterContent[];
    };

export type WorkerResponse =
  | {
      type: 'chapters';
      chapters: ChapterContent[];
    }
  | {
      type: 'success';
      posts: RawPostDraft[];
    }
  | {
      type: 'error';
      code: BookImportErrorCode | 'UNKNOWN';
      message: string;
    };

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  try {
    const payload = event.data;
    if (payload.type === 'clean-pdf') {
      const chapters = cleanPdfPagesToChapters(
        payload.pages,
        payload.fallbackTitle
      );
      const response: WorkerResponse = {
        type: 'chapters',
        chapters,
      };
      self.postMessage(response);
      return;
    }

    if (payload.type === 'process-pdf-per-page') {
      const posts = cleanPdfPagesToPerPagePosts(
        payload.pages,
        payload.fallbackTitle
      );
      const response: WorkerResponse = {
        type: 'success',
        posts,
      };
      self.postMessage(response);
      return;
    }

    const chapters =
      payload.type === 'process-pdf'
        ? cleanPdfPagesToChapters(payload.pages, payload.fallbackTitle)
        : payload.chapters;

    const posts = splitChaptersIntoPosts(chapters);
    const response: WorkerResponse = {
      type: 'success',
      posts,
    };
    self.postMessage(response);
  } catch (err) {
    if (err instanceof BookImportError) {
      const response: WorkerResponse = {
        type: 'error',
        code: err.code,
        message: err.message,
      };
      self.postMessage(response);
      return;
    }
    const response: WorkerResponse = {
      type: 'error',
      code: 'UNKNOWN',
      message:
        err instanceof Error
          ? err.message
          : 'Wystąpił nieoczekiwany błąd podczas przetwarzania tekstu.',
    };
    self.postMessage(response);
  }
};
