import { readFileSync } from 'node:fs';
import { expect, Page, test } from '@playwright/test';

/** A custom board, through the real UI and API: start, edit, catch an error, export to KiCad. */

async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with GitHub' }).click();
  await page.locator('#authorize').click();
  const choose = page.getByTestId('choose-individual');
  await expect(choose.or(page.getByRole('heading', { name: /Welcome back/ }))).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  await expect(page).toHaveURL(/\/dashboard/);
}

test('a custom board goes from the starter to a KiCad project', async ({ page }, testInfo) => {
  test.setTimeout(420_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  const created = await page.request.post('/api/v1/projects', { data: { name: '24 V controller' } });
  expect(created.ok()).toBe(true);
  const project = await created.json();

  await page.goto(`/projects/${project.id}/circuit`);
  await page.getByTestId('start-custom-board').click();
  await expect(page.getByTestId('custom-board')).toBeVisible();
  await expect(page.getByTestId('cb-status')).toHaveText('No errors', { timeout: 20_000 });
  // The board view: every part drawn on the board, placed automatically.
  await expect(page.getByTestId('board-canvas')).toBeVisible();
  await expect(page.locator('[data-part]')).toHaveCount(30);
  await page.screenshot({ path: testInfo.outputPath('0-board.png'), fullPage: true });

  // Drag the buck converter somewhere else, then turn it.
  const box = (await page.locator('[data-part="buck/U1"] rect.pad').first().boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 150, box.y + box.height / 2 + 120, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-part="buck/U1"]')).toHaveClass(/selected/);
  await page.getByTestId('rotate-part').click({ timeout: 10_000 });
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  await expect
    .poll(async () => {
      const saved = await (await page.request.get(`/api/v1/projects/${project.id}`)).json();
      return saved.spec.custom_board.placement?.['buck/U1']?.rotation;
    })
    .toBe(90);
  await page.screenshot({ path: testInfo.outputPath('0-board-moved.png'), fullPage: true });

  await page.getByTestId('mode-design').click();
  await expect(page.locator('[data-block]')).toHaveCount(4);
  // The parts left to choose are reported, not passed.
  await expect(page.getByTestId('cb-checks')).toContainText('choose a product');
  await page.screenshot({ path: testInfo.outputPath('1-starter.png'), fullPage: true });

  // A 3-pin header and a relay net from the controller's PD7 to its pin 1.
  await page.getByTestId('add-connector').selectOption('header-3');
  const form = page.getByTestId('new-net');
  await form.locator('input').fill('RELAY1');
  await form.locator('select').nth(0).selectOption({ label: 'Controller · PD7' });
  await form.locator('select').nth(1).selectOption({ label: 'J3 · pin 1' });
  await form.getByRole('button', { name: 'Add net' }).click();
  await expect(page.locator('[data-net="RELAY1"]')).toContainText('Controller · PD7');

  // Any part from KiCad's library: a resistor, found by search, with a 0603 footprint.
  await page.getByTestId('add-library-part').click();
  await page.getByTestId('part-search').fill('10k resistor');
  await page.getByTestId('part-results').getByRole('button', { name: /^Device:R / }).first().click();
  await page.getByTestId('part-value').fill('1k');
  await page.getByTestId('footprint-search').fill('0603');
  await page.getByTestId('footprint-results').getByRole('button', { name: /^Resistor_SMD:R_0603_1608Metric / }).click();
  await page.getByTestId('add-part').click();
  await expect(page.getByTestId('cb-connectors')).toContainText('R1');
  await form.locator('input').fill('LED');
  await form.locator('select').nth(0).selectOption({ label: 'Controller · PB1' });
  await form.locator('select').nth(1).selectOption({ label: 'R1 · pin 1' });
  await form.getByRole('button', { name: 'Add net' }).click();
  await expect(page.locator('[data-net="LED"]')).toContainText('R1 · pin 1');
  await expect(page.getByTestId('cb-checks')).toContainText("comes from KiCad's library");

  // A 3.3 V supply can't run the ATmega328P at 16 MHz: an error, and no export.
  await page.locator('[data-block="buck"] select').selectOption({ label: '3.3 V' });
  await expect(page.getByTestId('cb-status')).toHaveText(/errors/, { timeout: 20_000 });
  await expect(page.getByTestId('cb-checks')).toContainText('4.5–5.5 V');
  await expect(page.getByTestId('kicad-download')).toBeDisabled();
  await page.screenshot({ path: testInfo.outputPath('2-error.png'), fullPage: true });
  await page.locator('[data-block="buck"] select').selectOption({ label: '5 V' });
  await expect(page.getByTestId('cb-status')).toHaveText('No errors', { timeout: 20_000 });

  const [download] = await Promise.all([page.waitForEvent('download'), page.getByTestId('kicad-download').click()]);
  expect(download.suggestedFilename()).toBe('24-v-controller-kicad.zip');
  const zip = readFileSync(await download.path());
  expect(zip.subarray(0, 2).toString()).toBe('PK');

  // Routed by Freerouting and checked by KiCad on the server, when it has them.
  const fabricate = page.getByTestId('fabricate');
  if (await fabricate.isEnabled()) {
    // Route in the board view first, and look at the tracks.
    await page.getByTestId('mode-board').click();
    await page.getByTestId('route-board').click();
    await expect(page.getByTestId('route-summary')).toContainText('Every connection routed', { timeout: 300_000 });
    await expect(page.locator('line.track').first()).toBeAttached();
    await page.screenshot({ path: testInfo.outputPath('4-routed.png'), fullPage: true });
    await page.getByTestId('show-bottom').uncheck();
    await expect(page.locator('line.track.back')).toHaveCount(0);
    await page.screenshot({ path: testInfo.outputPath('4-routed-top.png'), fullPage: true });
    await page.getByTestId('mode-design').click();

    const [factory] = await Promise.all([
      page.waitForEvent('download', { timeout: 300_000 }),
      fabricate.click(),
    ]);
    expect(factory.suggestedFilename()).toBe('24-v-controller-fabrication.zip');
    const files = readFileSync(await factory.path()).toString('latin1');
    expect(files).toContain('board/fabrication/board-F_Cu.gtl');
    expect(files).toContain('board/fabrication/board-PTH.drl');
    await expect(page.getByTestId('cb-message')).toContainText('Routed and checked');
  }

  // Saved with the project.
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
  await page.reload();
  // The board view opens first; the placement survived the reload.
  await expect(page.locator('[data-part="buck/U1"]')).toHaveAttribute('transform', /rotate\(-90\)/);
  await page.getByTestId('mode-design').click();
  await expect(page.locator('[data-net="RELAY1"]')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('3-reloaded.png'), fullPage: true });
  expect(errors).toEqual([]);
});
