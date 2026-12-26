import { writeFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';
import { LIMITS } from '../src/io/limits.ts';
import { DRAFT_DB_NAME, type DraftRecord } from '../src/ui/draft.ts';
import { addFiles, openDraft, quadrants, waitReady } from './helpers.ts';

const empty = 'No draft is saved in this browser.';
const replaceSaved = 'Replace the saved draft with the open batch?';
const replaceOpen = 'Replace the open batch with the saved draft? Unsaved edits in the open batch will be lost.';

function action(dialog: Locator, name: string) {
  return dialog.getByRole('button', { name, exact: true });
}

async function confirm(button: Locator, message: string, accept = true) {
  const [prompt] = await Promise.all([
    button.page().waitForEvent('dialog').then(async (dialog) => {
      const observed = { type: dialog.type(), message: dialog.message() };
      if (accept) await dialog.accept();
      else await dialog.dismiss();
      return observed;
    }),
    button.click(),
  ]);
  expect(prompt).toEqual({ type: 'confirm', message });
}

async function importPng(page: Page, name: string) {
  await addFiles(page, [{ name, mimeType: 'image/png', buffer: quadrants(64, 48) }]);
  await waitReady(page, 1);
}

async function saveOriginal(page: Page) {
  await importPng(page, 'original.png');
  const dialog = await openDraft(page);
  await action(dialog, 'Save draft').click();
  await expect(dialog.getByRole('status')).toHaveText('Draft saved.');
  await page.reload();
}

async function expectOriginalRestores(page: Page) {
  await page.reload();
  const dialog = await openDraft(page);
  await action(dialog, 'Restore draft').click();
  await expect(dialog.getByRole('status')).toHaveText('Draft restored.');
  await page.keyboard.press('Escape');
  await waitReady(page, 1);
  await expect(page.getByRole('textbox', { name: 'File name for original.png', exact: true })).toHaveValue('original');
}

/** Use a valid PNG with a private ancillary chunk to vary file size without changing its pixels. */
function pngWithPadding(bytes: number): Buffer {
  const png = quadrants(64, 48);
  const chunk = Buffer.alloc(bytes - png.length);
  chunk.writeUInt32BE(chunk.length - 12, 0);
  chunk.write('paDd', 4);
  chunk.writeUInt32BE(crc32(chunk.subarray(4, -4)), chunk.length - 4);
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
}

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('inkdoze.locale', 'en'));
  await page.goto('./');
});

test('saves explicitly, confirms replacement and restores or deletes the draft on demand', async ({ page }) => {
  await importPng(page, 'unsaved.png');
  await page.reload();
  await expect(page.locator('.file-item')).toHaveCount(0);
  let dialog = await openDraft(page);
  await action(dialog, 'Restore draft').click();
  await expect(dialog.getByRole('status')).toHaveText(empty);
  await page.keyboard.press('Escape');

  await saveOriginal(page);
  await importPng(page, 'current.png');
  dialog = await openDraft(page);
  await confirm(action(dialog, 'Save draft'), replaceSaved, false);
  await confirm(action(dialog, 'Restore draft'), replaceOpen, false);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('textbox', { name: 'File name for current.png', exact: true })).toHaveValue('current');

  dialog = await openDraft(page);
  await confirm(action(dialog, 'Restore draft'), replaceOpen);
  await expect(dialog.getByRole('status')).toHaveText('Draft restored.');
  await page.keyboard.press('Escape');
  const name = page.getByRole('textbox', { name: 'File name for original.png', exact: true });
  await name.fill('replacement');
  dialog = await openDraft(page);
  await confirm(action(dialog, 'Save draft'), replaceSaved);
  await expect(dialog.getByRole('status')).toHaveText('Draft saved.');

  await page.reload();
  await expect(page.locator('.file-item')).toHaveCount(0);
  dialog = await openDraft(page);
  await action(dialog, 'Restore draft').click();
  await expect(dialog.getByRole('status')).toHaveText('Draft restored.');
  await action(dialog, 'Delete draft').click();
  await expect(dialog.getByRole('status')).toHaveText('Draft deleted.');
  await page.keyboard.press('Escape');
  await expect(name).toHaveValue('replacement');

  await page.reload();
  await expect(page.locator('.file-item')).toHaveCount(0);
  dialog = await openDraft(page);
  await action(dialog, 'Restore draft').click();
  await expect(dialog.getByRole('status')).toHaveText(empty);
});

test('accepts a 100 MiB original and rejects one extra byte before decoding', async ({ page }, info) => {
  const size = 100 * 1024 * 1024;
  const exact = info.outputPath('exact.png');
  const over = info.outputPath('over.png');
  const padded = pngWithPadding(size);
  await writeFile(exact, padded);
  await writeFile(over, padded);
  await writeFile(over, new Uint8Array(1), { flag: 'a' });
  await page.getByTestId('file-input').setInputFiles([exact, over]);
  await waitReady(page, 1);
  await expect(page.locator('.file-item[data-status="error"]')).toContainText('File is larger than 100 MiB.');
  await expect(page.locator('.file-item[data-status="ready"]')).toContainText('64 × 48');
});

test('enforces the application limit on total original bytes and keeps the previous draft', async ({ page }, info) => {
  await saveOriginal(page);
  const padded = pngWithPadding(Math.floor(LIMITS.maxDraftBytes / 3) + 1);
  const paths = ['a.png', 'b.png', 'c.png'].map((name) => info.outputPath(name));
  await Promise.all(paths.map((path) => writeFile(path, padded)));
  await page.getByTestId('file-input').setInputFiles(paths);
  await waitReady(page, 3);

  const dialog = await openDraft(page);
  await action(dialog, 'Save draft').click();
  await expect(dialog.getByRole('alert')).toHaveText(`A draft can hold up to ${LIMITS.maxDraftBytes / 1048576} MiB of original files.`);
  await expectOriginalRestores(page);
});

test('keeps the previous draft after a simulated IndexedDB quota rejection', async ({ page }) => {
  await saveOriginal(page);
  await importPng(page, 'replacement.png');
  await page.evaluate((name) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      if (this.transaction.db.name === name) {
        IDBObjectStore.prototype.put = put;
        throw new DOMException('Simulated IndexedDB quota rejection', 'QuotaExceededError');
      }
      return put.call(this, value, key);
    };
  }, DRAFT_DB_NAME);

  const dialog = await openDraft(page);
  await confirm(action(dialog, 'Save draft'), replaceSaved);
  await expect(dialog.getByRole('alert')).toContainText('Browser storage quota exceeded.');
  await expectOriginalRestores(page);
});

test('keeps the previous draft when the replacement transaction aborts before commit', async ({ page }) => {
  await saveOriginal(page);
  await importPng(page, 'replacement.png');
  await page.evaluate((name) => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key);
      if (this.transaction.db.name === name) {
        IDBObjectStore.prototype.put = put;
        request.addEventListener('success', () => this.transaction.abort(), { once: true });
      }
      return request;
    };
  }, DRAFT_DB_NAME);

  const dialog = await openDraft(page);
  await confirm(action(dialog, 'Save draft'), replaceSaved);
  await expect(dialog.getByRole('alert')).toHaveText('Could not save the draft.');
  await expectOriginalRestores(page);
});

for (const damage of ['version', 'settings', 'image', 'undefined value'] as const) {
  test(`reports invalid draft ${damage} before replacing the workspace`, async ({ page }) => {
    await addFiles(page, ['early.png', 'late.png'].map((name) => ({ name, mimeType: 'image/png', buffer: quadrants(64, 48) })));
    await waitReady(page, 2);
    let dialog = await openDraft(page);
    await action(dialog, 'Save draft').click();
    await expect(dialog.getByRole('status')).toHaveText('Draft saved.');
    await page.reload();
    await importPng(page, 'current.png');
    await page.evaluate(({ name, damage }) => new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(name);
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction('draft', 'readwrite');
        const store = tx.objectStore('draft');
        const read = store.get('current');
        read.onsuccess = () => {
          const value = read.result as DraftRecord;
          if (damage === 'version') value.version++;
          if (damage === 'settings') Object.assign(value.batch, { fit: 7 });
          if (damage === 'image') value.images[1]!.source.bytes = new TextEncoder().encode('damaged bytes').buffer;
          store.put(damage === 'undefined value' ? undefined : value, 'current');
        };
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onabort = () => { db.close(); reject(tx.error); };
      };
    }), { name: DRAFT_DB_NAME, damage });

    dialog = await openDraft(page);
    const restore = action(dialog, 'Restore draft');
    if (damage === 'image') await confirm(restore, replaceOpen);
    else await restore.click();
    await expect(dialog.getByRole('alert')).toHaveText('The saved draft is damaged or incompatible with this version of InkDoze.');
    await page.keyboard.press('Escape');
    await waitReady(page, 1);
    await expect(page.getByRole('textbox', { name: 'File name for current.png', exact: true })).toHaveValue('current');
    await expect(page.getByTestId('download-one')).toBeEnabled();
  });
}
