import type { ChapterContent, RawPostDraft } from '../types/book';

export interface SplitOptions {
  minChars?: number;
  maxChars?: number;
}

const ABBREVIATIONS = new Set([
  'np',
  'tzn',
  'itd',
  'itp',
  'prof',
  'dr',
  'hab',
  'inż',
  'mgr',
  'lic',
  'ul',
  'al',
  'os',
  'pl',
  'r',
  'w',
  'ok',
  'tj',
  'ts',
  'nr',
  'str',
  'rozdz',
  'tzw',
  'wg',
  'zm',
  'ur',
  'godz',
  'tys',
  'mln',
  'mld',
  'art',
  'ust',
  'pkt',
  'poz',
  'im',
  'św',
  'bł',
  'ks',
  'gen',
  'płk',
  'kpt',
  'por',
  'eg',
  'ie',
  'etc',
  'vs',
  'mr',
  'mrs',
  'ms',
  'st',
  'vol',
  'fig',
  'no',
]);

const MULTI_PART_ABBREV_RE = /(?:m\.in|e\.g|i\.e|n\.e|p\.n\.e|d\.c|a\.d)$/i;

/**
 * Split a paragraph into complete sentences without breaking on common abbreviations,
 * decimals, or initials.
 */
export function splitIntoSentences(paragraph: string): string[] {
  const text = paragraph.replace(/\s+/g, ' ').trim();
  if (!text) return [];

  const sentences: string[] = [];
  let start = 0;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch !== '.' && ch !== '!' && ch !== '?' && ch !== '…') {
      continue;
    }

    // Consume consecutive punctuation (e.g., "...", "?!", "...")
    let end = i;
    while (
      end + 1 < text.length &&
      (text[end + 1] === '.' || text[end + 1] === '!' || text[end + 1] === '?')
    ) {
      end++;
    }

    // Consume closing quotes or brackets after sentence punctuation
    while (
      end + 1 < text.length &&
      ['"', '”', '»', '’', "'", ')', ']'].includes(text[end + 1])
    ) {
      end++;
    }

    // Check if there's whitespace after the punctuation+closers; if not, it's mid-token (e.g., decimal 3.14 or URL)
    if (end + 1 >= text.length) {
      i = end;
      continue;
    }

    if (!/\s/.test(text[end + 1])) {
      i = end;
      continue;
    }

    // Skip whitespace to inspect the start of the potential next sentence
    let nextIdx = end + 1;
    while (nextIdx < text.length && /\s/.test(text[nextIdx])) {
      nextIdx++;
    }
    if (nextIdx >= text.length) {
      i = end;
      continue;
    }

    const nextChar = text[nextIdx];
    // allow-em-dash
    const looksLikeSentenceStart = /^[\p{Lu}\d„"«([—–-]/u.test(nextChar);
    if (!looksLikeSentenceStart) {
      i = end;
      continue;
    }

    // If punctuation was a single period, check for abbreviations or initials
    if (ch === '.' && end === i) {
      const before = text.slice(start, i);
      const tokenMatch = before.match(/([\p{L}]+)$/u);
      const word = tokenMatch ? tokenMatch[1] : '';

      if (MULTI_PART_ABBREV_RE.test(before + '.')) {
        i = end;
        continue;
      }

      // Single-letter initial (e.g. "J. Kowalski") or known abbreviation
      if (word.length === 1 && /^\p{Lu}$/u.test(word)) {
        i = end;
        continue;
      }

      if (word && ABBREVIATIONS.has(word.toLowerCase())) {
        // Exception: abbreviations like "itd.", "itp.", "r." can end a sentence if followed by clear uppercase start?
        // Wait: "itp. Kolejny krok..." vs "np. Jabłko". Safe rule: keep non-sentence-terminal abbrevs attached,
        // and only break on "itd."/"itp."/"r." if next char is an uppercase letter AND not a proper name?
        // Keeping all listed abbreviations attached avoids false mid-sentence breaks!
        i = end;
        continue;
      }
    }

    const slice = text.slice(start, end + 1).trim();
    if (slice) {
      sentences.push(slice);
    }
    start = nextIdx;
    i = nextIdx - 1;
  }

  const tail = text.slice(start).trim();
  if (tail) {
    sentences.push(tail);
  }

  return sentences;
}

/**
 * Split chapters of cleaned paragraphs into Threads/X-style posts (~280-500 chars),
 * breaking only at paragraph and sentence boundaries (never mid-sentence).
 */
export function splitChaptersIntoPosts(
  chapters: ChapterContent[],
  options: SplitOptions = {}
): RawPostDraft[] {
  const minChars = options.minChars ?? 280;
  const maxChars = options.maxChars ?? 500;

  const allPosts: RawPostDraft[] = [];

  for (const chapter of chapters) {
    const chapterPosts: string[] = [];
    let buffer = '';

    const flushBuffer = () => {
      const trimmed = buffer.trim();
      if (trimmed) {
        chapterPosts.push(trimmed);
      }
      buffer = '';
    };

    for (const rawPara of chapter.paragraphs) {
      const para = rawPara.replace(/\s+/g, ' ').trim();
      if (!para) continue;

      if (para.length <= maxChars) {
        if (!buffer) {
          buffer = para;
          continue;
        }

        const combined = `${buffer}\n\n${para}`;
        if (combined.length <= maxChars) {
          buffer = combined;
          continue;
        }

        if (buffer.length >= minChars) {
          flushBuffer();
          buffer = para;
          continue;
        }

        // Buffer is < minChars and adding whole para exceeds maxChars.
        // If buffer is reasonably substantial (>= 140), keep paragraph intact as its own post.
        // Otherwise (short lead-in/heading), pack sentences from para into buffer up to maxChars.
        if (buffer.length >= 140) {
          flushBuffer();
          buffer = para;
          continue;
        }

        const sentences = splitIntoSentences(para);
        let usedPrefix = false;
        let idx = 0;
        while (idx < sentences.length) {
          const s = sentences[idx];
          const sep = usedPrefix ? ' ' : '\n\n';
          const candidate = `${buffer}${sep}${s}`;
          if (candidate.length <= maxChars) {
            buffer = candidate;
            usedPrefix = true;
            idx++;
          } else {
            break;
          }
        }
        flushBuffer();
        const remaining = sentences.slice(idx).join(' ').trim();
        if (remaining) {
          buffer = remaining;
        }
      } else {
        // Paragraph > maxChars: split by sentence boundaries
        const sentences = splitIntoSentences(para);

        if (buffer) {
          // If buffer is very short (< 140), pull initial sentences into it; otherwise flush first
          if (buffer.length < 140) {
            let usedPrefix = false;
            while (sentences.length > 0) {
              const sep = usedPrefix ? ' ' : '\n\n';
              const candidate = `${buffer}${sep}${sentences[0]}`;
              if (candidate.length <= maxChars) {
                buffer = candidate;
                usedPrefix = true;
                sentences.shift();
              } else {
                break;
              }
            }
          }
          flushBuffer();
        }

        for (const sentence of sentences) {
          if (!buffer) {
            if (sentence.length > maxChars) {
              // Single sentence exceeds maxChars: keep intact, never split mid-sentence
              chapterPosts.push(sentence);
            } else {
              buffer = sentence;
            }
            continue;
          }

          const candidate = `${buffer} ${sentence}`;
          if (candidate.length <= maxChars) {
            buffer = candidate;
          } else {
            flushBuffer();
            if (sentence.length > maxChars) {
              chapterPosts.push(sentence);
            } else {
              buffer = sentence;
            }
          }
        }
      }
    }

    flushBuffer();

    // Avoid tiny trailing orphan if it merges cleanly with previous post within maxChars
    if (chapterPosts.length >= 2) {
      const last = chapterPosts[chapterPosts.length - 1];
      const prev = chapterPosts[chapterPosts.length - 2];
      if (last.length < 90 && prev.length + 2 + last.length <= maxChars) {
        chapterPosts[chapterPosts.length - 2] = `${prev}\n\n${last}`;
        chapterPosts.pop();
      }
    }

    for (const content of chapterPosts) {
      allPosts.push({
        index: allPosts.length,
        content,
        chapterTitle: chapter.chapterTitle,
        chapterIndex: chapter.chapterIndex,
      });
    }
  }

  return allPosts;
}
