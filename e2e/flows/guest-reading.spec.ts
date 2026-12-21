import { expect, test } from '@playwright/test';
import { getDeterministicPdfBytes } from '../visual/fixtures';

test('gość importuje PDF i po przeładowaniu wraca do zapisanej strony', async ({
  page,
  baseURL,
}) => {
  await page.route('**/*', (route) =>
    new URL(route.request().url()).origin === baseURL
      ? route.continue()
      : route.abort()
  );

  await page.goto('/#library');
  await expect(
    page.getByRole('heading', { name: 'Biblioteka jest pusta' })
  ).toBeVisible();
  await page.getByRole('button', { name: 'Dodaj książkę' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: 'Wybierz plik PDF / EPUB' }).click();
  await (
    await chooser
  ).setFiles({
    name: 'ksiazka-testowa.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(await getDeterministicPdfBytes()),
  });

  const pageNumber = page.getByLabel('Bieżąca strona');
  const readButton = page.getByRole('button', { name: 'Przeczytana strona' });
  await expect(pageNumber).toHaveText('Strona 1 z 2');
  await expect(page.locator('article canvas').first()).toBeVisible();
  const pageControls = page.getByRole('button', { name: 'Strony PDF' });
  await pageControls.click();
  await page.getByRole('button', { name: 'Idź stronę do przodu' }).click();
  await expect(pageNumber).toHaveText('Strona 2 z 2');
  await pageControls.click();

  await expect(readButton).toHaveAttribute('aria-pressed', 'false');
  await readButton.click();
  await expect(readButton).toHaveAttribute('aria-pressed', 'true');

  await page.reload();
  await expect(pageNumber).toHaveText('Strona 2 z 2');
  await expect(page.locator('article canvas').first()).toBeVisible();
  await expect(readButton).toHaveAttribute('aria-pressed', 'true');
});
