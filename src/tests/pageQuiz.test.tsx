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

import { evaluatePageRecall } from '../app/actions/quiz';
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
import type { RecallFeedback } from '../lib/quizTypes';
import type { Post } from '../types/book';

const SAMPLE_FEEDBACK: RecallFeedback = {
  verdict: 'partial',
  summary:
    'Dobrze pamiętasz rolę maszyny parowej i węgla, ale pominąłeś informację o początkach w Anglii w XVIII wieku.',
  remembered: [
    'Wynalazek maszyny parowej jako impuls rewolucji przemysłowej',
    'Znaczenie dostępności węgla kamiennego',
  ],
  missed: ['Rewolucja przemysłowa rozpoczęła się w Anglii w XVIII wieku'],
  mainTakeaway:
    'Połączenie węgla kamiennego i maszyny parowej zapoczątkowało rewolucję przemysłową w XVIII-wiecznej Anglii.',
};

const SAMPLE_VOICE_FEEDBACK: RecallFeedback = {
  verdict: 'strong',
  summary: 'Świetnie uchwyciłeś cały główny wątek tej strony.',
  remembered: [
    'XVIII-wieczna Anglia jako miejsce startu rewolucji przemysłowej',
    'Rola węgla kamiennego oraz maszyny parowej',
  ],
  missed: [],
  mainTakeaway:
    'Węgiel kamienny i maszyna parowa uruchomiły rewolucję przemysłową w Anglii w XVIII wieku.',
  transcript:
    'Strona mówi o tym, że w osiemnastowiecznej Anglii rewolucja przemysłowa ruszyła przez węgiel i maszynę parową.',
};

let container: HTMLDivElement;
let root: Root;
const originalApiKey = process.env.AI_GATEWAY_API_KEY;

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const nativeSetter = Object.getOwnPropertyDescriptor(
    HTMLTextAreaElement.prototype,
    'value'
  )?.set;
  nativeSetter?.call(textarea, value);
  textarea.dispatchEvent(new Event('input', { bubbles: true }));
}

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
      unobserve() {}
      disconnect() {}
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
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

const VALID_TEXT_RECALL_INPUT = {
  bookTitle: 'Ekonomia',
  chapterTitle: 'Rozdział 2',
  currentPageNumber: 12,
  previousText: 'Poprzednia strona wyjaśnia tło z XVII wieku.',
  currentText:
    'Rewolucja przemysłowa w Anglii zaczęła się w XVIII wieku dzięki dostępności węgla kamiennego oraz wynalazkowi maszyny parowej.',
  nextText: 'Kolejna strona omawia skutki społeczne urbanizacji.',
  userAnswer: 'Zapamiętałem rolę węgla kamiennego i maszyny parowej.',
};

const VALID_AUDIO_RECALL_INPUT = {
  bookTitle: 'Ekonomia',
  chapterTitle: 'Rozdział 2',
  currentPageNumber: 12,
  currentText:
    'Rewolucja przemysłowa w Anglii zaczęła się w XVIII wieku dzięki dostępności węgla kamiennego oraz wynalazkowi maszyny parowej.',
  audio: {
    dataUrl:
      'data:audio/webm;codecs=opus;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZw==',
    filename: 'recall.webm',
    durationSec: 6,
  },
};

describe('evaluatePageRecall Server Action', () => {
  it('reports an unavailable feature when the AI key is missing', async () => {
    delete process.env.AI_GATEWAY_API_KEY;

    expect(await evaluatePageRecall(VALID_TEXT_RECALL_INPUT)).toMatchObject({
      ok: false,
    });
    expect(claimRequestQuota).not.toHaveBeenCalled();
  });

  it('rejects missing answer or short page text before auth and quota use', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-key';

    const shortPage = await evaluatePageRecall({
      ...VALID_TEXT_RECALL_INPUT,
      currentText: 'Rozdział I',
    });
    expect(shortPage).toMatchObject({ ok: false });

    const emptyAnswer = await evaluatePageRecall({
      ...VALID_TEXT_RECALL_INPUT,
      userAnswer: '  ',
    });
    expect(emptyAnswer).toMatchObject({ ok: false });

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

      expect(await evaluatePageRecall(VALID_TEXT_RECALL_INPUT)).toEqual({
        ok: false,
        error: 'Zaloguj się, aby sprawdzić swoją odpowiedź.',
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

      expect(await evaluatePageRecall(VALID_TEXT_RECALL_INPUT)).toMatchObject({
        ok: false,
      });
      expect(claimRequestQuota).toHaveBeenCalledExactlyOnceWith(
        'quiz',
        'quiz-user'
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    }
  );

  it('sends surrounding context + written answer to AI Gateway and falls back on primary model failure', async () => {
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
              { message: { content: JSON.stringify(SAMPLE_FEEDBACK) } },
            ],
          }),
          { status: 200 }
        )
      );
    vi.stubGlobal('fetch', fetchMock);

    const result = await evaluatePageRecall(VALID_TEXT_RECALL_INPUT);

    expect(result).toMatchObject({
      ok: true,
      evaluation: {
        model: 'google/gemini-2.5-flash-lite',
        usedAudio: false,
        userAnswer: VALID_TEXT_RECALL_INPUT.userAnswer,
        feedback: {
          verdict: 'partial',
        },
      },
    });
    if (!result.ok) throw new Error(result.error);
    expect(result.evaluation.feedback.remembered).toHaveLength(2);
    expect(result.evaluation.feedback.missed).toHaveLength(1);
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
    expect(firstPayload.messages[1].content).toContain(
      VALID_TEXT_RECALL_INPUT.userAnswer
    );
  });

  it('routes audio voice notes to audio-capable Gemini models using file content parts', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          choices: [
            { message: { content: JSON.stringify(SAMPLE_VOICE_FEEDBACK) } },
          ],
        }),
        { status: 200 }
      )
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await evaluatePageRecall(VALID_AUDIO_RECALL_INPUT);

    expect(result).toMatchObject({
      ok: true,
      evaluation: {
        model: 'google/gemini-2.5-flash-lite',
        usedAudio: true,
        feedback: {
          verdict: 'strong',
          transcript: SAMPLE_VOICE_FEEDBACK.transcript,
        },
      },
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const payload = JSON.parse(
      String((fetchMock.mock.calls[0][1] as RequestInit).body)
    ) as {
      model: string;
      messages: Array<{
        content:
          | string
          | Array<
              | { type: 'text'; text: string }
              | {
                  type: 'file';
                  file: { filename: string; file_data: string };
                }
            >;
      }>;
    };
    expect(payload.model).toBe('google/gemini-2.5-flash-lite');
    const userContent = payload.messages[1].content;
    expect(Array.isArray(userContent)).toBe(true);
    if (!Array.isArray(userContent))
      throw new Error('Expected multipart array');
    expect(userContent[1]).toEqual({
      type: 'file',
      file: {
        filename: 'recall.webm',
        file_data:
          'data:audio/webm;base64,GkXfo59ChoEBQveBAULygQRC84EIQoKEd2VibUKHgQRChYECGFOAZw==',
      },
    });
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

describe('Recall Test triggers & PageQuizModal UI', () => {
  it('renders Test button in PDF BottomNav and triggers onOpenQuiz', async () => {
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

    const testBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Test — sprawdź, co zapamiętałeś ze strony"]'
    );
    expect(testBtn).not.toBeNull();
    expect(testBtn?.textContent?.trim()).toBe('Test');

    await act(async () => {
      testBtn!.click();
    });
    expect(onOpenQuiz).toHaveBeenCalledTimes(1);
  });

  it('renders Test button in PostCard action bar', async () => {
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

    const testBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Test — sprawdź, co zapamiętałeś"]'
    );
    expect(testBtn).not.toBeNull();
    expect(testBtn?.textContent?.trim()).toBe('Test');
    await act(async () => {
      testBtn!.click();
    });
    expect(onOpenQuiz).toHaveBeenCalledExactlyOnceWith(post);
  });

  it('asks what the user remembered, submits written answer, displays feedback, caches result, and allows retrying', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        choices: [{ message: { content: JSON.stringify(SAMPLE_FEEDBACK) } }],
      })
    );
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

    expect(container.textContent).toContain('Co zapamiętałeś z tej strony?');
    expect(fetchMock).not.toHaveBeenCalled();

    const submitBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Wyślij'
    )!;
    expect(submitBtn.disabled).toBe(true);

    const textarea = container.querySelector('textarea')!;
    await act(async () => {
      setTextareaValue(
        textarea,
        'Pamiętam o maszynie parowej i węglu kamiennym.'
      );
    });
    expect(submitBtn.disabled).toBe(false);

    await act(async () => {
      submitBtn.click();
    });

    expect(loadContext).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain(
      'Częściowo — warto uzupełnić kilka rzeczy'
    );
    expect(container.textContent).toContain(SAMPLE_FEEDBACK.summary);
    expect(container.textContent).toContain(SAMPLE_FEEDBACK.remembered[0]);
    expect(container.textContent).toContain(SAMPLE_FEEDBACK.missed[0]);
    expect(container.textContent).toContain(SAMPLE_FEEDBACK.mainTakeaway);

    // Reopening the modal on the same page uses the cached evaluation without a second AI call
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

    expect(container.textContent).toContain(SAMPLE_FEEDBACK.summary);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Clicking "Spróbuj jeszcze raz" returns to the recall prompt
    const retryBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Spróbuj jeszcze raz')
    )!;
    await act(async () => {
      retryBtn.click();
    });
    expect(container.textContent).toContain('Co zapamiętałeś z tej strony?');
  });

  it('records a voice note via MediaRecorder and sends audio payload to AI', async () => {
    process.env.AI_GATEWAY_API_KEY = 'test-key';
    const fetchMock = vi.fn().mockResolvedValue(
      Response.json({
        choices: [
          { message: { content: JSON.stringify(SAMPLE_VOICE_FEEDBACK) } },
        ],
      })
    );
    vi.stubGlobal('fetch', fetchMock);

    const stopTrack = vi.fn();
    const fakeStream = {
      getTracks: () => [{ stop: stopTrack }],
    } as unknown as MediaStream;

    const getUserMedia = vi.fn().mockResolvedValue(fakeStream);
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });

    const createObjectURL = vi.fn(() => 'blob:voice-preview');
    const revokeObjectURL = vi.fn();
    const origCreateObjectURL = URL.createObjectURL;
    const origRevokeObjectURL = URL.revokeObjectURL;
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;

    class FakeMediaRecorder {
      static isTypeSupported(mime: string) {
        return mime === 'audio/webm';
      }
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'audio/webm';
      ondataavailable: ((event: BlobEvent) => void) | null = null;
      onstop: (() => void) | null = null;
      onerror: (() => void) | null = null;

      start() {
        this.state = 'recording';
      }

      stop() {
        this.state = 'inactive';
        const chunk = new Blob(['fake-audio-bytes'], { type: 'audio/webm' });
        this.ondataavailable?.({ data: chunk } as BlobEvent);
        this.onstop?.();
      }
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    try {
      await act(async () => {
        root.render(
          <PageQuizModal
            targetId="book-voice:page:2"
            title="Strona 2"
            bookTitle="Historia"
            currentPageNumber={2}
            loadTextContext={async () => ({
              currentText:
                'Rewolucja przemysłowa w Anglii zaczęła się w XVIII wieku dzięki dostępności węgla kamiennego oraz wynalazkowi maszyny parowej.',
            })}
            onClose={vi.fn()}
          />
        );
      });

      const recordBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Nagraj głosówkę')
      )!;
      expect(recordBtn).toBeDefined();

      await act(async () => {
        recordBtn.click();
      });
      expect(getUserMedia).toHaveBeenCalledWith({ audio: true });

      const stopBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.includes('Zatrzymaj')
      )!;
      expect(stopBtn).toBeDefined();

      await act(async () => {
        stopBtn.click();
      });
      expect(stopTrack).toHaveBeenCalledTimes(1);
      expect(
        container.querySelector('audio[src="blob:voice-preview"]')
      ).not.toBeNull();

      const submitBtn = Array.from(container.querySelectorAll('button')).find(
        (btn) => btn.textContent?.trim() === 'Wyślij'
      )!;
      expect(submitBtn.disabled).toBe(false);

      await act(async () => {
        submitBtn.click();
        await new Promise((resolve) => setTimeout(resolve, 30));
      });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(container.textContent).toContain(
        'Świetnie — główny wątek zapamiętany'
      );
      expect(container.textContent).toContain(
        SAMPLE_VOICE_FEEDBACK.transcript!
      );
    } finally {
      URL.createObjectURL = origCreateObjectURL;
      URL.revokeObjectURL = origRevokeObjectURL;
    }
  });

  it('prevents concurrent getUserMedia calls and cleans up tracks if unmounted while acquiring mic', async () => {
    let resolveMic: ((stream: MediaStream) => void) | undefined;
    const stopTrack = vi.fn();
    const getUserMedia = vi.fn(
      () =>
        new Promise<MediaStream>((resolve) => {
          resolveMic = resolve;
        })
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia },
    });

    class FakeMediaRecorder {
      static isTypeSupported() {
        return true;
      }
      state: 'inactive' | 'recording' = 'inactive';
      mimeType = 'audio/webm';
      start = vi.fn(() => {
        this.state = 'recording';
      });
      stop = vi.fn(() => {
        this.state = 'inactive';
      });
    }
    vi.stubGlobal('MediaRecorder', FakeMediaRecorder);

    await act(async () => {
      root.render(
        <PageQuizModal
          targetId="book-voice-race:page:1"
          title="Strona 1"
          bookTitle="Historia"
          currentPageNumber={1}
          loadTextContext={async () => ({
            currentText:
              'Rewolucja przemysłowa w Anglii zaczęła się w XVIII wieku dzięki dostępności węgla kamiennego oraz wynalazkowi maszyny parowej.',
          })}
          onClose={vi.fn()}
        />
      );
    });

    const recordBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.includes('Nagraj głosówkę')
    )!;

    // Trigger rapid double click while getUserMedia is still pending
    await act(async () => {
      recordBtn.click();
      recordBtn.click();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(container.textContent).toContain('Łączenie z mikrofonem...');

    // Unmount modal before getUserMedia resolves
    await act(async () => {
      root.render(null);
    });

    await act(async () => {
      resolveMic?.({
        getTracks: () => [{ stop: stopTrack }],
      } as unknown as MediaStream);
    });
    expect(stopTrack).toHaveBeenCalledTimes(1);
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

    const textarea = container.querySelector('textarea')!;
    await act(async () => {
      setTextareaValue(textarea, 'Próbuję odpowiedzieć z pamięci.');
    });

    const submitBtn = Array.from(container.querySelectorAll('button')).find(
      (btn) => btn.textContent?.trim() === 'Wyślij'
    )!;
    await act(async () => {
      submitBtn.click();
    });

    expect(fetchMock).not.toHaveBeenCalled();
    expect(container.textContent).toContain('za mało tekstu');
  });

  it('switches PDF BottomNav and PostCard Test buttons to blue once a test is cached', async () => {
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

    const pageTestBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Test — sprawdź, co zapamiętałeś ze strony"]'
    )!;
    const postTestBtn = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Test — sprawdź, co zapamiętałeś"]'
    )!;

    expect(pageTestBtn.dataset.hasQuiz).toBe('false');
    expect(pageTestBtn.innerHTML).not.toContain('bg-blue-600');
    expect(postTestBtn.dataset.hasQuiz).toBe('false');
    expect(postTestBtn.className).not.toContain('bg-blue-500/12');

    await act(async () => {
      setCachedQuiz(pageId, {
        feedback: SAMPLE_FEEDBACK,
        userAnswer: 'Odpowiedź',
        usedAudio: false,
        model: 'nvidia/nemotron-3.5-lightning-free',
      });
      setCachedQuiz(post.id, {
        feedback: SAMPLE_FEEDBACK,
        userAnswer: 'Odpowiedź',
        usedAudio: false,
        model: 'nvidia/nemotron-3.5-lightning-free',
      });
    });

    expect(pageTestBtn.dataset.hasQuiz).toBe('true');
    expect(pageTestBtn.innerHTML).toContain('bg-blue-600');
    expect(pageTestBtn.getAttribute('aria-label')).toBe(
      'Test — zobacz wynik ze strony'
    );
    expect(postTestBtn.dataset.hasQuiz).toBe('true');
    expect(postTestBtn.getAttribute('aria-label')).toBe('Test — zobacz wynik');
    expect(postTestBtn.className).toContain('bg-blue-500/12');
  });
});
