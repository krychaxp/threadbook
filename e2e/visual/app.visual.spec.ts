import { expect, test } from '@playwright/test';
import { VISUAL_BOOKS, prepareVisualPage, waitForStableUi } from './fixtures';

test.describe('Core visual smoke baselines', () => {
  test('populated library with streak card (dark)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      targetPath: '/#library',
    });

    await expect(
      page.getByRole('heading', { name: 'Sztuka skupionego czytania' })
    ).toBeVisible();
    await expect(page).toHaveScreenshot('library-populated-dark.png');
  });

  test('PDF original page reader (original colors)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      pdfPageColors: 'original',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });

    const firstCanvas = page.locator('article canvas.block').first();
    await expect(firstCanvas).toBeVisible();
    await page.waitForFunction(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        'article canvas.block'
      );
      return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
    });
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('reader-pdf-original.png');
  });

  test('local audiobook controls', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });

    await page.getByRole('button', { name: 'Słuchaj książki' }).click();
    const dialog = page.getByRole('dialog', { name: 'Słuchaj książki' });
    await expect(dialog).toBeVisible();
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('local-audiobook-modal.png');
  });
});
