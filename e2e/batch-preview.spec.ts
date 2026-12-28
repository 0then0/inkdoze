import { expect, test, type Page } from '@playwright/test';
import { addFiles, bmpPixel, downloadBytes, makePng, openManual, parseBmp, readZip, selectDevice, waitReady } from './helpers.ts';

function fixture(i: number) {
  const [w, h] = ([[240, 400], [360, 180], [240, 240], [150, 360]] as const)[i % 4]!;
  const buffer = makePng(w, h, (x, y) => {
    const edge = Math.min(x, y, w - x - 1, h - y - 1);
    const v = edge < 5 ? (edge % 2) * 255 : y < 24 ? ((x + i) % 2) * 255
      : y > h / 2 ? 128 : (Math.round(x * 255 / w) + i) % 256;
    return [v, v, v, 255];
  });
  return { name: i === 1 ? 'FRAME0.png' : `frame${i}.png`, buffer, mimeType: 'image/png' };
}

async function setup(page: Page) {
  await page.addInitScript(() => localStorage.setItem('inkdoze.locale', 'en'));
  const started = page.waitForEvent('worker');
  await page.goto('./');
  const worker = await started;
  const stats = await worker.evaluateHandle(() => {
    const counters = { active: 0, peak: 0, entries: 0, bytes: 0, jobs: [] as string[], cancelled: 0 };
    globalThis.addEventListener('message', ({ data }) => {
      if (data.type === 'thumbnail') counters.jobs.push(data.imageId);
      if (data.type === 'cancelThumbnail') counters.cancelled++;
    });
    globalThis.createImageBitmap = new Proxy(globalThis.createImageBitmap, {
      async apply(target, receiver, args) {
        counters.peak = Math.max(counters.peak, ++counters.active);
        try {
          return await Reflect.apply(target, receiver, args);
        } finally {
          counters.active--;
        }
      },
    });
    // Sample every cache insertion (including LRU hits), excluding in-flight decodes.
    Map.prototype.set = new Proxy(Map.prototype.set, {
      apply(target, map, args) {
        const result = Reflect.apply(target, map, args);
        if (args[1]?.bitmap instanceof ImageBitmap && typeof args[1].overlay === 'boolean') {
          let bytes = 0;
          for (const { bitmap } of map.values()) bytes += bitmap.width * bitmap.height * 4;
          counters.bytes = Math.max(counters.bytes, bytes);
          counters.entries = Math.max(counters.entries, map.size);
        }
        return result;
      },
    });
    return counters;
  });
  await selectDevice(page, 'X4', 'xteink-x4');
  await page.getByTestId('output-mode').selectOption('crosspoint-sleep');
  return { worker, stats };
}

// Read every displayed PNG at its intrinsic size, without applying CSS resampling.
async function readCards(page: Page) {
  const cards = await page.locator('.batch-card').evaluateAll(async (buttons) => {
    const ctx = new OffscreenCanvas(240, 400).getContext('2d', { willReadFrequently: true })!;
    const results: Array<[string, string]> = [];
    for (const button of buttons) {
      const img = button.querySelector('img')!;
      await img.decode();
      if (img.naturalWidth !== 240 || img.naturalHeight !== 400) throw new Error('Unexpected X4 thumbnail size');
      ctx.drawImage(img, 0, 0);
      const rgba = ctx.getImageData(0, 0, 240, 400).data;
      let gray = '';
      for (let i = 0; i < rgba.length; i += 4) {
        if (rgba[i] !== rgba[i + 1] || rgba[i] !== rgba[i + 2] || rgba[i + 3] !== 255) throw new Error('Expected opaque grayscale');
        gray += String.fromCharCode(rgba[i]!);
      }
      results.push(['.sleep/' + button.textContent, btoa(gray)]);
    }
    return results;
  });
  return new Map(cards.map(([name, data]) => [name, Buffer.from(data, 'base64')]));
}

function compareBmp(data: Buffer, card: Buffer) {
  const header = parseBmp(data);
  expect(header).toMatchObject({ width: 480, height: 800, bpp: 2, palette: [0, 85, 170, 255] });
  let maxError = 0;
  let p = 0;
  for (let y = 0; y < 800; y += 2) {
    for (let x = 0; x < 480; x += 2) {
      const average = (bmpPixel(data, header, x, y) + bmpPixel(data, header, x + 1, y)
        + bmpPixel(data, header, x, y + 1) + bmpPixel(data, header, x + 1, y + 1)) / 4;
      maxError = Math.max(maxError, Math.abs(card[p++]! - Math.round(average)));
    }
  }
  return maxError;
}

test('100 CrossPoint screens match the ZIP after editing the last row', async ({ page, isMobile }, info) => {
  const { stats } = await setup(page);
  await addFiles(page, Array.from({ length: 100 }, (_, i) => fixture(i)));
  await waitReady(page, 100);
  await openManual(page);
  await page.getByTestId('auto-tone').uncheck();
  await page.getByRole('radio', { name: 'Floyd–Steinberg', exact: true }).press('Space');
  await page.getByRole('button', { name: 'Review batch' }).click();
  const grid = page.locator('.batch-grid');
  await expect(grid.locator('img')).toHaveCount(100, { timeout: 30_000 });
  const urls = () => grid.locator('img').evaluateAll((images: HTMLImageElement[]) => images.map((img) => img.src));
  const original = await urls();
  const bottom = await grid.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    return el.scrollTop;
  });
  expect(bottom).toBeGreaterThan(0);
  const card = grid.getByRole('button', { name: 'frame98.bmp', exact: true });
  const id = await card.getAttribute('data-id');
  await expect(card).toBeInViewport();
  if (!isMobile) await card.focus();
  const top = await grid.evaluate((el) => el.scrollTop);
  if (isMobile) await card.tap();
  else await card.press('Enter');
  await expect(page.getByRole('radio', { name: 'This image only' })).toBeChecked();
  const crop = page.getByRole('button', { name: 'Crop', exact: true });
  await crop.click();
  const rect = page.getByTestId('crop-rect');
  const initial = await rect.evaluate((el) => el.style.left);
  for (let i = 0; i < 6; i++) await rect.press('ArrowRight');
  const left = await rect.evaluate((el) => el.style.left);
  expect(left).not.toBe(initial);
  await page.getByTestId('crop-apply').click();
  await page.getByRole('button', { name: 'Back to batch' }).click();
  await expect(card).toBeFocused();
  await expect(grid.locator('img')).toHaveCount(100);
  expect(await grid.evaluate((el) => el.scrollTop)).toBe(top);
  await expect(card).toBeInViewport();
  const updated = await urls();
  expect(updated.flatMap((url, i) => original[i] === url ? [] : [i])).toEqual([98]);
  const jobs = await stats.evaluate((s) => s.jobs);
  expect(new Set(jobs.slice(0, 100)).size).toBe(100);
  expect(jobs.slice(100)).toEqual([id]);
  const cards = await readCards(page);
  // A flat 128 patch dithered AFTER reduction would have only palette values (85 or 170).
  expect(cards.get('.sleep/frame0.bmp')![300 * 240 + 120]).toBeCloseTo(128, -1);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-all').click()]);
  const files = readZip(await downloadBytes(download));
  expect(files).toHaveLength(100);
  expect(cards.size).toBe(100);
  let maxError = 0;
  for (const { name, data } of files) {
    maxError = Math.max(maxError, compareBmp(data, cards.get(name)!));
    cards.delete(name);
  }
  expect(cards.size).toBe(0);
  expect(maxError).toBeLessThanOrEqual(1); // Canvas may round halfway values differently.
  await card.click();
  await crop.click();
  await expect.poll(() => rect.evaluate((el) => el.style.left)).toBe(left);
  const { peak, entries, bytes } = await stats.evaluate((s) => s);
  expect(peak).toBeLessThanOrEqual(2);
  expect(entries).toBe(3);
  expect(bytes).toBeLessThanOrEqual(64 * 1024 * 1024);
  await info.attach('batch', { body: JSON.stringify({ compared: files.length, maxError, peak, entries, bytes }), contentType: 'application/json' });
});

test('returning to a card survives a change of columns or reader without stealing device focus', async ({ page, isMobile }) => {
  await setup(page);
  await addFiles(page, Array.from({ length: 42 }, (_, i) => fixture(i)));
  await waitReady(page, 42);
  await page.getByRole('button', { name: 'Review batch' }).click();
  const card = page.getByRole('button', { name: 'frame30.bmp', exact: true });
  const back = page.getByRole('button', { name: 'Back to batch' });
  await card.click();
  await page.setViewportSize(isMobile ? { width: 900, height: 600 } : { width: 390, height: 800 });
  await back.click();
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport();

  await card.click();
  await selectDevice(page, 'X4 Pro', 'xteink-x4-pro');
  await back.click();
  await expect(card).toBeFocused();
  await expect(card).toBeInViewport();

  await page.getByRole('searchbox').fill('X3');
  const radio = page.locator('[data-device="xteink-x3"] input');
  await radio.press('Space');
  await expect(radio).toBeChecked();
  await expect(radio).toBeFocused();
});

test('scrolling reprioritizes pending screens, device changes, removal and close cancel obsolete work', async ({ page }) => {
  const { worker, stats } = await setup(page);
  await addFiles(page, Array.from({ length: 30 }, (_, i) => fixture(i)));
  await waitReady(page, 30);
  await expect(page.getByTestId('download-one')).toBeEnabled();
  // Hold real decodes until two slots are occupied, then release them one at a time.
  const gate = await worker.evaluateHandle(() => {
    const waiting: Array<() => void> = [];
    let paused = true;
    globalThis.createImageBitmap = new Proxy(globalThis.createImageBitmap, {
      async apply(target, receiver, args) {
        if (paused) await new Promise<void>((resolve) => waiting.push(resolve));
        if (args[0].name === 'frame6.png') throw new Error('test decode failure');
        return Reflect.apply(target, receiver, args);
      },
    });
    return { waiting, resume() { paused = false; waiting.splice(0).forEach((resolve) => resolve()); } };
  });
  const review = page.getByRole('button', { name: 'Review batch' });
  await review.click();
  const grid = page.locator('.batch-grid');
  await expect.poll(() => gate.evaluate((g) => g.waiting.length)).toBe(2);
  const visible = await grid.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
    el.scrollTop = 0;
    el.scrollTop = el.scrollHeight;
    const bounds = el.getBoundingClientRect();
    return Array.from(el.children).filter((c) => {
      const rect = c.getBoundingClientRect();
      return rect.bottom > Math.max(0, bounds.top) && rect.top < Math.min(innerHeight, bounds.bottom);
    }).map((c) => c.getAttribute('data-id'));
  });
  expect(visible.length).toBeGreaterThan(0);
  expect(visible.length).toBeLessThan(30);
  const before = await stats.evaluate((s) => s.jobs.length);
  await gate.evaluate((g) => g.waiting.shift()!());
  await expect.poll(() => stats.evaluate((s) => s.jobs.length)).toBe(before + 1);
  expect(visible).toContain(await stats.evaluate((s) => s.jobs.at(-1)));
  await selectDevice(page, 'X3', 'xteink-x3');
  await expect.poll(() => stats.evaluate((s) => s.cancelled)).toBeGreaterThanOrEqual(2);
  await page.getByRole('button', { name: 'Remove FRAME0.png', exact: true }).click();
  await expect(grid.locator('button')).toHaveCount(29);
  await page.locator('.batch-preview').getByRole('button', { name: 'Close' }).click();
  await expect(grid).toBeHidden();
  await expect(review).toBeFocused();
  const count = await stats.evaluate((s) => s.jobs.length);
  await gate.evaluate((g) => g.resume());
  await expect(page.getByTestId('download-one')).toBeEnabled();
  expect(await stats.evaluate((s) => s.jobs.length)).toBe(count);
  await review.click();
  await expect(grid.locator('img')).toHaveCount(28, { timeout: 15_000 });
  await expect(grid.locator('.file-error')).toHaveCount(1);
  await expect(grid.locator('button').filter({ hasText: 'frame6.bmp' })).toContainText('Rendering failed');
  await expect(grid).not.toContainText('FRAME0-2.bmp');
  expect(await grid.locator('img').evaluateAll(async (images: HTMLImageElement[]) => {
    await Promise.all(images.map((img) => img.decode()));
    return images.every((img) => img.naturalWidth === 264 && img.naturalHeight === 396);
  })).toBe(true);
});

test('batch settings preserve overrides and large originals stay within the byte limit', async ({ page }, info) => {
  const { stats } = await setup(page);
  const large = makePng(3072, 2048, (x) => x < 1500 ? [0, 0, 0, 255] : [255, 255, 255, 255]);
  await addFiles(page, [0, 1, 2].map((i) => ({ name: `large${i}.png`, buffer: large, mimeType: 'image/png' })));
  await waitReady(page, 3);
  await page.getByRole('button', { name: 'Review batch' }).click();
  const grid = page.locator('.batch-grid');
  await expect(grid.locator('img')).toHaveCount(3);
  const first = grid.locator('button').first();
  const id = await first.getAttribute('data-id');
  await first.click();
  await page.getByTestId('auto-tone').uncheck();
  await page.getByRole('button', { name: 'Back to batch' }).click();
  await expect(grid.locator('img')).toHaveCount(3);
  await page.getByRole('radio', { name: 'All images', exact: true }).press('Space');
  await page.getByTestId('auto-tone').uncheck();
  await expect(grid.locator('img')).toHaveCount(3);
  const { jobs, entries, bytes, peak } = await stats.evaluate((s) => s);
  expect(jobs.slice(3, 4)).toEqual([id]);
  expect(jobs.slice(4).sort()).toEqual(jobs.slice(0, 3).filter((other) => other !== id).sort());
  expect(peak).toBeLessThanOrEqual(2);
  expect(entries).toBe(2);
  expect(bytes).toBe(48 * 1024 * 1024);
  await info.attach('large', { body: JSON.stringify({ peak, entries, bytes }), contentType: 'application/json' });
});
