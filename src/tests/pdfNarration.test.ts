import { describe, expect, it } from 'vitest';
import { pdfLines, narrateSheet } from '../lib/pdfNarration';
import { playbackChunks, joinPageBoundary } from '../lib/localAudiobook';
import { polishSpeechText } from '../lib/wilgaSynthesis';

type Row = [
  text: string,
  x: number,
  y: number,
  width?: number,
  height?: number,
];
function page(rows: Row[]) {
  return pdfLines(
    {
      styles: {},
      lang: 'pl',
      items: rows.map(([str, x, y, width = 130, height = 12]) => ({
        str,
        transform: [height, 0, 0, height, x, 800 - y],
        width,
        height,
        hasEOL: true,
        dir: 'ltr',
        fontName: 'regular',
      })),
    },
    {
      width: 600,
      height: 800,
      userUnit: 1,
      convertToViewportPoint: (x, y) => [x, 800 - y],
    }
  );
}

describe('PDF narration', () => {
  it('reads down columns, preserving original text-layer indices across a spanning heading', () => {
    const sheet = page([
      ['Tytuł', 40, 100, 510, 18],
      ['Lewa.', 40, 136],
      [' ', 180, 136],
      ['Prawa.', 320, 136],
      ['Dalej.', 40, 152],
      ['Koniec.', 320, 152],
      ['Drugi tytuł', 40, 203, 510, 18],
      ['Nowy akapit.', 40, 235, 510],
    ]);
    const { text, runs } = narrateSheet(sheet, []);
    expect(runs.map((r) => r.index)).toEqual([0, 1, 4, 3, 5, 6, 7]);
    expect(runs.map((r) => text.slice(r.start, r.end))).toEqual([
      'Tytuł',
      'Lewa.',
      'Dalej.',
      'Prawa.',
      'Koniec.',
      'Drugi tytuł',
      'Nowy akapit.',
    ]);
  });
  it('keeps three columns in order even when their baselines differ', () => {
    const sheet = page([
      ['A', 30, 100],
      ['B', 220, 103],
      ['C', 415, 104],
      ['a', 30, 116],
      ['b', 220, 119],
      ['c', 415, 120],
    ]);
    expect(narrateSheet(sheet, []).text.replace(/\s/gu, '')).toBe('AaBbCc');
  });
  it('removes running headers, alternating footers and page numbers only at page edges', () => {
    const sheet = page([
      ['Autorka', 30, 35],
      ['Rozdział 2', 30, 74],
      ['1945', 30, 100],
      ['Strona 42', 30, 750],
      ['Tytuł powieści', 330, 750],
    ]);
    const other = page([
      ['Autorka', 30, 35],
      ['Rozdział 1', 30, 74],
      ['1945', 30, 100],
      ['Strona 40', 30, 750],
      ['Tytuł powieści', 330, 750],
    ]);
    expect(narrateSheet(sheet, [other]).text).toBe('Rozdział 2\n\n\n1945');
    expect(narrateSheet(page([['23', 285, 780]]), []).text).toBe('');
  });
  it('separates headings and paragraphs and keeps sentence offsets after dehyphenation', () => {
    const text = 'Początek\n\n\nTo pierw-\nszy raz. Potem cisza.\n\nKoniec.';
    const chunks = playbackChunks(text, 1);
    expect(chunks.map((c) => [c.text, c.pauseMs])).toEqual([
      ['Początek', 180],
      ['To pierwszy raz.', undefined],
      ['Potem cisza.', 310],
      ['Koniec.', undefined],
    ]);
    expect(text.slice(chunks[1].start, chunks[1].end)).toBe(
      'To pierw-\nszy raz.'
    );
  });
  it('signals continuity and carries a split word to the next page', () => {
    const [tail] = playbackChunks('Wyszliśmy z prze-', 1);
    const prefix = joinPageBoundary(tail, 'wodnikiem.');
    expect(tail).toMatchObject({ text: 'Wyszliśmy z', continues: true });
    expect(prefix + 'wodnikiem.').toBe('przewodnikiem.');
  });
  it('prepares dates and abbreviations for Polish without changing prices or times', () => {
    const source =
      'Np. 21/03/2026 roku o godz. 8:15 zapłacę 1 223,50 zł. Potem wrócę.';
    const chunks = playbackChunks(source, 1);
    expect(chunks.map((c) => polishSpeechText(c.text))).toEqual([
      'Np. 21.03.2026 o godz. 8:15 zapłacę 1223,50 zł.',
      'Potem wrócę.',
    ]);
    expect(polishSpeechText('Dziś jest 30.12.2024 roku.')).toBe(
      'Dziś jest 30.12.2024.'
    );
    expect(polishSpeechText('ok. godz. 14:30')).toBe('około godziny 14:30');
    expect(polishSpeechText('31.02.2026')).toBe('31.02.2026');
  });
});
