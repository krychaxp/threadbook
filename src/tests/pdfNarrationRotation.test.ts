// @vitest-environment node
import { degrees, PDFDocument } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { expect, it } from 'vitest';
import { readPdfNarration } from '../lib/pdfNarration';

it.each([0, 90, 180, 270])(
  'reads upright columns and omits the footer on a PDF rotated by %i degrees',
  async (rotation) => {
    const source = await PDFDocument.create();
    const page = source.addPage([600, 800]);
    page.setRotation(degrees(rotation));
    function draw(text: string, left: number, top: number) {
      // Place upright text at a fixed visual position in each page orientation.
      const [x, y] = [
        [left, 800 - top],
        [top, left],
        [600 - left, top],
        [600 - top, 800 - left],
      ][rotation / 90];
      page.drawText(text, { x, y, size: 12, rotate: degrees(rotation) });
    }
    draw('Lewa.', 40, 100);
    draw('Prawa.', 320, 100);
    draw('Dalej.', 40, 120);
    draw('Koniec.', 320, 120);
    draw('12', 260, rotation % 180 ? 580 : 780);
    const task = getDocument({
      data: await source.save(),
      useSystemFonts: true,
    });
    try {
      const { text, runs } = await readPdfNarration(await task.promise, 1);
      expect(runs.map((run) => text.slice(run.start, run.end))).toEqual([
        'Lewa.',
        'Dalej.',
        'Prawa.',
        'Koniec.',
      ]);
    } finally {
      await task.destroy();
    }
  }
);
