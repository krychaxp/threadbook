import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { expect, type Page, test } from '@playwright/test';
import { WILGA_CACHE, wilgaAssets } from '../../src/lib/wilgaAssets';
import { VISUAL_BOOKS, prepareVisualPage } from '../visual/fixtures';

async function reloadWithCachedVoice(page: Page) {
  await page.evaluate(
    async ({ name, urls }) => {
      const cache = await caches.open(name);
      for (const url of urls) await cache.put(url, new Response('fixture'));
    },
    {
      name: WILGA_CACHE,
      urls: Object.values(wilgaAssets(new URL(page.url()).origin)),
    }
  );
  await page.reload({ waitUntil: 'domcontentloaded' });
}

test.describe('Reader interactive flows', () => {
  test('EPUB reader enables fragment and full-book playback with a cached voice', async ({
    page,
  }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'light',
      lastOpenedBookId: VISUAL_BOOKS.epubId,
      targetPath: `/#book=${VISUAL_BOOKS.epubId}`,
    });

    await expect(
      page.getByText('Rozdział 1: Rytm uwagi').first()
    ).toBeVisible();
    await reloadWithCachedVoice(page);
    await page.getByRole('button', { name: 'Słuchaj książki' }).click();
    const player = page.getByRole('dialog', { name: 'Słuchaj książki' });
    await expect(
      player.getByRole('button', { name: 'Przeczytaj ten fragment' })
    ).toBeEnabled();
    await expect(
      player.getByRole('button', {
        name: 'Słuchaj całej książki (od początku)',
        exact: true,
      })
    ).toBeEnabled();
    await player.getByRole('button', { name: 'Zamknij odtwarzacz' }).click();
    await expect(player).not.toBeVisible();
  });

  test('local audiobook plays with the page visible and controls in the reader', async ({
    baseURL,
    isMobile,
    page,
  }) => {
    if (!baseURL) throw new Error('Expected the visual server URL');
    const wilga = wilgaAssets(baseURL);
    await page.addInitScript(
      ({ cacheName, wilga }) => {
        const sampleRate = 8000;
        const audio = new Uint8Array(44 + sampleRate * 2 * 15);
        const header = new DataView(audio.buffer);
        const encoder = new TextEncoder();
        audio.set(encoder.encode('RIFF'), 0);
        audio.set(encoder.encode('WAVEfmt '), 8);
        audio.set(encoder.encode('data'), 36);
        header.setUint32(4, audio.length - 8, true);
        header.setUint32(16, 16, true);
        header.setUint16(20, 1, true);
        header.setUint16(22, 1, true);
        header.setUint32(24, sampleRate, true);
        header.setUint32(28, sampleRate * 2, true);
        header.setUint16(32, 2, true);
        header.setUint16(34, 16, true);
        header.setUint32(40, audio.length - 44, true);
        const wav = new Blob([audio], { type: 'audio/wav' });

        let finishCurrentClip: (() => void) | undefined;
        document.addEventListener('test:finish-audiobook-clip', () => {
          finishCurrentClip?.();
        });

        const play = HTMLMediaElement.prototype.play;
        const rateWatched = new WeakSet<HTMLAudioElement>();
        HTMLMediaElement.prototype.play = function () {
          if (this instanceof HTMLAudioElement) {
            finishCurrentClip = () => {
              if (!this.paused && Number.isFinite(this.duration)) {
                this.currentTime = this.duration;
              }
            };
            document.documentElement.dataset.testAudioSource = this.src;
            document.documentElement.dataset.testAudioRate = String(
              this.playbackRate
            );
            if (!rateWatched.has(this)) {
              rateWatched.add(this);
              this.addEventListener('ratechange', () => {
                document.documentElement.dataset.testAudioRate = String(
                  this.playbackRate
                );
              });
            }
          }
          return play.call(this);
        };

        const postMessage = Worker.prototype.postMessage;
        Worker.prototype.postMessage = function (
          ...args: [unknown, (Transferable[] | StructuredSerializeOptions)?]
        ) {
          const [message] = args;
          if (typeof message === 'object' && message && 'type' in message) {
            if (message.type === 'speech' && 'voice' in message) {
              document.documentElement.dataset.testAudioVoice = String(
                message.voice
              );
              this.dispatchEvent(
                new MessageEvent('message', { data: { audio: wav } })
              );
              return;
            }
            if (message.type === 'prepare') {
              void caches.open(cacheName).then(async (cache) => {
                await cache.put(wilga.model, new Response('fixture'));
                this.dispatchEvent(
                  new MessageEvent('message', { data: { ready: true } })
                );
              });
              return;
            }
          }
          Reflect.apply(postMessage, this, args);
        };
      },
      { cacheName: WILGA_CACHE, wilga }
    );
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });
    await reloadWithCachedVoice(page);

    const controls = page.getByRole('group', { name: 'Odtwarzacz audiobooka' });
    const start = controls.getByRole('button', {
      name: 'Przeczytaj tę stronę',
    });
    const pause = controls.getByRole('button', { name: 'Pauza' });
    const stop = controls.getByRole('button', { name: 'Zatrzymaj' });
    const dialog = page.getByRole('dialog', { name: 'Słuchaj książki' });
    await expect(start).toBeEnabled();
    await expect(stop).toBeDisabled();
    await controls.getByRole('button', { name: 'Słuchaj książki' }).click();
    await dialog.getByRole('button', { name: 'Przeczytaj tę stronę' }).click();
    await expect(dialog).not.toBeVisible();
    await expect(pause).toBeEnabled();
    await expect(
      page.locator('[data-reader-page] canvas').first()
    ).toBeVisible();
    const highlight = page.locator('[data-audiobook-highlight]').first();
    await expect(highlight).toBeVisible();
    const scrubber = page.getByRole('slider', {
      name: 'Postęp lektora na stronie',
    });
    await expect(scrubber).toBeVisible();

    // Scrubbing the Reels-style bottom bar moves highlight & playback position across the page.
    const initialHighlightBox = (await highlight.boundingBox())!;
    const scrubberBox = (await scrubber.boundingBox())!;
    const scrubY = Math.round(scrubberBox.y + scrubberBox.height / 2);
    const scrubNearEndX = Math.round(scrubberBox.x + scrubberBox.width * 0.85);
    const scrubStartX = Math.round(scrubberBox.x + 4);
    await page.mouse.move(scrubNearEndX, scrubY);
    await page.mouse.down();
    await expect(scrubber).toHaveAttribute('data-scrubbing', 'true');
    await page.mouse.up();
    await expect(scrubber).toHaveAttribute('data-scrubbing', 'false');
    await expect(async () => {
      const value = Number(await scrubber.inputValue());
      expect(value).toBeGreaterThanOrEqual(75);
      const nextBox = await highlight.boundingBox();
      expect(nextBox?.y ?? 0).toBeGreaterThan(initialHighlightBox.y);
    }).toPass({ timeout: 5_000 });
    await page.mouse.move(scrubStartX, scrubY);
    await page.mouse.down();
    await page.mouse.up();
    await expect(async () => {
      const value = Number(await scrubber.inputValue());
      expect(value).toBeLessThanOrEqual(10);
    }).toPass({ timeout: 5_000 });

    // A tap on text seeks to that sentence, including after a reload.
    const sentence = page
      .locator('.pdf-audiobook-text-layer span')
      .filter({ hasText: 'Zakladki oraz notatki' });
    if (isMobile) await sentence.tap();
    else await sentence.click();
    await expect
      .poll(async () => Number(await scrubber.inputValue()))
      .toBeGreaterThan(50);
    const sentenceY = (await highlight.boundingBox())!.y;
    expect(sentenceY).toBeGreaterThan(initialHighlightBox.y);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await controls.getByRole('button', { name: 'Kontynuuj odsłuch' }).click();
    await expect(highlight).toBeVisible();
    await expect
      .poll(async () => (await highlight.boundingBox())?.y)
      .toBeCloseTo(sentenceY, 0);

    // Changing pages manually follows the settled page in either direction.
    await page.locator('article[data-page-number="2"] canvas').hover();
    await page.mouse.wheel(0, -500);
    await expect(pause).toHaveAccessibleDescription('Strona 1 z 2');
    await expect(
      page
        .locator('article[data-page-number="1"] [data-audiobook-highlight]')
        .first()
    ).toBeVisible();
    await page.locator('article[data-page-number="1"]').focus();
    await page.keyboard.press('PageDown');
    await expect(pause).toHaveAccessibleDescription('Strona 2 z 2');
    await expect(highlight).toBeVisible();

    // Holding the right side of the page boosts playback to 2x and restores rate on release.
    const readerPage = page.locator(
      'article[data-page-number="2"] [data-reader-page]'
    );
    const pageBox = (await readerPage.boundingBox())!;
    const rightHoldX = Math.round(pageBox.x + pageBox.width * 0.85);
    const rightHoldY = Math.round(pageBox.y + pageBox.height * 0.5);
    await page.mouse.move(rightHoldX, rightHoldY);
    await page.mouse.down();
    await expect(page.locator('[data-audiobook-boost]')).toHaveText('2×');
    await expect(page.locator('html')).toHaveAttribute(
      'data-test-audio-rate',
      '2'
    );
    await page.mouse.up();
    await expect(page.locator('[data-audiobook-boost]')).toHaveCount(0);
    await expect(page.locator('html')).toHaveAttribute(
      'data-test-audio-rate',
      '1'
    );

    if (isMobile) {
      const touch = await page.context().newCDPSession(page);
      const scroller = page.locator('[data-scroll-direction]');
      const readScrollTop = () => scroller.evaluate((node) => node.scrollTop);
      const startScrollTop = await readScrollTop();
      const touchPoint = { x: rightHoldX, y: rightHoldY };
      const touchStart = () =>
        touch.send('Input.dispatchTouchEvent', {
          type: 'touchStart',
          touchPoints: [touchPoint],
        });
      const touchMoveDown = (distance: number) =>
        touch.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ ...touchPoint, y: touchPoint.y + distance }],
        });
      const touchEnd = () =>
        touch.send('Input.dispatchTouchEvent', {
          type: 'touchEnd',
          touchPoints: [],
        });
      try {
        await touchStart();
        await expect(page.locator('[data-audiobook-boost]')).toContainText(
          'Przesuń w dół, by zablokować'
        );
        for (const distance of [25, 55, 85]) {
          await touchMoveDown(distance);
        }
        await touchEnd();
        const unlock = page.getByRole('button', {
          name: 'Odblokuj przyspieszenie 2×',
        });
        await expect(unlock).toBeVisible();
        expect(await readScrollTop()).toBe(startScrollTop);
        await expect(page.locator('html')).toHaveAttribute(
          'data-test-audio-rate',
          '2'
        );
        await pause.click();
        await controls
          .getByRole('button', { name: 'Wznów odtwarzanie' })
          .click();
        await expect(page.locator('html')).toHaveAttribute(
          'data-test-audio-rate',
          '2'
        );
        await unlock.click();
        await expect(unlock).toHaveCount(0);
        await expect(page.locator('html')).toHaveAttribute(
          'data-test-audio-rate',
          '1'
        );

        await touchStart();
        await touchMoveDown(35);
        await touchMoveDown(100);
        await expect.poll(readScrollTop).toBeLessThan(startScrollTop);
        await touchEnd();
        await expect(page.locator('[data-audiobook-boost]')).toHaveCount(0);
        const pageStepper = page.getByRole('button', { name: 'Strony PDF' });
        const pageSlider = page.getByRole('slider', {
          name: 'Przewijaj strony PDF',
        });
        await pageStepper.click();
        await pageSlider.press('Home');
        await expect(page.getByLabel('Bieżąca strona')).toHaveText(
          'Strona 1 z 2'
        );
        await pageSlider.press('End');
        await pageStepper.click();
        await expect.poll(readScrollTop).toBe(startScrollTop);
      } finally {
        await touch.detach();
      }
    }

    const rate = controls.getByRole('combobox', { name: 'Tempo czytania' });
    await rate.selectOption('3');
    await expect(page.locator('html')).toHaveAttribute(
      'data-test-audio-rate',
      '3'
    );
    await pause.click();
    const resume = controls.getByRole('button', { name: 'Wznów odtwarzanie' });
    await resume.click();
    await expect(pause).toBeEnabled();
    await stop.click();
    await expect(highlight).toHaveCount(0);
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(rate).toHaveValue('3');

    const firstPage = page.locator('article[data-page-number="1"]');
    const secondPage = page.locator('article[data-page-number="2"]');
    const listenFromHere = dialog.getByRole('button', {
      name: 'Słuchaj od tej strony do końca',
    });
    await controls.getByRole('button', { name: 'Słuchaj książki' }).click();
    await dialog
      .getByRole('button', {
        name: 'Słuchaj całej książki (od początku)',
        exact: true,
      })
      .click();
    await expect(pause).toHaveAccessibleDescription('Strona 1 z 2');
    await expect(firstPage).toBeInViewport({ ratio: 0.9 });
    await page.getByRole('button', { name: 'Przeczytana strona' }).click();
    await expect(firstPage).toHaveAttribute('data-is-read', 'false');
    await stop.click();

    await controls.getByRole('button', { name: 'Słuchaj książki' }).click();
    await listenFromHere.click();
    await expect(pause).toHaveAccessibleDescription('Strona 1 z 2');
    const html = page.locator('html');
    const firstClip = await html.getAttribute('data-test-audio-source');
    if (!firstClip) throw new Error('Expected the first audiobook clip');
    await page.evaluate(() => {
      document.dispatchEvent(new Event('test:finish-audiobook-clip'));
    });
    await expect(html).not.toHaveAttribute('data-test-audio-source', firstClip);
    await expect(pause).toHaveAccessibleDescription('Strona 1 z 2');
    const finishPage = async (number: number) => {
      await expect(async () => {
        await page.evaluate((position) => {
          if (
            document.querySelector(
              `article[data-page-number="${position}"] [data-audiobook-highlight]`
            )
          ) {
            document.dispatchEvent(new Event('test:finish-audiobook-clip'));
          }
        }, number);
        await expect(
          page.locator(`article[data-page-number="${number}"]`)
        ).toHaveAttribute('data-is-read', 'true', { timeout: 150 });
      }).toPass({ timeout: 10_000, intervals: [100] });
    };
    await finishPage(1);
    await expect(pause).toHaveAccessibleDescription('Strona 2 z 2');
    await expect(secondPage).toBeInViewport({ ratio: 0.9 });
    await finishPage(2);
    await expect(stop).toBeDisabled();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(firstPage).toHaveAttribute('data-is-read', 'true');
    await expect(secondPage).toHaveAttribute('data-is-read', 'true');
    await expect(secondPage).toBeInViewport({ ratio: 0.9 });

    const openAudiobook = controls.getByRole('button', {
      name: 'Słuchaj książki',
    });
    const tomaszVoice = dialog.getByRole('radio', {
      name: 'Tomasz Męski · baryton',
    });
    const dorotaVoice = dialog.getByRole('radio', {
      name: 'Dorota Żeński · dojrzały',
    });
    await openAudiobook.click();
    await expect(dorotaVoice).toBeChecked();
    await tomaszVoice.check();
    await dialog.getByRole('button', { name: 'Przeczytaj tę stronę' }).click();
    await expect(pause).toBeEnabled();
    await expect(html).toHaveAttribute('data-test-audio-voice', 'tomasz');
    await stop.click();
  });

  test('local audiobook streams download progress across modal close and cleans up on cancel', async ({
    page,
  }) => {
    await prepareVisualPage(page, {
      populated: true,
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });

    const origin = new URL(page.url()).origin;
    const assets = wilgaAssets(origin);
    await page.evaluate(
      async ({ name, urls }) => {
        const cache = await caches.open(name);
        for (const url of urls) await cache.put(url, new Response('{}'));
      },
      {
        name: WILGA_CACHE,
        urls: [assets.config, assets.frontend, assets.runtime],
      }
    );

    const chunk = Buffer.alloc(750_000);
    let transfer: ServerResponse | undefined;
    const server = createServer((_, response) => {
      transfer = response;
      response.writeHead(200, { 'Access-Control-Allow-Origin': '*' });
      response.write(chunk);
    }).listen(0, '127.0.0.1');

    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string')
        throw new Error('Expected an HTTP port');
      await page.route(assets.model, (route) =>
        route.fulfill({
          status: 302,
          headers: {
            'Access-Control-Allow-Origin': '*',
            location: `http://127.0.0.1:${address.port}/model`,
          },
        })
      );

      const playerButton = page.getByRole('button', {
        name: 'Słuchaj książki',
      });
      await playerButton.click();
      const dialog = page.getByRole('dialog', { name: 'Słuchaj książki' });
      await dialog
        .getByRole('radio', { name: 'Tomasz Męski · baryton' })
        .check();
      const download = dialog.getByRole('button', {
        name: /Pobierz lektora Wilga/,
      });
      await download.click();
      const progress = dialog.getByRole('progressbar', {
        name: 'Pobieranie lektora Wilga',
      });
      await expect(progress).toHaveJSProperty('value', chunk.length);

      await dialog.getByRole('button', { name: 'Zamknij odtwarzacz' }).click();
      await expect(dialog).not.toBeVisible();
      await expect(playerButton).toContainText('%');
      const initialPercent = Number(
        (await playerButton.textContent())?.match(/(\d+)%/)?.[1] ?? 0
      );
      expect(initialPercent).toBeGreaterThan(0);

      transfer?.write(chunk);
      await expect
        .poll(async () =>
          Number((await playerButton.textContent())?.match(/(\d+)%/)?.[1] ?? 0)
        )
        .toBeGreaterThan(initialPercent);

      await playerButton.click();
      await expect(progress).toHaveJSProperty('value', 2 * chunk.length);

      await dialog.getByRole('button', { name: 'Anuluj pobieranie' }).click();
      await expect(download).toBeEnabled();
      await dialog.getByRole('button', { name: 'Zamknij odtwarzacz' }).click();
      await expect(playerButton).not.toContainText('%');
      await page.reload({ waitUntil: 'domcontentloaded' });
      await playerButton.click();
      await expect(
        dialog.getByRole('radio', { name: 'Tomasz Męski · baryton' })
      ).toBeChecked();
      await expect(download).toBeEnabled();
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('PDF page stepper vertical slider drags between pages', async ({
    page,
  }, testInfo) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      pdfPageColors: 'original',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });

    await expect(page.locator('article canvas.block').first()).toBeVisible();
    await page.getByRole('button', { name: 'Strony PDF' }).click();
    const slider = page.getByRole('slider', { name: 'Przewijaj strony PDF' });
    await expect(slider).toBeVisible();

    await slider.press('Home');
    await expect(page.getByLabel('Bieżąca strona')).toHaveText('Strona 1 z 2');

    const sliderBounds = (await slider.boundingBox())!;
    const x = Math.round(sliderBounds.x + sliderBounds.width / 2);
    const top = Math.round(sliderBounds.y + 8);
    const bottom = Math.round(sliderBounds.y + sliderBounds.height - 8);
    if (testInfo.project.name === 'mobile') {
      const touch = await page.context().newCDPSession(page);
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x, y: top }],
      });
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x, y: bottom }],
      });
      await touch.send('Input.dispatchTouchEvent', {
        type: 'touchEnd',
        touchPoints: [],
      });
      await touch.detach();
    } else {
      await page.mouse.move(x, top);
      await page.mouse.down();
      await page.mouse.move(x, bottom, { steps: 5 });
      await page.mouse.up();
    }
    await expect(page.getByLabel('Bieżąca strona')).toHaveText('Strona 2 z 2');
  });
});
