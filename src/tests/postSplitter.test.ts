import { describe, expect, it } from 'vitest';
import {
  splitChaptersIntoPosts,
  splitIntoSentences,
} from '../lib/postSplitter';
import type { ChapterContent } from '../types/book';

describe('postSplitter', () => {
  it('splits paragraphs into complete sentences without breaking on abbreviations or decimals', () => {
    const text =
      'Prof. Nowak oraz dr Kowalski sprawdzili np. wyniki z 2024 r. i wartość 3.14 w laboratorium. Następnego dnia ogłosili sukces! Czy to koniec badań? Niekoniecznie.';
    const sentences = splitIntoSentences(text);

    expect(sentences).toEqual([
      'Prof. Nowak oraz dr Kowalski sprawdzili np. wyniki z 2024 r. i wartość 3.14 w laboratorium.',
      'Następnego dnia ogłosili sukces!',
      'Czy to koniec badań?',
      'Niekoniecznie.',
    ]);
  });

  it('splits long chapters into 280-500 char posts strictly on sentence and paragraph boundaries', () => {
    const longParagraph = [
      'Pierwsze zdanie ma tutaj wystarczającą długość, aby pokazać naturalny rytm czytania w krótkim poście.',
      'Drugie zdanie rozwija myśl autora i dodaje trochę kontekstu historycznego o dawnych metodach druku.',
      'Trzecie zdanie wprowadza ciekawy przykład z życia codziennego współczesnego czytelnika na telefonie.',
      'Czwarte zdanie podsumowuje tę część rozważań i przechodzi płynnie do kolejnego wątku opowieści.',
      'Piąte zdanie otwiera zupełnie nowy temat związany ze skupieniem uwagi oraz higieną cyfrową.',
      'Szóste zdanie zwraca uwagę na komfort krótkich porcji tekstu podczas porannej podróży pociągiem.',
    ].join(' ');

    const chapters: ChapterContent[] = [
      {
        chapterTitle: 'Rozdział 1: Skupienie',
        chapterIndex: 0,
        paragraphs: [longParagraph],
      },
    ];

    const posts = splitChaptersIntoPosts(chapters, {
      minChars: 280,
      maxChars: 500,
    });

    expect(posts.length).toBeGreaterThanOrEqual(2);
    for (const post of posts) {
      expect(post.chapterTitle).toBe('Rozdział 1: Skupienie');
      expect(post.chapterIndex).toBe(0);
      expect(post.content.length).toBeLessThanOrEqual(500);
      // Every post must end at sentence-ending punctuation
      expect(post.content).toMatch(/[.!?…]$/);
    }

    // Rejoining all posts reproduces all original sentences without loss
    expect(posts.map((p) => p.content).join(' ')).toBe(longParagraph);
  });

  it('never breaks mid-sentence even if a single sentence exceeds 500 characters', () => {
    const giantSentence =
      'To jest wyjątkowo długie zdanie, które ' +
      'celowo przekracza pięćset znaków '.repeat(18).trim() +
      ' i kończy się dopiero tutaj.';

    const posts = splitChaptersIntoPosts([
      {
        chapterTitle: 'Długie zdanie',
        chapterIndex: 0,
        paragraphs: [giantSentence],
      },
    ]);

    expect(posts).toHaveLength(1);
    expect(posts[0].content).toBe(giantSentence);
  });

  it('preserves chapter metadata across multiple chapters and assigns sequential indices', () => {
    const chapters: ChapterContent[] = [
      {
        chapterTitle: 'Wstęp',
        chapterIndex: 0,
        paragraphs: [
          'Krótki akapit otwierający książkę i wprowadzający w główną tematykę.',
          'Drugi akapit wstępu wyjaśnia cel tej publikacji oraz sposób pracy z tekstem.',
        ],
      },
      {
        chapterTitle: 'Rozdział 2: Praktyka',
        chapterIndex: 1,
        paragraphs: [
          'Ten akapit należy już do drugiego rozdziału i nie powinien mieszać się ze wstępem.',
        ],
      },
    ];

    const posts = splitChaptersIntoPosts(chapters);
    expect(posts.length).toBe(2);
    expect(posts[0].index).toBe(0);
    expect(posts[0].chapterTitle).toBe('Wstęp');
    expect(posts[0].chapterIndex).toBe(0);
    expect(posts[1].index).toBe(1);
    expect(posts[1].chapterTitle).toBe('Rozdział 2: Praktyka');
    expect(posts[1].chapterIndex).toBe(1);
  });
});
