import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db/database', () => ({
  setOriginalPageReadStatus: vi.fn().mockResolvedValue(undefined),
  toggleOriginalPageBookmark: vi.fn().mockResolvedValue(undefined),
  setPostReadStatus: vi.fn().mockResolvedValue(undefined),
  togglePostBookmark: vi.fn().mockResolvedValue(undefined),
  addPostNote: vi.fn().mockResolvedValue(undefined),
  deletePostNote: vi.fn().mockResolvedValue(undefined),
  updatePostNote: vi.fn().mockResolvedValue(undefined),
}));

import { generateQuiz } from '../app/actions/quiz';
import { claimRequestQuota } from '../lib/requestQuota';
import { createSupabaseServerClient } from '../lib/supabase/server';

const { getUser } = vi.hoisted(() => ({ getUser: vi.fn() }));

vi.mock('../lib/supabase/server', () => ({
  createSupabaseServerClient: vi.fn(async () => ({ auth: { getUser } })),
}));

vi.mock('../lib/requestQuota', () => ({
  claimRequestQuota: vi.fn(),
}));
import { extractPdfPageTextContext } from '../lib/pdfPageText';
import {
  clearQuizCache,
  setCachedQuiz,
  useHasCachedQuiz,
} from '../lib/quizCache';
import { BottomNav } from '../components/BottomNav';
import { PostCard } from '../components/PostCard';
import { PageQuizModal } from '../components/PageQuizModal';
import { DEFAULT_READER_SETTINGS } from '../db/sessionStore';
import type { QuizQuestion } from '../lib/quizTypes';
import type { Post } from '../types/book';

const SAMPLE_QUESTIONS: { questions: QuizQuestion[] } = {
  questions: [
    {
      question: 'Co według bieżącej strony umożliwiło rozwój kolei?',
      options: [
        'Maszyna parowa i węgiel kamienny',
        'Energia jądrowa',
        'Silniki elektryczne',
        'Transport lotniczy',
      ],
      correctIndex: 0,
      explanation:
        'Bieżąca strona wskazuje na dostępność węgla i wynalazek maszyny parowej.',
    },
    {
      question: 'Jaki był skutek rozwoju kanałów i kolei żelaznych?',
      options: [
        'Wzrost cen biletów',
        'Spadek kosztów transportu towarów',
        'Zamknięcie portów morskich',
        'Brak zmian gospodarczych',
      ],
      correctIndex: 1,
      explanation:
        'Tekst podaje, że sieć kanałów i kolei drastycznie obniżyła koszty transportu.',
    },
  ],
};

let container: HTMLDivElement;
let root: Root;
const originalApiKey = process.env.AI_GATEWAY_API_KEY;

beforeEach(() => {
  vi.restoreAllMocks();
  getUser.mockReset().mockResolvedValue({
    data: { user: { id: 'quiz-user', is_anonymous: false } },
    error: null,
  });
  vi.mocked(createSupabaseServerClient).mockClear();
  vi.mocked(claimRequestQuota).mockReset().mockResolvedValue('allowed');
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  );
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) {
      if (!this.open) return;
      this.open = false;
      queueMicrotask(() => this.dispatchEvent(new Event('close')));
    },
  });
  clearQuizCache();
  sessionStorage.clear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
  clearQuizCache();
  sessionStorage.clear();
  if (originalApiKey === undefined) {
    delete process.env.AI_GATEWAY_API_KEY;
  } else {
    process.env.AI_GATEWAY_API_KEY = originalApiKey;
  }
  vi.unstubAllGlobals();
});

const VALID_QUIZ_INPUT = {
  bookTitle: 'Ekonomia',
  chapterTitle: 'Rozdział 2',
  currentPageNumber: 12,
  previousText: 'Poprzednia strona wyjaśnia tło z XVII wieku.',
  currentText:
    'Rewolucja przemysłowa w Anglii zaczęła się w XVIII wieku dzięki dostępności węgla kamiennego oraz wynalazkowi maszyny parowej.',
  nextText: 'Kolejna strona omawia skutki społeczne urbanizacji.',
};

describe('generateQuiz Server Action', () => {
  it('reports an unavailable feature when the AI key is missing', async () => {
    delete process.env.AI_GATEWAY_API_KEY;

    expect(await generateQuiz(VALID_QUIZ_INPUT)).toMatchObject({ ok: false });
    expect(claimRequestQuota).not.toHaveBeenCalled();
  });

  it('rejects invalid text before authentication and quota use', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    const result = await generateQuiz({
      ...VALID_QUIZ_INPUT,
      currentText: 'Rozdział I',
    });

    expect(result).toMatchObject({ ok: false });
    expect(createSupabaseServerClient).not.toHaveBeenCalled();
    expect(claimRequestQuota).not.toHaveBeenCalled();
  });

  it.each([null, { id: 'anon-user', is_anonymous: true }])(
    'rejects an unauthenticated or anonymous user',
    async (user) => {
      process.env.AI_GATEWAY_API_KEY = 'test-key';
      getUser.mockResolvedValueOnce({ data: { user }, error: null });
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      expect(await generateQuiz(VALID_QUIZ_INPUT)).toEqual({
        ok: false,
        error: 'Zaloguj się, aby wygenerować test wiedzy.',
      });
      expect(claimRequestQuota).not.toHaveBeenCalled();
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  it.each(['limited', 'unavailable'] as const)(
    'skips AI Gateway when quota is %s',
    async (quota) => {
      process.env.AI_GATEWAY_API_KEY = 'test-key';
      vi.mocked(claimRequestQuota).mockResolvedValueOnce(quota);
      const fetchSpy = vi.fn();
      vi.stubGlobal('fetch', fetchSpy);

      expect(await generateQuiz(VALID_QUIZ_INPUT)).toMatchObject({ ok: false });
      expect(claimRequestQuota).toHaveBeenCalledExactlyOnceWith(
        'quiz',
        'quiz-user'
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  it('sends surrounding context to AI Gateway and falls back on primary model failure', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: { message: 'rate limited' } }), {
          status: 429,
        })
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            choices: [
              { message: { content: JSON.stringify(SAMPLE_QUESTIONS) } },
            ],
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await generateQuiz(VALID_QUIZ_INPUT);

    expect(result).toMatchObject({
      ok: true,
      quiz: { model: 'google/gemini-2.5-flash-lite' },
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.quiz.questions).toHaveLength(2);
    expect(claimRequestQuota).toHaveBeenCalledExactlyOnceWith(
      'quiz',
      'quiz-user'
    );
    expect(fetchMock).toHaveBeenCalledTimes(2);

    const firstPayload = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body)
    ) as {
      model: string;
      messages: Array<{ content: string }>;
      reasoning?: { enabled: boolean };
    };
    expect(firstPayload.model).toBe('nvidia/nemotron-3.5-lightning-free');
    expect(firstPayload.reasoning).toEqual({ enabled: false });
    expect(firstPayload.messages[1].content).toContain('[POPRZEDNIA STRONA');
    expect(firstPayload.messages[1].content).toContain('[BIEŻĄCA STRONA');
    expect(firstPayload.messages[1].content).toContain('[KOLEJNA STRONA');
  });
});

describe('extractPdfPageTextContext', () => {
  it('extracts previous, current, and next PDF pages cleanly', async () => {
    const pages: Record<number, string> = {
      1: 'Tekst strony pierwszej',
      2: 'Tekst strony drugiej z wystarczającą liczbą słów do testu',
      3: 'Tekst strony trzeciej',
    };
    const mockPdf = {
      numPages: 3,
      getPage: vi.fn(async (pageNumber: number) => ({
        getTextContent: async () => ({
          items: [{ str: pages[pageNumber], hasEOL: true }],
        }),
        cleanup: vi.fn(),
      })),
    } as unknown as PDFDocumentProxy;

    const middle = await extractPdfPageTextContext(mockPdf, 2);
    expect(middle).toEqual({
      previousText: 'Tekst strony pierwszej',
      currentText: 'Tekst strony drugiej z wystarczającą liczbą słów do testu',
      nextText: 'Tekst strony trzeciej',
    });

    const first = await extractPdfPageTextContext(mockPdf, 1);
    expect(first.previousText).toBeUndefined();
    expect(first.currentText).toBe('Tekst strony pierwszej');
    expect(first.nextText).toContain('Tekst strony drugiej');
  });
});

describe('Quiz triggers & PageQuizModal UI', () => {
  it('renders Sparkles quiz button in PDF BottomNav and triggers onOpenQuiz', async () => {
    const onOpenQuiz = vi.fn();

    await act(async () => {
      root.render(
        <BottomNav
          isLibrary={false}
          isProfile={false}
          isPdfReader={true}
          addBookOpen={false}
          hasActiveFilters={false}
          pdfActions={{
            pageId: 'book-1:page:5',
            bookmarked: false,
            commentsCount: 0,
            hasQuiz: false,
            disabled: false,
            onOpenComments: vi.fn(),
            onToggleBookmark: vi.fn(),
            onOpenQuiz,
          }}
          onHome={vi.fn()}
          onOpenProfile={vi.fn()}
        />
      );
    });

    const quizBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Wygeneruj test wiedzy ze strony"]'
    );
    expect(quizBtn).not.toBeNull();

    await act(async () => {
      quizBtn!.click();
    });
    expect(onOpenQuiz).toHaveBeenCalledTimes(1);
  });

  it('renders Quiz Sparkles button in PostCard action bar', async () => {
    const onOpenQuiz = vi.fn();
    const post: Post = {
      id: 'book-2:0',
      bookId: 'book-2',
      index: 0,
      content: 'Przykładowy akapit książki w trybie EPUB.',
      chapterTitle: 'Rozdział 1',
      chapterIndex: 0,
      isRead: false,
      bookmarked: false,
    };

    await act(async () => {
      root.render(
        <PostCard
          post={post}
          totalPosts={3}
          notes={[]}
          bookInitial="K"
          bookColor="#1d4ed8"
          settings={DEFAULT_READER_SETTINGS}
          showChapterHeader={true}
          connectToNext={false}
          isResumeTarget={false}
          isHighlighted={false}
          highlightedNoteId={null}
          onOpenQuiz={onOpenQuiz}
          registerPostRef={vi.fn()}
        />
      );
    });

    const quizBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Quiz — wygeneruj test wiedzy"]'
    );
    expect(quizBtn).not.toBeNull();
    await act(async () => {
      quizBtn!.click();
    });
    expect(onOpenQuiz).toHaveBeenCalledExactlyOnceWith(post);
  });

  it('confirms before generating, renders interactive A-D quiz, scores answers, and caches result', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: JSON.stringify(SAMPLE_QUESTIONS) } }],
      })
    );
    vi.spyOn(Math, 'random').mockReturnValue(0.999);
    vi.stubGlobal('fetch', fetchMock);

    const loadContext = vi.fn(async () => ({
      previousText: 'Poprzedni fragment kontekstu.',
      currentText:
        'Rewolucja przemysłowa w Anglii zaczęła się w XVIII wieku dzięki dostępności węgla kamiennego oraz wynalazkowi maszyny parowej Jamesa Watta.',
      nextText: 'Kolejny fragment kontekstu.',
    }));

    await act(async () => {
      root.render(
        <PageQuizModal
          targetId="book-1:page:5"
          title="Strona 5"
          bookTitle="Historia"
          currentPageNumber={5}
          loadTextContext={loadContext}
          onClose={vi.fn()}
        />
      );
    });

    // Shows confirmation modal first and has NOT called AI yet
    expect(container.textContent).toContain(
      'Czy na pewno chcesz wygenerować pytania do tej strony?'
    );
    expect(fetchMock).not.toHaveBeenCalled();

    const confirmBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Tak, generuj pytania')
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(loadContext).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain(
      '1. Co według bieżącej strony umożliwiło rozwój kolei?'
    );

    // Answer both questions: 1st right (option A), 2nd wrong (option A instead of B)
    const optionButtons = Array.from(
      container.querySelectorAll('section button')
    ) as HTMLButtonElement[];
    await act(async () => {
      optionButtons[0].click();
      optionButtons[4].click();
    });

    expect(container.textContent).toContain('Wynik testu: 1 / 2 poprawnych');
    expect(container.textContent).toContain(
      SAMPLE_QUESTIONS.questions[0].explanation
    );

    // Reopening the modal on the same page uses the cached quiz without a second AI call
    await act(async () => {
      root.render(null);
    });
    await act(async () => {
      root.render(
        <PageQuizModal
          targetId="book-1:page:5"
          title="Strona 5"
          bookTitle="Historia"
          currentPageNumber={5}
          loadTextContext={loadContext}
          onClose={vi.fn()}
        />
      );
    });

    expect(container.textContent).toContain(
      '1. Co według bieżącej strony umożliwiło rozwój kolei?'
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('shows friendly error without calling AI when page lacks text (e.g. scan)', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await act(async () => {
      root.render(
        <PageQuizModal
          targetId="book-scan:page:1"
          title="Strona 1"
          bookTitle="Skan"
          currentPageNumber={1}
          loadTextContext={async () => ({ currentText: '   ' })}
          onClose={vi.fn()}
        />
      );
    });

    const confirmBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Tak, generuj pytania')
    )!;
    await act(async () => {
      confirmBtn.click();
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('za mało tekstu');
  });

  it('switches PDF BottomNav and PostCard quiz buttons to blue once a quiz is cached', async () => {
    const pageId = 'book-color:page:3';
    const post: Post = {
      id: 'book-color:post:3',
      bookId: 'book-color',
      index: 3,
      content: 'Treść posta do testu koloru przycisku.',
      chapterTitle: 'Rozdział 1',
      chapterIndex: 0,
      isRead: false,
      bookmarked: false,
    };

    function PdfQuizNavHarness() {
      const hasQuiz = useHasCachedQuiz(pageId);
      return (
        <BottomNav
          isLibrary={false}
          isProfile={false}
          isPdfReader={true}
          addBookOpen={false}
          hasActiveFilters={false}
          pdfActions={{
            pageId,
            bookmarked: false,
            commentsCount: 0,
            hasQuiz,
            disabled: false,
            onOpenComments: vi.fn(),
            onToggleBookmark: vi.fn(),
            onOpenQuiz: vi.fn(),
          }}
          onHome={vi.fn()}
          onOpenProfile={vi.fn()}
        />
      );
    }

    await act(async () => {
      root.render(
        <>
          <PdfQuizNavHarness />
          <PostCard
            post={post}
            totalPosts={5}
            notes={[]}
            bookInitial="T"
            bookColor="#1d4ed8"
            settings={DEFAULT_READER_SETTINGS}
            showChapterHeader={false}
            connectToNext={false}
            isResumeTarget={false}
            isHighlighted={false}
            highlightedNoteId={null}
            onOpenQuiz={vi.fn()}
            registerPostRef={vi.fn()}
          />
        </>
      );
    });

    const pageQuizBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Wygeneruj test wiedzy ze strony"]'
    )!;
    const postQuizBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Quiz — wygeneruj test wiedzy"]'
    )!;

    expect(pageQuizBtn.dataset.hasQuiz).toBe('false');
    expect(pageQuizBtn.innerHTML).not.toContain('bg-blue-600');
    expect(postQuizBtn.dataset.hasQuiz).toBe('false');
    expect(postQuizBtn.className).not.toContain('bg-blue-500/12');

    await act(async () => {
      setCachedQuiz(pageId, {
        questions: SAMPLE_QUESTIONS.questions,
        model: 'nvidia/nemotron-3.5-lightning-free',
      });
      setCachedQuiz(post.id, {
        questions: SAMPLE_QUESTIONS.questions,
        model: 'nvidia/nemotron-3.5-lightning-free',
      });
    });

    expect(pageQuizBtn.dataset.hasQuiz).toBe('true');
    expect(pageQuizBtn.innerHTML).toContain('bg-blue-600');
    expect(postQuizBtn.dataset.hasQuiz).toBe('true');
    expect(postQuizBtn.getAttribute('aria-label')).toBe(
      'Quiz — zobacz test wiedzy'
    );
    expect(postQuizBtn.className).toContain('bg-blue-500/12');
  });
});
