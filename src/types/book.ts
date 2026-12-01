export type BookFormat = 'pdf' | 'epub';
export type BookViewMode = 'text' | 'original';

export interface Book {
  id: string;
  title: string;
  author: string;
  format: BookFormat;
  fileHash: string;
  fileSize?: number;
  loadError?: string;
  totalPosts: number;
  readCount: number;
  bookmarkedCount: number;
  originalPageCount?: number;
  originalReadCount?: number;
  originalBookmarkedCount?: number;
  preferredView?: BookViewMode;
  coverColor: string;
  createdAt: number;
  lastReadAt: number;
}

export interface Post {
  id: string; // `${bookId}:${index}`
  bookId: string;
  index: number; // 0-based
  content: string;
  chapterTitle: string;
  chapterIndex: number;
  isRead: boolean;
  readAt?: number;
  bookmarked: boolean;
}

export interface OriginalPage {
  id: string; // `${bookId}:page:${pageNumber}`
  bookId: string;
  pageNumber: number; // 1-based
  chapterTitle?: string;
  isRead: boolean;
  readAt?: number;
  bookmarked: boolean;
}

export interface SourceFileRecord {
  bookId: string;
  mimeType: string;
  blob: Blob;
  createdAt: number;
}

export interface Note {
  id: string;
  bookId: string;
  postId: string;
  postIndex: number;
  text: string;
  createdAt: number;
  updatedAt: number;
}

export type ReaderTheme = 'light' | 'dark';
export type PdfPageColors = 'original' | 'inverted';
export type FontSizeOption = 'sm' | 'md' | 'lg' | 'xl';
export type LineSpacingOption = 'compact' | 'normal' | 'relaxed';
export type FeedFilter = 'all' | 'unread' | 'bookmarked';
export type PdfScrollDirection = 'vertical' | 'horizontal';

export interface ReaderSettings {
  id: 'reader-settings';
  theme: ReaderTheme;
  pdfPageColors?: PdfPageColors;
  fontSize: FontSizeOption;
  lineSpacing: LineSpacingOption;
  showThreadLines: boolean;
  pdfScrollDirection?: PdfScrollDirection;
  lastOpenedBookId?: string;
}

export interface ReadingActivityDay {
  date: string; // YYYY-MM-DD in user's local timezone
  pagesRead: number;
  postsRead: number;
  goalMet: boolean;
}

export interface StreakDaySlot {
  date: string;
  label: string;
  goalMet: boolean;
  isToday: boolean;
}

export interface StreakSummary {
  currentStreak: number;
  longestStreak: number;
  todayGoalMet: boolean;
  todayPagesRead: number;
  todayPostsRead: number;
  isStreakAtRisk: boolean;
  totalActiveDays: number;
  last7Days: StreakDaySlot[];
}

export type ReminderScheduleMode = 'auto' | 'fixed';

export interface NotificationPreferences {
  enabled: boolean;
  scheduleMode: ReminderScheduleMode;
  reminderHour: number;
  effectiveReminderHour: number;
  learnedSampleDays: number;
  timezone: string;
  deviceCount?: number;
}

export interface ChapterContent {
  chapterTitle: string;
  chapterIndex: number;
  paragraphs: string[];
}

export interface RawPostDraft {
  index: number;
  content: string;
  chapterTitle: string;
  chapterIndex: number;
}

export interface PdfTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  height: number;
  hasEOL?: boolean;
  isBold?: boolean;
}

export interface PdfExtractedPage {
  pageNumber: number;
  pageWidth?: number;
  items: PdfTextItem[];
  chapterHint?: string;
}

export interface ProgressExportPayload {
  version: 1;
  app: 'ThreadBook';
  exportedAt: string;
  settings?: Partial<Omit<ReaderSettings, 'id'>>;
  books: Array<{
    bookId: string;
    fileHash: string;
    title: string;
    author: string;
    format: BookFormat;
    totalPosts: number;
    lastReadAt: number;
    readIndices: number[];
    bookmarkedIndices: number[];
    originalReadPages?: number[];
    originalBookmarkedPages?: number[];
    notes: Array<{
      postIndex: number;
      text: string;
      createdAt: number;
      updatedAt: number;
    }>;
  }>;
}

export type BookImportErrorCode =
  | 'UNSUPPORTED_FORMAT'
  | 'SCANNED_PDF'
  | 'EMPTY_BOOK'
  | 'CORRUPTED_FILE'
  | 'BOOK_LIMIT_REACHED'
  | 'STORAGE_LIMIT_EXCEEDED';

export class BookImportError extends Error {
  readonly code: BookImportErrorCode;

  constructor(code: BookImportErrorCode, message: string) {
    super(message);
    this.name = 'BookImportError';
    this.code = code;
  }
}
