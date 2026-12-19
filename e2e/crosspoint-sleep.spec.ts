import { expect, test, type Page } from '@playwright/test';
import { addFiles, bmpPixel, closeProfiles, downloadBytes, exportProfileFile, makePng, openManual, parseBmp, readZip, saveProfile, selectDevice, setCustomSize, waitPreview, waitReady } from './helpers.ts';

const SHADES = [0, 85, 170, 255] as const;
const DISPLAYS = [
  { model: 'X3', width: 528, height: 792 },
  { model: 'X4', width: 480, height: 800 },
] as const;

/** Four reference swatches above a flat midtone for checking dithering. */
function swatches(width: number, height: number) {
  return makePng(width, height, (x, y) => {
    const gray = y < height / 2 ? SHADES[Math.floor(4 * x / width)]! : 128;
    return [gray, gray, gray, 255];
  });
}

const png = (name: string, buffer: Buffer) => ({ name, buffer, mimeType: 'image/png' });

async function downloadFile(page: Page, button: string) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: button, exact: true }).click(),
  ]);
  return { name: download.suggestedFilename(), bytes: await downloadBytes(download) };
}

function expectSleepBmp(bytes: Buffer, width: number, height: number) {
  const header = parseBmp(bytes);
  expect(header).toMatchObject({ width, height, bpp: 2, compression: 0, offset: 70, palette: SHADES, fileSize: bytes.length });
  expect(bytes.readInt32LE(22)).toBe(height);
  expect([...bytes.subarray(54, 70)]).toEqual(SHADES.flatMap((shade) => [shade, shade, shade, 0]));
  expect(bytes.length).toBe(header.offset + header.stride * height);
  return header;
}

async function expectPreviewPixels(page: Page, bytes: Buffer, header: ReturnType<typeof parseBmp>) {
  const { width, height } = header;
  const grayscale = Buffer.alloc(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) grayscale[y * width + x] = bmpPixel(bytes, header, x, y);
  }
  await expect.poll(() => page.getByTestId('preview-canvas').evaluate((canvas: HTMLCanvasElement, { width, height, grayscale }) => {
    if (canvas.width !== width || canvas.height !== height) return `Preview is ${canvas.width} × ${canvas.height}`;
    const pixels = canvas.getContext('2d')!.getImageData(0, 0, width, height).data;
    const expected = atob(grayscale);
    for (let i = 0; i < expected.length; i++) {
      const shade = expected.charCodeAt(i);
      const p = i * 4;
      if (pixels[p] !== shade || pixels[p + 1] !== shade || pixels[p + 2] !== shade || pixels[p + 3] !== 255) {
        return `Preview differs from the BMP at (${i % width}, ${Math.floor(i / width)})`;
      }
    }
    return null;
  }, { width, height, grayscale: grayscale.toString('base64') })).toBeNull();
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('inkdoze.locale', 'en');
  });
  await page.goto('./');
  await openManual(page);
});

test('saves the full-screen settings while an oversized standard export is configured', async ({ page }) => {
  await setCustomSize(page, 8192, 8192);
  const mode = page.getByTestId('output-mode');
  await mode.selectOption('crosspoint-sleep');
  await addFiles(page, [png('swatches.png', swatches(120, 200))]);
  await waitReady(page, 1);
  await waitPreview(page, '480 × 800');

  await saveProfile(page, 'Full-screen BMP');
  const profile = JSON.parse((await downloadBytes(await exportProfileFile(page))).toString('utf8'));
  expect(profile).toMatchObject({
    version: 1, outputMode: 'standard', deviceId: 'xteink-x4',
    settings: { target: 'device', format: 'bmp2', colorMode: 'grayscale', levels: 4 },
  });
  await closeProfiles(page);
  await mode.selectOption('standard');
  await expect(page.getByRole('radio', { name: 'Custom', exact: true })).toBeChecked();
  await expect(page.getByTestId('custom-width')).toHaveValue('8192');
  await expect(page.getByTestId('custom-height')).toHaveValue('8192');
});

for (const { model, deviceId, stock } of [
  { model: 'X4 Pro', deviceId: 'xteink-x4-pro', stock: 'xteink-stock-official' },
  { model: 'X4 Classic', deviceId: 'xteink-x4-classic', stock: 'xteink-stock-community' },
]) {
  test(`${model} exports sleep.bmp and a two-image .sleep ZIP, then switches to stock firmware`, async ({ page }) => {
    await selectDevice(page, model, deviceId);
    await page.getByTestId('output-mode').selectOption('crosspoint-sleep');
    await addFiles(page, [png('swatches.png', swatches(480, 800))]);
    await waitReady(page, 1);
    await page.getByTestId('auto-tone').uncheck();

    const single = await downloadFile(page, 'Download sleep.bmp');
    expect(single.name).toBe('sleep.bmp');
    const header = expectSleepBmp(single.bytes, 480, 800);
    expect(SHADES.map((_, i) => bmpPixel(single.bytes, header, 60 + i * 120, 200))).toEqual(SHADES);

    await addFiles(page, [png('square.png', swatches(320, 320))]);
    await waitReady(page, 2);
    const batch = await downloadFile(page, 'Download sleep ZIP');
    expect(batch.name).toBe(`inkdoze-${deviceId}-sleep.zip`);
    const files = readZip(batch.bytes);
    expect(files.map(({ name }) => name)).toEqual(['.sleep/swatches.bmp', '.sleep/square.bmp']);
    for (const { data } of files) expectSleepBmp(data, 480, 800);
    expect(files[0]!.data.equals(single.bytes)).toBe(true);

    await page.getByTestId('open-install').click();
    await page.getByRole('radio', { name: 'Xteink stock firmware', exact: true }).press('Space');
    await expect(page.getByTestId('install-method')).toHaveAttribute('data-method', stock);
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('output-mode')).toHaveValue('standard');
    const image = await downloadFile(page, 'Download image');
    expect(parseBmp(image.bytes)).toMatchObject({ width: 480, height: 800, bpp: 24 });
  });
}

for (const { model, width, height } of DISPLAYS) {
  const deviceId = `xteink-${model.toLowerCase()}`;

  test(`${model} downloads a screen-sized sleep.bmp with four gray shades`, async ({ page }) => {
    await selectDevice(page, model, deviceId);
    await addFiles(page, [png('swatches.png', swatches(width, height))]);
    await waitReady(page, 1);
    await page.getByRole('radio', { name: 'This image only', exact: true }).press('Space');
    await page.getByTestId('auto-tone').uncheck();
    await setCustomSize(page, 211, 303);
    await page.getByTestId('format').selectOption('jpeg');
    await page.getByRole('radio', { name: '2 (black and white)', exact: true }).press('Space');

    await page.getByTestId('open-install').click();
    await page.getByRole('radio', { name: 'CrossPoint full-screen sleep image', exact: true }).press('Space');
    await expect(page.getByTestId('output-mode')).toHaveValue('crosspoint-sleep');
    await expect(page.getByTestId('install-method')).toContainText('A root-level sleep.bmp takes priority over .sleep/.');
    await page.keyboard.press('Escape');
    await expect(page.getByTestId('format')).toHaveCount(0);
    await expect(page.getByTestId('download-all')).toHaveCount(0);
    await waitPreview(page, `${width} × ${height}`);

    const { name, bytes } = await downloadFile(page, 'Download sleep.bmp');
    expect(name).toBe('sleep.bmp');
    const header = expectSleepBmp(bytes, width, height);
    const y = Math.floor(height / 4);
    expect(SHADES.map((_, i) => bmpPixel(bytes, header, Math.floor((i + 0.5) * width / 4), y))).toEqual(SHADES);
    await expectPreviewPixels(page, bytes, header);

    await page.getByTestId('output-mode').selectOption('standard');
    await expect(page.getByTestId('format')).toHaveValue('jpeg');
    await expect(page.getByRole('radio', { name: '2 (black and white)', exact: true })).toBeChecked();
    await waitPreview(page, '211 × 303');
  });

  test(`${model} downloads a .sleep ZIP with safe names and per-image processing`, async ({ page }) => {
    await selectDevice(page, model, deviceId);
    const source = swatches(320, 320);
    const names = ['swatches.png', 'SWATCHES.PNG', 'swatches-2.png', 'reserved.png', 'Снег.png', 'СНЕГ.PNG', 'Été.png'];
    await addFiles(page, names.map((name) => png(name, source)));
    await waitReady(page, names.length);
    await page.getByTestId('output-mode').selectOption('crosspoint-sleep');
    await page.getByTestId('auto-tone').uncheck();

    const reservedName = page.getByRole('textbox', { name: 'File name for reserved.png', exact: true });
    await reservedName.fill('../AUX.txt');
    await reservedName.blur();
    await page.getByRole('button', { name: 'Select swatches-2.png', exact: true }).click();
    await page.getByRole('button', { name: 'Crop', exact: true }).click();
    const crop = page.getByTestId('crop-rect');
    await expect(crop).toBeVisible();
    for (let i = 0; i < 3; i++) await crop.press('ArrowRight');
    await page.getByTestId('crop-apply').click();
    await page.getByRole('radio', { name: 'This image only', exact: true }).press('Space');
    await page.getByRole('checkbox', { name: 'Invert', exact: true }).check();
    await page.getByRole('radio', { name: 'Floyd–Steinberg', exact: true }).press('Space');

    const single = await downloadFile(page, 'Download sleep.bmp');
    const header = expectSleepBmp(single.bytes, width, height);
    await expectPreviewPixels(page, single.bytes, header);

    const batch = await downloadFile(page, 'Download sleep ZIP');
    expect(batch.name).toBe(`inkdoze-${deviceId}-sleep.zip`);
    const files = readZip(batch.bytes);
    expect(files.map(({ name }) => name)).toEqual([
      '.sleep/swatches.bmp', '.sleep/SWATCHES-2.bmp', '.sleep/swatches-2-2.bmp', '.sleep/image.bmp',
      '.sleep/image-2.bmp', '.sleep/image-3.bmp', '.sleep/Ete.bmp',
    ]);
    for (const { data } of files) expectSleepBmp(data, width, height);
    expect(files[1]!.data.equals(files[0]!.data)).toBe(true);
    expect(files[2]!.data.equals(single.bytes)).toBe(true);

    const shadeAt = (bytes: Buffer, u: number, v: number) => bmpPixel(bytes, header, Math.floor(width * u), Math.floor(height * v));
    // The rightward crop moves the first sample from the second swatch to the third.
    expect([shadeAt(files[0]!.data, 0.475, 0.25), shadeAt(files[0]!.data, 0.7, 0.25)]).toEqual([85, 170]);
    expect([shadeAt(single.bytes, 0.475, 0.25), shadeAt(single.bytes, 0.7, 0.25)]).toEqual([85, 85]);
    const midtone = Array.from({ length: 16 }, (_, i) => shadeAt(single.bytes, 0.6 + i / width, 0.75));
    expect(new Set(midtone)).toEqual(new Set([85, 170]));
  });
}
