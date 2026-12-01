import { describe, expect, it, vi } from 'vitest';
import { audiobookChunks, bufferAudiobook } from '../lib/localAudiobook';

describe('local audiobook', () => {
  it('buffers three clips ahead in order and stops prefetching after cancellation', async () => {
    const controller = new AbortController();
    let position = 0;
    const read = vi.fn(async () => ++position);
    const clips = bufferAudiobook(read, controller.signal);
    await expect(clips.next()).resolves.toMatchObject({ value: 1 });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(4));
    await expect(clips.next()).resolves.toMatchObject({ value: 2 });
    await vi.waitFor(() => expect(read).toHaveBeenCalledTimes(5));
    controller.abort();
    await expect(clips.next()).rejects.toMatchObject({ name: 'AbortError' });
    expect(read).toHaveBeenCalledTimes(5);
  });
  it('keeps book order and skips pages without text', async () => {
    const sections = [
      'Pomijamy.',
      'To pierw-\nsze zdanie. Drugie.',
      '—',
      'Koniec książki.',
    ];
    const readText = vi.fn((position: number) => sections[position - 1]);
    const controller = new AbortController();
    const output = await Array.fromAsync(
      audiobookChunks(2, 4, readText, controller.signal)
    );
    expect(
      output.map(({ text, position, isLastInPosition }) => ({
        text,
        position,
        isLastInPosition,
      }))
    ).toEqual([
      { text: 'To pierwsze zdanie.', position: 2, isLastInPosition: false },
      { text: 'Drugie.', position: 2, isLastInPosition: true },
      { text: 'Koniec książki.', position: 4, isLastInPosition: true },
    ]);
    expect(
      output.map(({ start, end, position }) =>
        sections[position - 1].slice(start, end)
      )
    ).toEqual(['To pierw-\nsze zdanie.', 'Drugie.', 'Koniec książki.']);
    expect(readText.mock.calls).toEqual([[2], [3], [4]]);
  });

  it('splits long text without dropping words or punctuation', async () => {
    const text = `Co ${'długie słowo '.repeat(90)}znaczy?`;
    const chunks = await Array.fromAsync(
      audiobookChunks(1, 1, () => text, new AbortController().signal)
    );
    const parts = chunks.map((chunk) => chunk.text);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts.every((part) => part.length <= 320)).toBe(true);
    expect(parts.join(' ')).toBe(text);
  });

  it('highlights successive occurrences using their own source offsets', async () => {
    const text = '  Tutaj.\n\nTutaj.';
    const chunks = await Array.fromAsync(
      audiobookChunks(1, 1, () => text, new AbortController().signal)
    );
    expect(chunks).toEqual([
      {
        position: 1,
        text: 'Tutaj.',
        start: 2,
        end: 8,
        isLastInPosition: false,
      },
      {
        position: 1,
        text: 'Tutaj.',
        start: 10,
        end: 16,
        isLastInPosition: true,
      },
    ]);
  });

  it('stops reading new pages after cancellation', async () => {
    const readText = vi.fn(() => 'Tekst strony.');
    const controller = new AbortController();
    const chunks = audiobookChunks(1, 3, readText, controller.signal);
    await chunks.next();
    controller.abort();
    await expect(chunks.next()).rejects.toMatchObject({ name: 'AbortError' });
    expect(readText).toHaveBeenCalledTimes(1);
  });
});
