import { expect, test } from '@playwright/test';
import { addFiles, decodeInPage, downloadBytes, makePng, parseBmp, quadrants, receivesPointerAtCenter, selectDevice, waitPreview, waitReady } from './helpers.ts';

test('phone: add, pick a device by search, download', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('inkdoze.locale', 'en'));
  await page.goto('./');
  await addFiles(page, [{ name: 'phone.png', mimeType: 'image/png', buffer: quadrants() }]);
  await waitReady(page, 1);

  const reader = page.getByRole('region', { name: 'E-reader', exact: true });
  const search = reader.getByRole('searchbox');
  const kindle = reader.getByRole('checkbox', { name: 'Kindle', exact: true });
  const grayscale = reader.getByRole('radio', { name: 'Grayscale', exact: true });
  const colorsoft = reader.locator('[data-device="kindle-colorsoft"]');
  await kindle.check();
  await expect(colorsoft).toBeVisible();
  await expect(reader.locator('[data-device]:not([data-device^="kindle-"])')).toHaveCount(0);
  await grayscale.check();
  await expect(colorsoft).toHaveCount(0);
  await search.fill('paperwhite');
  await reader.getByRole('button', { name: 'Clear filters', exact: true }).tap();
  await expect(search).toHaveValue('');
  await expect(kindle).not.toBeChecked();
  await expect(grayscale).not.toBeChecked();
  await expect(colorsoft).toBeVisible();

  await search.fill('x3');
  await page.locator('[data-device="xteink-x3"]').tap();
  await waitPreview(page, '528 × 792');

  const download = page.getByTestId('download-one');
  await expect(download).toBeInViewport();
  const [file] = await Promise.all([page.waitForEvent('download'), download.tap()]);
  const bytes = await downloadBytes(file);
  const h = parseBmp(bytes);
  expect([h.width, h.height]).toEqual([528, 792]);
  const d = await decodeInPage(page, bytes, 'image/bmp', [[264, 396]]);
  expect([d.width, d.height]).toEqual([528, 792]);
});

test('Nickel download buttons and long saved names fit a narrow phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => localStorage.setItem('inkdoze.locale', 'de'));
  await page.goto('./');
  await selectDevice(page, 'Clara BW', 'kobo-clara-bw');
  await page.getByTestId('output-mode').selectOption('nickel-screensaver');
  const image = {
    name: 'Frame-'.padEnd(93, 'A') + '.png',
    mimeType: 'image/png',
    buffer: makePng(1072, 1448, (x, y) => [0, 0, 0, x < 32 || x >= 1040 || y < 32 || y >= 1416 ? 255 : y < 120 ? 128 : 0]),
  };
  await addFiles(page, [image, { ...image, name: 'second.png' }]);
  await waitReady(page, 2);
  await expect(page.getByTestId('download-all')).toBeVisible();
  const pageWidth = () => page.evaluate(() => document.documentElement.scrollWidth);
  expect(await pageWidth()).toBeLessThanOrEqual(320);

  const [file] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-one').tap()]);
  await expect(page.getByTestId('download-message')).toContainText(image.name);
  expect(await pageWidth()).toBeLessThanOrEqual(320);
  const png = await decodeInPage(page, await downloadBytes(file), 'image/png', [[536, 724], [536, 80], [12, 724]]);
  expect([png.width, png.height]).toEqual([1072, 1448]);
  expect([png.at(536, 724)[3], png.at(536, 80)[3], png.at(12, 724)[3]]).toEqual([0, 128, 255]);
  await page.getByTestId('open-install').tap();
  await expect(page.getByTestId('install-method')).toHaveAttribute('data-method', 'nickel-screensaver');
});

test('keyboard: reach the device list, choose a model and download', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium');
  await page.addInitScript(() => localStorage.setItem('inkdoze.locale', 'en'));
  await page.goto('./');
  await addFiles(page, [{ name: 'kb.png', mimeType: 'image/png', buffer: quadrants() }]);
  await waitReady(page, 1);
  const search = page.getByRole('searchbox');
  await search.focus();
  await page.keyboard.type('paperwhite');
  await page.getByRole('button', { name: 'Clear filters', exact: true }).press('Enter');
  await expect(search).toHaveValue('');
  await expect(search).toBeFocused();
  await page.keyboard.type('libra colour');
  // Tab into the device radio group, then arrow to the model.
  const radio = page.locator('[data-device="kobo-libra-colour"] input');
  await radio.focus();
  await page.keyboard.press('Space');
  await expect(radio).toBeChecked();
  await waitPreview(page, '1264 × 1680');
  await page.getByTestId('download-one').focus();
  const [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')]);
  expect(file.suggestedFilename()).toBe('kb.png');
});

test('phone: opens secondary tools from the sticky header', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('inkdoze.locale', 'en'));
  await page.goto('./');
  await addFiles(page, [{ name: 'phone.png', mimeType: 'image/png', buffer: quadrants() }]);
  await waitPreview(page, '480 × 800');

  const menu = page.getByTestId('app-menu');
  const panel = page.getByTestId('app-menu-panel');
  const manual = page.getByTestId('manual-settings');
  await expect(manual).toBeHidden();
  await expect(page.getByRole('region', { name: 'Processing profiles' })).toBeHidden();
  await page.getByTestId('download-one').scrollIntoViewIfNeeded();
  await expect(menu).toBeInViewport();

  await menu.tap();
  await expect(panel).toBeVisible();
  await page.getByRole('heading', { name: 'InkDoze' }).tap();
  await expect(panel).toBeHidden();
  await menu.tap();
  const url = 'https://github.com/0then0/inkdoze';
  await page.context().route(url, (route) => route.fulfill({ contentType: 'text/plain', body: 'InkDoze repository' }));
  const repository = panel.getByRole('link', { name: 'GitHub repository', exact: true });
  const [repositoryTab] = await Promise.all([page.waitForEvent('popup'), repository.tap()]);
  await expect(repositoryTab).toHaveURL(url);
  await repositoryTab.close();
  await expect(panel).toBeHidden();
  await expect(menu).toBeFocused();

  await menu.press('Enter');
  await page.keyboard.press('Tab');
  const advanced = panel.getByRole('button', { name: 'Manual settings', exact: true });
  await expect(advanced).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(manual).toBeFocused();
  await expect(page.getByTestId('preview-canvas')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(manual).toBeHidden();
  await expect(menu).toBeFocused();
});

test('short phone: a ready EPUB leaves keyboard focus visible in the workspace', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.addInitScript(() => {
    localStorage.setItem('inkdoze.locale', 'en');
    localStorage.setItem('inkdoze.device', 'kindle-paperwhite-6');
  });
  await page.goto('./');
  await addFiles(page, [{
    name: 'readers-night-image-with-a-long-filename-to-check-that-the-controls-remain-usable.png',
    mimeType: 'image/png',
    buffer: quadrants(),
  }]);
  await waitReady(page, 1);
  await expect(page.getByTestId('download-epub')).toBeEnabled();

  await page.getByTestId('app-menu').focus();
  await page.keyboard.press('Tab');
  const search = page.getByRole('searchbox');
  await expect(search).toBeFocused();
  await expect.poll(() => receivesPointerAtCenter(search)).toBe(true);

  const brand = page.getByRole('checkbox', { name: 'Kindle', exact: true });
  await page.keyboard.press('Tab');
  await expect(brand).toBeFocused();
  await expect.poll(() => receivesPointerAtCenter(brand)).toBe(true);

  const crop = page.getByRole('button', { name: 'Crop', exact: true });
  for (let i = 0; i < 24 && !await crop.evaluate((el) => el === document.activeElement); i++) await page.keyboard.press('Tab');
  await expect(crop).toBeFocused();
  await expect.poll(() => receivesPointerAtCenter(crop)).toBe(true);
});

test('phone: a full batch releases unused bitmaps and reopens evicted PNGs', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('inkdoze.locale', 'en'));
  const started = page.waitForEvent('worker');
  await page.goto('./');
  const worker = await started;
  // Track actual native source bitmaps. ImageBitmap.close() resets their dimensions.
  const bitmaps = await worker.evaluateHandle(() => {
    const sources: ImageBitmap[] = [];
    globalThis.createImageBitmap = new Proxy(globalThis.createImageBitmap, {
      async apply(target, receiver, args) {
        const bitmap = await Reflect.apply(target, receiver, args);
        sources.push(bitmap);
        return bitmap;
      },
    });
    return sources;
  });
  const retained = () => bitmaps.evaluate((sources) => sources.filter((b) => b.width > 0).length);
  await page.getByTestId('output-mode').selectOption('crosspoint-overlay');
  const firstImage = makePng(120, 200, () => [0, 0, 0, 128]);
  const otherImage = quadrants(240, 400);
  await addFiles(page, Array.from({ length: 100 }, (_, i) => ({
    name: `img${i}.png`, mimeType: 'image/png', buffer: i === 0 ? firstImage : otherImage,
  })));
  await waitReady(page, 100);
  const download = page.getByTestId('download-one');
  await expect(download).toBeEnabled();
  const firstCached = () => bitmaps.evaluate((sources) => sources.some((b) => b.width === 120));
  expect(await firstCached()).toBe(true);
  expect(await retained()).toBeLessThanOrEqual(3);
  const initial = await bitmaps.evaluate((sources) => sources.length);
  const [first] = await Promise.all([page.waitForEvent('download'), download.tap()]);
  expect(await bitmaps.evaluate((sources) => sources.length)).toBe(initial);
  for (const i of [99, 70, 50]) {
    await page.getByRole('button', { name: `Select img${i}.png`, exact: true }).tap();
    await expect(download).toBeEnabled();
    expect(await retained()).toBeLessThanOrEqual(3);
  }
  expect(await firstCached()).toBe(false);
  await page.getByRole('button', { name: 'Select img0.png', exact: true }).tap();
  await expect(download).toBeEnabled();
  expect(await firstCached()).toBe(true);
  expect(await retained()).toBeLessThanOrEqual(3);
  const [again] = await Promise.all([page.waitForEvent('download'), download.tap()]);
  const bytes = await downloadBytes(again);
  expect(bytes.equals(await downloadBytes(first))).toBe(true);
  const image = await decodeInPage(page, bytes, 'image/png', [[240, 400]]);
  expect(image.at(240, 400)[3]).toBe(128);
  await page.getByRole('button', { name: 'Remove all', exact: true }).tap();
  await expect.poll(retained).toBe(0);
});
