import { once } from 'node:events';
import { createServer, type ServerResponse } from 'node:http';
import { expect, test } from '@playwright/test';
import { WILGA_CACHE, wilgaAssets } from '../../src/lib/wilgaAssets';
import { VISUAL_BOOKS, prepareVisualPage, waitForStableUi } from './fixtures';

test.describe('Library views', () => {
  test('empty library (dark)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: false,
      theme: 'dark',
      targetPath: '/#library',
    });

    await expect(
      page.getByRole('heading', { name: 'Biblioteka jest pusta' })
    ).toBeVisible();
    await expect(page).toHaveScreenshot('library-empty-dark.png');
  });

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

  test('populated library with streak card (light)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'light',
      targetPath: '/#library',
    });

    await expect(
      page.getByRole('heading', { name: 'Sztuka skupionego czytania' })
    ).toBeVisible();
    await expect(page).toHaveScreenshot('library-populated-light.png');
  });

  test('add book modal (dark)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      targetPath: '/#library',
    });

    await page.getByRole('button', { name: 'Dodaj książkę' }).click();
    await expect(
      page.getByRole('heading', { name: 'Dodaj książkę' })
    ).toBeVisible();
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('modal-add-book-dark.png');
  });
});

test.describe('Reader views', () => {
  test('EPUB feed reader (dark)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      lastOpenedBookId: VISUAL_BOOKS.epubId,
      targetPath: `/#book=${VISUAL_BOOKS.epubId}`,
    });

    await expect(
      page.getByText('Rozdział 1: Rytm uwagi').first()
    ).toBeVisible();
    await expect(page.getByText('Warto wracać do zapisanych')).toBeVisible();
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('reader-feed-dark.png');
  });

  test('EPUB feed reader (light)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'light',
      lastOpenedBookId: VISUAL_BOOKS.epubId,
      targetPath: `/#book=${VISUAL_BOOKS.epubId}`,
    });

    await expect(
      page.getByText('Rozdział 1: Rytm uwagi').first()
    ).toBeVisible();
    await waitForStableUi(page, 'light');
    await expect(page).toHaveScreenshot('reader-feed-light.png');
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
    await page.reload({ waitUntil: 'networkidle' });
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

  test('local audiobook controls', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });

    await page.getByRole('button', { name: 'Słuchaj książki' }).click();
    const dialog = page.getByRole('dialog', { name: 'Słuchaj książki' });
    await expect(
      dialog.getByRole('button', {
        name: 'Pobierz lektora Wilga (ok. 41 MB)',
      })
    ).toBeVisible();
    await expect(dialog.getByRole('radio')).toHaveCount(7);
    await expect(
      dialog.getByRole('radio', { name: 'Dorota Żeński · dojrzały' })
    ).toBeChecked();
    await expect(
      dialog.getByRole('radio', { name: 'Tomasz Męski · baryton' })
    ).toBeEnabled();
    await expect(
      dialog.getByRole('button', {
        name: 'Słuchaj całej książki (od początku)',
      })
    ).toHaveCount(0);
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('local-audiobook-modal.png');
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
    await page.reload({ waitUntil: 'networkidle' });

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
    await expect(page).toHaveScreenshot('local-audiobook-playing.png');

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
    await page.reload({ waitUntil: 'networkidle' });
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
    await expect(start).toBeEnabled();
    await expect(stop).toBeDisabled();
    await start.click();
    await expect(dialog).not.toBeVisible();
    await expect(pause).toBeEnabled();
    await expect(page.locator('html')).toHaveAttribute(
      'data-test-audio-rate',
      '3'
    );
    await stop.click();
    await page.reload({ waitUntil: 'networkidle' });
    await expect(rate).toHaveValue('3');

    const firstPage = page.locator('article[data-page-number="1"]');
    const secondPage = page.locator('article[data-page-number="2"]');
    await expect(secondPage).toBeInViewport({ ratio: 0.9 });
    await expect(secondPage).toHaveAttribute('data-is-read', 'false');
    const listenFromHere = dialog.getByRole('button', {
      name: 'Słuchaj od tej strony do końca',
    });
    await controls.getByRole('button', { name: 'Słuchaj książki' }).click();
    await listenFromHere.click();
    await expect(pause).toHaveAccessibleDescription('Strona 2 z 2');
    await stop.click();
    await expect(secondPage).toHaveAttribute('data-is-read', 'false');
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
    await expect(firstPage).toHaveAttribute('data-is-read', 'false');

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
    await expect(firstPage).toHaveAttribute('data-is-read', 'false');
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
    await expect(
      page.locator('header p').filter({ hasText: 'Strona 2 z 2' })
    ).toBeVisible();
    await expect(secondPage).toHaveAttribute('data-is-read', 'false');
    await finishPage(2);
    await expect(stop).toBeDisabled();
    await page.reload({ waitUntil: 'networkidle' });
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
    await pause.click();
    await expect(resume).toBeEnabled();
    await openAudiobook.click();
    await dialog.getByText('Dorota', { exact: true }).click();
    await expect(dorotaVoice).toBeChecked();
    await expect(stop).toBeDisabled();
    await dialog.getByRole('button', { name: 'Zamknij odtwarzacz' }).click();

    await page.evaluate(
      async ({ cacheName, wilga }) => {
        const cache = await caches.open(cacheName);
        await cache.delete(wilga.model);
      },
      { cacheName: WILGA_CACHE, wilga }
    );
    await page.reload({ waitUntil: 'networkidle' });

    await openAudiobook.click();
    await expect(dorotaVoice).toBeChecked();
    await dialog
      .getByRole('button', { name: 'Pobierz lektora Wilga (ok. 24 MB)' })
      .click();
    await expect(
      dialog.getByRole('button', {
        name: 'Słuchaj całej książki (od początku)',
      })
    ).toBeEnabled();
    await dialog.getByRole('button', { name: 'Zamknij odtwarzacz' }).click();
    await expect(stop).toBeDisabled();
    await start.click();
    await expect(pause).toBeEnabled();
    await expect(html).toHaveAttribute('data-test-audio-voice', 'dorota');
    await stop.click();
  });

  test('local audiobook shows download progress after closing the player', async ({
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
      await expect(
        dialog.getByRole('radio', { name: 'Dorota Żeński · dojrzały' })
      ).toBeChecked();
      await dialog
        .getByRole('radio', { name: 'Tomasz Męski · baryton' })
        .check();
      const download = dialog.getByRole('button', {
        name: 'Pobierz lektora Wilga (ok. 24 MB)',
      });
      await download.click();
      const progress = dialog.getByRole('progressbar', {
        name: 'Pobieranie lektora Wilga',
      });
      await expect(progress).toHaveJSProperty('value', chunk.length);
      await expect(dialog.getByText('3%', { exact: true })).toBeVisible();

      await dialog.getByRole('button', { name: 'Zamknij odtwarzacz' }).click();
      await expect(dialog).not.toBeVisible();
      await expect(playerButton).toBeVisible();
      await expect(playerButton).toContainText('3%');
      transfer?.write(chunk);
      await expect(playerButton).toContainText('6%');
      await expect(playerButton).toHaveAccessibleDescription(
        'Pobieranie lektora Wilga… 6%'
      );
      await expect(playerButton).toHaveScreenshot(
        'local-audiobook-download-progress.png'
      );

      await playerButton.click();
      await expect(progress).toHaveJSProperty('value', 2 * chunk.length);
      await expect(dialog.getByText('6%', { exact: true })).toBeVisible();

      await dialog.getByRole('button', { name: 'Anuluj pobieranie' }).click();
      await expect(download).toBeEnabled();
      await dialog.getByRole('button', { name: 'Zamknij odtwarzacz' }).click();
      await expect(playerButton).not.toContainText('%');
      await page.reload({ waitUntil: 'networkidle' });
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

  test('PDF original page reader (inverted colors)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      pdfPageColors: 'inverted',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });

    const firstCanvas = page.locator('article canvas.block.invert').first();
    await expect(firstCanvas).toBeVisible();
    await page.waitForFunction(() => {
      const canvas = document.querySelector<HTMLCanvasElement>(
        'article canvas.block.invert'
      );
      return Boolean(canvas && canvas.width > 0 && canvas.height > 0);
    });
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('reader-pdf-inverted.png');
  });

  test('PDF page recall test modal (dark)', async ({ page }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      pdfPageColors: 'original',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: `/#book=${VISUAL_BOOKS.pdfId}`,
    });

    await expect(page.locator('article canvas.block').first()).toBeVisible();
    await page
      .getByRole('button', {
        name: 'Test — sprawdź, co zapamiętałeś ze strony',
      })
      .click();
    const dialog = page.getByRole('dialog', { name: /Test — Strona/ });
    await expect(
      dialog.getByText('Co zapamiętałeś z tej strony?')
    ).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Wyślij' })).toBeDisabled();
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('page-recall-modal.png');
  });

  test('PDF original page reader with page stepper overlay open', async ({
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
    const headerFirstUnreadButton = page
      .locator('header')
      .getByRole('button', { name: 'Idź do pierwszej nieprzeczytanej strony' });
    await expect(headerFirstUnreadButton).toBeDisabled();
    await page.getByRole('button', { name: 'Strony PDF' }).click();
    const stepper = page.getByRole('region', {
      name: 'Szybka nawigacja po stronach',
    });
    const slider = page.getByRole('slider', { name: 'Przewijaj strony PDF' });
    await expect(stepper).toBeVisible();
    await expect(slider).toBeVisible();
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('reader-pdf-page-stepper.png');

    const firstPageButton = stepper.getByRole('button', {
      name: 'Idź do początku',
    });
    await slider.press('Home');
    await expect(page.getByLabel('Bieżąca strona')).toHaveText('Strona 1 z 2');
    await expect(firstPageButton).toBeDisabled();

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
    await firstPageButton.click();
    await expect(slider).toHaveValue('1');
    await expect(headerFirstUnreadButton).toBeEnabled();
    await headerFirstUnreadButton.click();
    await expect(page.getByLabel('Bieżąca strona')).toHaveText('Strona 2 z 2');
    await expect(headerFirstUnreadButton).toBeDisabled();
  });
});

test.describe('Profile & settings views', () => {
  test('profile with active book filters and settings (dark)', async ({
    page,
  }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      pdfPageColors: 'original',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: '/profile',
    });

    await expect(page.getByRole('heading', { name: 'Profil' })).toBeVisible();
    const settingsFieldset = page.locator('main fieldset').first();
    const openSourceSection = page.getByRole('region', {
      name: 'Open source i zgłaszanie błędów',
    });
    await expect(settingsFieldset).toBeVisible();
    await expect(openSourceSection).toBeVisible();
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('profile-dark.png');
    await expect(settingsFieldset).toHaveScreenshot(
      'profile-settings-dark.png'
    );
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await waitForStableUi(page, 'dark');
    await expect(openSourceSection).toHaveScreenshot(
      'profile-opensource-dark.png'
    );
  });

  test('profile with active book filters and settings (light)', async ({
    page,
  }) => {
    await prepareVisualPage(page, {
      populated: true,
      theme: 'light',
      pdfPageColors: 'inverted',
      lastOpenedBookId: VISUAL_BOOKS.pdfId,
      targetPath: '/profile',
    });

    await expect(page.getByRole('heading', { name: 'Profil' })).toBeVisible();
    await expect(page.locator('select[name="pdfPageColors"]')).toHaveValue(
      'inverted'
    );
    const settingsFieldset = page.locator('main fieldset').first();
    const openSourceSection = page.getByRole('region', {
      name: 'Open source i zgłaszanie błędów',
    });
    await expect(openSourceSection).toBeVisible();
    await waitForStableUi(page, 'light');
    await expect(page).toHaveScreenshot('profile-light.png');
    await expect(settingsFieldset).toHaveScreenshot(
      'profile-settings-light.png'
    );
    await page.evaluate(() => {
      window.scrollTo(0, document.body.scrollHeight);
    });
    await waitForStableUi(page, 'light');
    await expect(openSourceSection).toHaveScreenshot(
      'profile-opensource-light.png'
    );
  });
});

test.describe('Mobile PWA install UI', () => {
  test('bottom nav shows Pobierz button and opens install modal on iOS mobile', async ({
    page,
  }, testInfo) => {
    test.skip(
      testInfo.project.name !== 'mobile',
      'PWA install button is shown only on mobile and tablet viewports'
    );

    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'userAgent', {
        configurable: true,
        value:
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1',
      });
    });

    await prepareVisualPage(page, {
      populated: true,
      theme: 'dark',
      targetPath: '/#library',
    });

    const installBtn = page.getByRole('button', { name: 'Pobierz aplikację' });
    await expect(installBtn).toBeVisible();
    await expect(page).toHaveScreenshot('mobile-pwa-install-nav.png');

    await installBtn.click();
    await expect(
      page.getByRole('heading', { name: 'Zainstaluj ThreadBook' })
    ).toBeVisible();
    await waitForStableUi(page, 'dark');
    await expect(page).toHaveScreenshot('mobile-pwa-install-modal.png');
  });
});
