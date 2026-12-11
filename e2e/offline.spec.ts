import { once } from 'node:events';
import { createServer } from 'node:http';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test as base, type Page } from '@playwright/test';
import { build } from 'vite';
import { addFiles, bmpPixel, closeProfiles, decodeInPage, downloadBytes, enterProfileName, expectColor, exportProfileFile, makePng, openDraft, openManual, openProfileFile, openProfiles, openTool, parseBmp, previewAt, quadrants, readZip, saveProfile, selectDevice, setCustomSize, waitPreview, waitReady } from './helpers.ts';

const DIST = fileURLToPath(new URL('../dist/', import.meta.url));
const PREFIX = '/inkdoze/';
const DECODER = /\/(?:heic\.worker|libheif-bundle)-[\w-]+\.js$/;
const TAGLINE = 'Sleep screens for e-readers';
const TAGLINE_B = `${TAGLINE} (build B)`;
const READY = 'Ready to open offline.';
const RETRY = 'Try again';

function button(page: Page, name = 'Prepare for offline use') {
  return page.getByRole('button', { name, exact: true });
}

function status(page: Page) {
  return page.getByTestId('offline-status');
}

async function open(page: Page, url = './') {
  await page.addInitScript(() => {
    localStorage.setItem('inkdoze.locale', 'en');
  });
  await page.goto(url);
  await expect(page.getByRole('heading', { name: 'InkDoze' })).toBeVisible();
  await openManual(page);
}

async function prepare(page: Page, label?: string) {
  await button(page, label).click();
  await expect(status(page)).toHaveText(READY, { timeout: 15_000 });
  await expect(status(page)).toBeVisible();
}

async function downloadPng(page: Page, points: Array<[number, number]>, width = 480, height = 800) {
  await page.getByTestId('format').selectOption('png');
  await waitPreview(page, `${width} × ${height}`);
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('download-one').click()]);
  expect(download.suggestedFilename()).toMatch(/\.png$/);
  const decoded = await decodeInPage(page, await downloadBytes(download), 'image/png', points);
  expect([decoded.width, decoded.height]).toEqual([width, height]);
  return decoded;
}

async function exportPortrait(page: Page, decoder: 'wasm' | 'native') {
  const buffer = await readFile(new URL('../tests/fixtures/portrait-small.heic', import.meta.url));
  await addFiles(page, [{ name: 'portrait.heic', mimeType: 'image/heic', buffer }]);
  await waitReady(page, 1);
  const item = page.locator('.file-item');
  await expect(item).toContainText('600 × 800');
  await expect(item).toHaveAttribute('data-decoder', decoder);
  await page.getByTestId('auto-tone').uncheck();
  await page.getByRole('radio', { name: 'Colour', exact: true }).last().check({ force: true });
  const points: Array<[number, number]> = [[100, 160], [380, 160], [100, 640], [380, 640]];
  const png = await downloadPng(page, points);
  expectColor(png.at(...points[0]!), [230, 30, 30], 24);
  expectColor(png.at(...points[1]!), [30, 200, 60], 24);
  expectColor(png.at(...points[2]!), [30, 60, 220], 24);
  expectColor(png.at(...points[3]!), [240, 220, 40], 24);
}

const MIME: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };

async function buildFiles(dir: string) {
  const files = (await readdir(dir, { recursive: true })).filter((file) => extname(file) in MIME);
  return new Map(await Promise.all(files.map(async (file) => [file, await readFile(join(dir, file))] as const)));
}

type Fault = { status: number; body?: string | Buffer; mime?: string };

type Site = {
  url: string;
  publish: (dir: string) => Promise<void>;
  fail: (path: string, reply: () => Promise<Fault>) => void;
  restore: () => void;
};

// Serve real build files on a private origin. Failures here affect Service Worker
// requests too, which page-level Playwright routes cannot reliably intercept.
const test = base.extend<{ site: Site }>({
  site: async ({ baseURL }, runWithSite) => {
    if (!baseURL) throw new Error('Offline tests need a Playwright base URL.');
    const { pathname: prefix } = new URL(baseURL);
    let files = await buildFiles(DIST);
    let failure: { path: string; reply: () => Promise<Fault> } | undefined;
    const server = createServer(async (request, response) => {
      const path = request.url?.split('?')[0] ?? '';
      response.setHeader('Cache-Control', 'no-store');
      if (path === '/probe') {
        response.setHeader('Content-Type', 'text/plain');
        response.end('Outside InkDoze');
        return;
      }
      const file = path.slice(prefix.length) || 'index.html';
      const body = path.startsWith(prefix) ? files.get(file) : undefined;
      response.setHeader('Content-Type', MIME[extname(file)] ?? 'text/plain');
      if (failure?.path === file) {
        const result = await failure.reply();
        if (result.mime) response.setHeader('Content-Type', result.mime);
        response.writeHead(result.status).end(result.body);
      } else {
        response.writeHead(body ? 200 : 404).end(body);
      }
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing test server port.');
    try {
      await runWithSite({
        url: `http://127.0.0.1:${address.port}${prefix}`,
        publish: async (dir) => { files = await buildFiles(dir); },
        fail: (path, reply) => { failure = { path, reply }; },
        restore: () => { failure = undefined; },
      });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  },
});

test('exports online, then reopens offline and imports a Display P3 HEIC first', async ({ page, context, browserName }) => {
  const requested: string[] = [];
  context.on('request', (request) => requested.push(new URL(request.url()).pathname));
  await open(page);
  await addFiles(page, [{ name: 'online.png', mimeType: 'image/png', buffer: quadrants() }]);
  await waitReady(page, 1);
  await downloadPng(page, []);

  const menu = page.getByTestId('app-menu');
  const offlineEntry = page.locator('[data-tool="offline"]');
  await expect(button(page)).toBeHidden();
  await menu.press('Enter');
  await expect(offlineEntry).toBeVisible();
  await offlineEntry.press('Enter');
  await expect(button(page)).toBeEnabled();
  await expect(page.getByRole('heading', { name: 'Offline', exact: true })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(button(page)).toBeHidden();
  await expect(menu).toBeFocused();
  await openTool(page, 'offline');
  expect(requested.some((path) => DECODER.test(path) || path.endsWith('/sw.js'))).toBe(false);

  await prepare(page);
  await page.keyboard.press('Escape');
  await expect(status(page)).toBeHidden();
  await expect(page.locator('.file-item')).toHaveCount(1);
  const url = page.url();
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.scope)).toBe(url);
  await page.close();
  await context.setOffline(true);

  const reopened = await context.newPage();
  const cachedResponses: string[] = [];
  context.on('response', (response) => {
    if (response.fromServiceWorker()) cachedResponses.push(new URL(response.url()).pathname);
  });
  await open(reopened, url);
  await openTool(reopened, 'offline');
  await expect(status(reopened)).toHaveText(READY);
  await reopened.keyboard.press('Escape');
  await expect(reopened.locator('.file-item')).toHaveCount(0);
  const decoder = browserName === 'webkit' && process.platform === 'darwin' ? 'native' : 'wasm';
  const buffer = await readFile(new URL('../tests/fixtures/display-p3-swatches.heic', import.meta.url));
  await addFiles(reopened, [{ name: 'swatches.heic', mimeType: 'image/heic', buffer }]);
  await waitReady(reopened, 1);
  await expect(reopened.locator('.file-item')).toHaveAttribute('data-decoder', decoder);
  await reopened.locator('input[name="target"][value="original"]').check({ force: true });
  await reopened.getByTestId('auto-tone').uncheck();
  await reopened.getByRole('radio', { name: 'Colour', exact: true }).last().check({ force: true });
  const png = await downloadPng(reopened, [[48, 48]], 128, 96);
  const green = png.at(48, 48);
  expectColor(green, [61, 175, 92], 6); // Little CMS reference for the in-gamut green swatch.
  await expect(async () => {
    expect(await previewAt(reopened, [[48 / 128, 48 / 96]])).toEqual([green]);
  }).toPass({ timeout: 20_000 });
  if (browserName === 'chromium') {
    expect(cachedResponses).toContain(PREFIX);
    expect(cachedResponses.some((path) => /\/libheif-bundle-[\w-]+\.js$/.test(path))).toBe(true);
  }
});

test('restores a three-image draft and exports identical pixels after reopening offline', async ({ page, context }) => {
  await open(page);
  await openTool(page, 'offline');
  await prepare(page);
  await page.keyboard.press('Escape');

  const heic = await readFile(new URL('../tests/fixtures/portrait-small.heic', import.meta.url));
  await addFiles(page, [
    { name: 'wide.png', mimeType: 'image/png', buffer: quadrants() },
    { name: 'portrait.heic', mimeType: 'image/heic', buffer: heic },
    { name: 'tall.png', mimeType: 'image/png', buffer: quadrants(120, 300) },
  ]);
  await waitReady(page, 3);
  await selectDevice(page, 'Xteink X3', 'xteink-x3');
  await page.getByTestId('output-mode').selectOption('crosspoint-sleep');
  await page.getByRole('radio', { name: 'Fit', exact: true }).check({ force: true });
  await page.getByTestId('auto-tone').uncheck();
  await page.locator('#tone-contrast').fill('25');
  await page.getByRole('textbox', { name: 'File name for wide.png', exact: true }).fill('first-night');

  const sourceNames = ['wide.png', 'portrait.heic', 'tall.png'];
  const crops: Array<string | null> = [];
  for (const [index, direction] of ['ArrowLeft', 'ArrowRight', 'ArrowDown'].entries()) {
    const name = sourceNames[index]!;
    await page.getByRole('button', { name: `Select ${name}`, exact: true }).click();
    if (index === 1) await page.getByRole('button', { name: 'Rotate right', exact: true }).click();
    await expect(page.getByRole('img', { name: `Preview of ${name} at 528 × 792 px`, exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Crop', exact: true }).click();
    const region = page.getByTestId('crop-rect');
    const initial = await region.getAttribute('style');
    for (let step = 0; step < 4; step++) await region.press(direction);
    const crop = await region.getAttribute('style');
    expect(crop).not.toBe(initial);
    crops.push(crop);
    await page.getByTestId('crop-apply').click();
  }
  await page.getByRole('radio', { name: 'This image only', exact: true }).check({ force: true });
  await page.getByRole('radio', { name: 'Fill', exact: true }).check({ force: true });
  await page.getByLabel('Invert', { exact: true }).check();
  await page.locator('#zoom').fill('1.5');

  const batchPixels = async (tab: Page) => {
    const [download] = await Promise.all([tab.waitForEvent('download'), tab.getByTestId('download-all').click()]);
    expect(download.suggestedFilename()).toBe('inkdoze-xteink-x3-sleep.zip');
    const files = readZip(await downloadBytes(download));
    expect(files.map(({ name }) => name)).toEqual(['.sleep/first-night.bmp', '.sleep/portrait.bmp', '.sleep/tall.bmp']);
    return files.map(({ data, name }) => {
      const bmp = parseBmp(data);
      expect([bmp.width, bmp.height, bmp.bpp], name).toEqual([528, 792, 2]);
      const pixels = Buffer.alloc(bmp.width * bmp.height);
      for (let y = 0; y < bmp.height; y++) {
        for (let x = 0; x < bmp.width; x++) pixels[y * bmp.width + x] = bmpPixel(data, bmp, x, y);
      }
      return { name, pixels };
    });
  };

  const before = await batchPixels(page);
  const draft = await openDraft(page);
  await draft.getByRole('button', { name: 'Save draft', exact: true }).click();
  await expect(draft.getByRole('status')).toHaveText('Draft saved.');
  await page.keyboard.press('Escape');
  // Change the reader remembered by the ordinary startup so restoration must select X3 itself.
  await selectDevice(page, 'Xteink X4', 'xteink-x4');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('inkdoze.device'))).toBe('xteink-x4');
  const url = page.url();
  await page.close();
  await context.setOffline(true);

  const reopened = await context.newPage();
  await open(reopened, url);
  await expect(reopened.locator('.file-item')).toHaveCount(0);
  await expect(reopened.locator('input[name="device"][value="xteink-x4"]')).toBeChecked();
  await expect(reopened.getByTestId('output-mode')).toHaveValue('standard');
  const saved = await openDraft(reopened);
  await saved.getByRole('button', { name: 'Restore draft', exact: true }).click();
  await expect(saved.getByRole('status')).toHaveText('Draft restored.');
  await reopened.keyboard.press('Escape');
  await waitReady(reopened, 3);
  const restoredOrder = await reopened.locator('.file-item .thumb').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')));
  expect(restoredOrder).toEqual(sourceNames.map((name) => `Select ${name}`));
  await expect(reopened.locator('.file-item .name-input').nth(0)).toHaveValue('first-night');
  await expect(reopened.locator('.file-item .name-input').nth(1)).toHaveValue('portrait');
  await expect(reopened.locator('.file-item .name-input').nth(2)).toHaveValue('tall');
  await expect(reopened.getByRole('button', { name: 'Select tall.png', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(reopened.locator('input[name="device"][value="xteink-x3"]')).toBeChecked();
  await expect(reopened.getByTestId('output-mode')).toHaveValue('crosspoint-sleep');
  await expect(reopened.getByRole('radio', { name: 'This image only', exact: true })).toBeChecked();
  await expect(reopened.getByRole('radio', { name: 'Fill', exact: true })).toBeChecked();
  await expect(reopened.getByLabel('Invert', { exact: true })).toBeChecked();
  await expect(reopened.locator('#zoom')).toHaveValue('1.5');
  await expect(reopened.getByTestId('auto-tone')).not.toBeChecked();
  await expect(reopened.locator('#tone-contrast')).toHaveValue('25');
  for (const [index, output] of (await batchPixels(reopened)).entries()) {
    expect(output.pixels.equals(before[index]!.pixels), output.name).toBe(true);
  }

  for (const [index, name] of sourceNames.entries()) {
    await reopened.getByRole('button', { name: `Select ${name}`, exact: true }).click();
    await expect(reopened.getByRole('img', { name: `Preview of ${name} at 528 × 792 px`, exact: true })).toBeVisible();
    await reopened.getByRole('button', { name: 'Crop', exact: true }).click();
    await expect(reopened.getByTestId('crop-rect')).toHaveAttribute('style', crops[index]!);
    await reopened.keyboard.press('Escape');
  }
  await reopened.getByRole('radio', { name: 'All images', exact: true }).check({ force: true });
  await expect(reopened.getByRole('radio', { name: 'Fit', exact: true })).toBeChecked();
  await expect(reopened.getByLabel('Invert', { exact: true })).not.toBeChecked();
});

test('applies a saved processing profile to a new batch after reopening offline', async ({ page, context }) => {
  await open(page);
  await setCustomSize(page, 96, 128);
  await page.getByRole('radio', { name: 'Fit', exact: true }).check({ force: true });
  await page.getByRole('button', { name: 'Black', exact: true }).click();
  await page.getByTestId('auto-tone').uncheck();
  await page.locator('#tone-contrast').fill('25');
  await page.getByLabel('Invert', { exact: true }).check();
  await page.getByTestId('format').selectOption('bmp2');
  await page.locator('input[name="dither"][value="atkinson"]').check({ force: true });
  const otherTab = await context.newPage();
  await open(otherTab, page.url());
  await Promise.all([enterProfileName(page, 'Offline four shades'), enterProfileName(otherTab, 'Other tab')]);
  const submitAt = Date.now() + 200;
  await Promise.all([page, otherTab].map((tab) => tab.evaluate(async (at) => {
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, at - Date.now())));
    document.querySelector<HTMLInputElement>('#profile-name')!.form!.requestSubmit();
  }, submitAt)));
  for (const tab of [page, otherTab]) {
    await expect(tab.getByRole('region', { name: 'Processing profiles' }).getByRole('status')).toHaveText('Profile saved.');
    await expect(tab.getByRole('combobox', { name: 'Processing profiles' }).locator('option')).toHaveCount(3);
  }
  await otherTab.close();
  await closeProfiles(page);
  await openTool(page, 'offline');
  await prepare(page);

  const url = page.url();
  await page.close();
  await context.setOffline(true);
  const reopened = await context.newPage();
  await open(reopened, url);
  await expect(reopened.locator('.file-item')).toHaveCount(0);
  const wide = makePng(96, 48, (x, y) => {
    const gray = y >= 24 ? 128 : x < 48 ? 0 : 255;
    return [gray, gray, gray, 255];
  });
  const tall = makePng(48, 96, (_x, y) => y < 48 ? [255, 255, 255, 255] : [0, 0, 0, 255]);
  await addFiles(reopened, [
    { name: 'wide.png', mimeType: 'image/png', buffer: wide },
    { name: 'tall.png', mimeType: 'image/png', buffer: tall },
  ]);
  await waitReady(reopened, 2);
  await openProfiles(reopened);
  const profiles = reopened.getByRole('combobox', { name: 'Processing profiles' });
  await expect(profiles.locator('option')).toHaveCount(3);
  await expect(profiles.locator('option', { hasText: 'Other tab' })).toHaveCount(1);
  await profiles.selectOption({ label: 'Offline four shades' });
  await waitPreview(reopened, '480 × 800');
  await expect(reopened.getByTestId('format')).toHaveValue('auto');
  await reopened.getByRole('button', { name: 'Apply profile', exact: true }).click();
  await closeProfiles(reopened);
  await waitPreview(reopened, '96 × 128');
  await expect(reopened.getByTestId('format')).toHaveValue('bmp2');
  await expect(reopened.locator('#tone-contrast')).toHaveValue('25');
  await expect(reopened.locator('input[name="dither"][value="atkinson"]')).toBeChecked();

  const [download] = await Promise.all([reopened.waitForEvent('download'), reopened.getByTestId('download-all').click()]);
  expect(download.suggestedFilename()).toBe('inkdoze-xteink-x4.zip');
  const files = readZip(await downloadBytes(download));
  expect(files.map(({ name }) => name)).toEqual(['wide.bmp', 'tall.bmp']);
  const [first, second] = files.map(({ data }) => {
    const header = parseBmp(data);
    expect([header.width, header.height, header.bpp, header.compression]).toEqual([96, 128, 2, 0]);
    expect(header.palette).toEqual([0, 85, 170, 255]);
    return (x: number, y: number) => bmpPixel(data, header, x, y);
  });
  expect([first!(10, 5), first!(10, 50), first!(85, 50)]).toEqual([255, 255, 0]);
  const midtones = new Set(Array.from({ length: 32 }, (_, x) => first!(x + 10, 74)));
  expect([...midtones].sort((a, b) => a - b)).toEqual([85, 170]);
  expect([second!(4, 20), second!(48, 20), second!(48, 108)]).toEqual([255, 0, 255]);
});

test('imports a local profile JSON and downloads an image after reopening offline', async ({ page, browser }, info) => {
  await open(page);
  const url = page.url();
  expect(new URL(url).pathname).toBe(PREFIX);
  await setCustomSize(page, 80, 120);
  await page.getByRole('radio', { name: 'Stretch', exact: true }).check({ force: true });
  await page.getByTestId('auto-tone').uncheck();
  await page.getByTestId('format').selectOption('bmp2');
  await saveProfile(page, 'Portable offline');
  const path = info.outputPath('offline-profile.json');
  await (await exportProfileFile(page)).saveAs(path);
  await page.close();

  const receiving = await browser.newContext({ acceptDownloads: true });
  try {
    const preparation = await receiving.newPage();
    await open(preparation, url);
    await openTool(preparation, 'offline');
    await prepare(preparation);
    await preparation.close();
    await receiving.setOffline(true);

    const reopened = await receiving.newPage();
    await open(reopened, url);
    expect(await reopened.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(`${url}sw.js`);
    await openProfiles(reopened);
    await expect(reopened.getByText('No profiles for this model and output mode.')).toBeVisible();
    await closeProfiles(reopened);
    await addFiles(reopened, [{ name: 'offline.png', mimeType: 'image/png', buffer: quadrants() }]);
    await waitReady(reopened, 1);
    const dialog = await openProfileFile(reopened, path);
    await expect(dialog.getByText('80 × 120 px', { exact: true })).toBeVisible();
    await dialog.getByRole('button', { name: 'Save', exact: true }).click();
    await reopened.getByRole('combobox', { name: 'Processing profiles' }).selectOption({ label: 'Portable offline' });
    await waitPreview(reopened, '480 × 800');
    await expect(reopened.getByTestId('format')).toHaveValue('auto');
    await reopened.getByRole('button', { name: 'Apply profile', exact: true }).click();
    await closeProfiles(reopened);
    await waitPreview(reopened, '80 × 120');

    const [download] = await Promise.all([reopened.waitForEvent('download'), reopened.getByTestId('download-one').click()]);
    expect(download.suggestedFilename()).toBe('offline.bmp');
    const bytes = await downloadBytes(download);
    const header = parseBmp(bytes);
    expect(header).toMatchObject({ width: 80, height: 120, bpp: 2, palette: [0, 85, 170, 255] });
    const points = [[10, 10], [70, 10], [10, 100], [70, 100]] as const;
    expect(points.map(([x, y]) => bmpPixel(bytes, header, x, y))).toEqual([85, 170, 0, 255]);
    expect(await downloadBytes(await exportProfileFile(reopened))).toEqual(await readFile(path));
  } finally {
    await receiving.close();
  }
});

test('preparing in one tab updates the offline status of an already open tab', async ({ page, context }) => {
  await open(page);
  await openTool(page, 'offline');
  await expect(button(page)).toBeEnabled();

  const secondTab = await context.newPage();
  await open(secondTab, page.url());
  await openTool(secondTab, 'offline');
  await prepare(secondTab);

  await context.setOffline(true);
  await expect(status(page)).toHaveText(READY);
  await expect(button(page, 'Check for offline updates')).toBeVisible();
});

test('a claimed tab can verify and update its offline build with stale activation state', async ({ page, context }) => {
  await page.addInitScript(() => {
    // WebKit can leave the controller object in activating in another tab.
    // Preserve the real worker, messaging, registration and cache.
    const state = Object.getOwnPropertyDescriptor(ServiceWorker.prototype, 'state')!;
    Object.defineProperty(ServiceWorker.prototype, 'state', {
      ...state,
      get(this: ServiceWorker) {
        const actual = state.get!.call(this);
        return actual === 'activated' && navigator.serviceWorker.controller === this ? 'activating' : actual;
      },
    });
  });
  await open(page);
  await openTool(page, 'offline');
  await expect(button(page)).toBeEnabled();

  const secondTab = await context.newPage();
  await open(secondTab, page.url());
  await openTool(secondTab, 'offline');
  await prepare(secondTab);

  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller?.state)).toBe('activating');
  await expect(status(page)).toHaveText(READY);
  await prepare(page, 'Check for offline updates');
  await context.setOffline(true);
  const reopened = await context.newPage();
  await open(reopened, page.url());
  await openTool(reopened, 'offline');
  await expect(status(reopened)).toHaveText(READY);
});

test('a missing required asset prevents readiness and preparation can be retried', async ({ page, site }) => {
  const decoder = (await readdir(join(DIST, 'assets'))).find((name) => name.startsWith('libheif-bundle-') && name.endsWith('.js'))!;
  let release!: () => void;
  const held = new Promise<void>((resolve) => { release = resolve; });
  site.fail(`assets/${decoder}`, async () => {
    await held;
    return { status: 404 };
  });
  await open(page, site.url);
  await openTool(page, 'offline');
  try {
    await button(page).click();
    await expect(status(page)).toHaveText('Preparing files for offline use…');
  } finally {
    release();
  }
  await expect(status(page)).toContainText('Offline preparation failed.');
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.active ?? null)).toBeNull();
  const bytes = await readFile(join(DIST, 'assets', decoder));
  site.fail(`assets/${decoder}`, async () => ({ status: 200, body: bytes, mime: 'text/html' }));
  await button(page, RETRY).click();
  await expect(status(page)).toContainText('Offline preparation failed.');
  expect(await page.evaluate(() => caches.keys())).toEqual([]);
  site.restore();
  await prepare(page, RETRY);
});

test('exhausted storage prevents readiness and an evicted build can be prepared again', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'The test sets a temporary Chromium storage quota.');
  await open(page);
  await openTool(page, 'offline');
  const session = await context.newCDPSession(page);
  const origin = new URL(page.url()).origin;
  await session.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1024 });
  await button(page).click();
  await expect(status(page)).toContainText('available browser storage');
  await session.send('Storage.overrideQuotaForOrigin', { origin });
  await prepare(page, RETRY);
  await page.keyboard.press('Escape');
  await saveProfile(page, 'Stored outside the cache');

  const names = await page.evaluate(() => caches.keys());
  expect(names).toHaveLength(1);
  await page.evaluate((name) => caches.delete(name), names[0]!);
  await page.reload();
  await openProfiles(page);
  await expect(page.getByRole('combobox', { name: 'Processing profiles' }).locator('option')).toHaveText(['Choose a profile', 'Stored outside the cache']);
  await closeProfiles(page);
  await openTool(page, 'offline');
  await prepare(page);
  expect(await page.evaluate(() => caches.keys())).toEqual(names);
});

test('an incomplete update keeps A available until the full B build can activate', async ({ page, context, site, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'The update test traces Chromium Service Worker responses.');
  const bDir = info.outputPath('build-b');
  await build({
    logLevel: 'error',
    build: { outDir: bDir, emptyOutDir: true },
    plugins: [{
      name: 'test-build-b-tagline',
      transform: (code, id) => id.endsWith('/src/i18n/locales/en.ts') ? code.replace(TAGLINE, TAGLINE_B) : undefined,
    }],
    worker: { plugins: () => [{
      name: 'test-build-b-decoder',
      transform: (code, id) => id.endsWith('/src/worker/heic.worker.ts')
        ? code.replace('WebAssembly is not available', 'Build B requires WebAssembly') : undefined,
    }] },
  });
  await open(page, site.url);
  await openTool(page, 'offline');
  await page.evaluate(() => caches.open('inkdoze-offline-unrelated').then(() => undefined));
  await prepare(page);
  const a = page;
  await expect(a.locator('.tagline')).toHaveText(TAGLINE);
  expect(await a.evaluate(() => navigator.serviceWorker.controller?.scriptURL)).toBe(`${site.url}sw.js`);
  const cacheA = (await a.evaluate(() => caches.keys())).find((name) => /^inkdoze-offline-[a-f0-9]{64}$/.test(name))!;
  expect(cacheA).toBeTruthy();

  await site.publish(bDir);
  const assetsB = await readdir(join(bDir, 'assets'));
  const entryB = assetsB.find((name) => /^index-.*\.js$/.test(name))!;
  const decoderB = assetsB.find((name) => /^heic\.worker-.*\.js$/.test(name))!;
  expect(await readdir(join(DIST, 'assets'))).not.toContain(decoderB);
  site.fail(`assets/${entryB}`, async () => ({ status: 404 }));
  await button(a, 'Check for offline updates').click();
  await expect(status(a)).toContainText('Offline preparation failed.');

  await context.setOffline(true);
  const secondA = await context.newPage();
  await open(secondA, site.url);
  await expect(secondA.locator('.tagline')).toHaveText(TAGLINE);
  await context.setOffline(false);

  site.fail(`assets/${entryB}`, async () => ({ status: 200, body: '// a different JavaScript file' }));
  await button(a, RETRY).click();
  await expect(status(a)).toContainText('Offline preparation failed.');
  site.restore();
  await button(a, RETRY).click();
  await expect(status(a)).toContainText('Update saved. Close all InkDoze tabs');
  await a.keyboard.press('Escape');
  const cachedA = context.waitForEvent('response', (response) =>
    /\/heic\.worker-[\w-]+\.js$/.test(response.url()) && response.fromServiceWorker());
  await exportPortrait(a, 'wasm');
  expect((await cachedA).url()).not.toContain(decoderB);
  await a.close();
  expect(await secondA.evaluate(async () => (await navigator.serviceWorker.getRegistration())?.waiting?.state)).toBe('installed');
  await secondA.close();

  const probe = await context.newPage();
  const response = await probe.goto(new URL('/probe', site.url).href);
  expect(response?.fromServiceWorker()).toBe(false);
  await expect.poll(() => probe.evaluate(async (scope) => {
    const registration = await navigator.serviceWorker.getRegistration(scope);
    return registration?.active?.state === 'activated' ? await caches.keys() : [];
  }, site.url)).toEqual(['inkdoze-offline-unrelated', expect.stringMatching(/^inkdoze-offline-[a-f0-9]{64}$/)]);
  expect(await probe.evaluate((name) => caches.has(name), cacheA)).toBe(false);

  await context.setOffline(true);
  const b = await context.newPage();
  const cachedB = context.waitForEvent('response', (result) => result.url().endsWith(entryB) && result.fromServiceWorker());
  await open(b, site.url);
  await cachedB;
  await expect(b.locator('.tagline')).toHaveText(TAGLINE_B);
  await openTool(b, 'offline');
  await expect(status(b)).toHaveText(READY);
  await b.keyboard.press('Escape');
  const cachedDecoderB = context.waitForEvent('response', (result) => result.url().endsWith(decoderB) && result.fromServiceWorker());
  await exportPortrait(b, 'wasm');
  await cachedDecoderB;
});
