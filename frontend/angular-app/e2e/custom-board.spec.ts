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
  await expect(page.getByTestId('kicad-download')).toHaveAttribute('title', /draft/);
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

test('My Projects starts a new custom board in one click', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  await page.goto('/projects');
  await page.getByTestId('new-project').click();
  await page.getByTestId('method-manual').click();
  await page.getByTestId('type-industrial').click();
  await page.getByTestId('new-board-industrial').click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}\/circuit$/);
  await expect(page.getByTestId('board-canvas')).toBeVisible();
  await expect(page.locator('[data-part]')).toHaveCount(30);
  await expect(page.getByTestId('cb-status')).toHaveText('No errors', { timeout: 20_000 });
  expect(errors).toEqual([]);
});

test('the board can be seen in 3D, from several sides, with its parts', async ({ page }) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  await page.goto('/projects');
  await page.getByTestId('new-project').click();
  await page.getByTestId('method-manual').click();
  await page.getByTestId('type-industrial').click();
  await page.getByTestId('new-board-monitoring').click();
  await expect(page.getByTestId('board-canvas')).toBeVisible();
  await page.getByTestId('mode-3d').click();
  await expect(page.getByTestId('board-3d-canvas')).toBeVisible();
  // Turning layers and the camera does not break the scene.
  await page.getByTestId('board-3d-top').click();
  await page.getByTestId('board-3d-rear').click();
  await page.getByTestId('board-3d-angled').click();
  await page.getByTestId('board-3d-parts').uncheck();
  await page.getByTestId('board-3d-parts').check();
  // The canvas has been drawn on: it is not blank.
  const drawn = await page.getByTestId('board-3d-canvas').evaluate((c: HTMLCanvasElement) => {
    const copy = document.createElement('canvas');
    copy.width = c.width;
    copy.height = c.height;
    const ctx = copy.getContext('2d')!;
    ctx.drawImage(c, 0, 0);
    return ctx.getImageData(0, 0, copy.width, copy.height).data.some((v, i) => i % 4 !== 3 && v > 40);
  });
  expect(drawn).toBe(true);
  expect(errors).toEqual([]);
});

test('the board can be resized, reshaped and outlined from a DXF', async ({ page }, testInfo) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  await page.goto('/projects');
  await page.getByTestId('new-project').click();
  await page.getByTestId('method-manual').click();
  await page.getByTestId('type-industrial').click();
  await page.getByTestId('new-board-industrial').click();
  await expect(page.getByTestId('board-canvas')).toBeVisible();
  const id = page.url().split('/projects/')[1].split('/')[0];
  const outline = async () => (await (await page.request.get(`/api/v1/projects/${id}`)).json()).spec.custom_board.outline;

  // A standard size.
  await page.getByTestId('size-preset').selectOption({ label: 'Eurocard, 160 × 100' });
  await expect.poll(async () => [(await outline()).width_mm, (await outline()).height_mm]).toEqual([160, 100]);

  // Drag the corner handle in to make it smaller.
  await page.getByTestId('edit-outline').click();
  await page.locator('[data-handle="corner"]').scrollIntoViewIfNeeded();
  const handle = (await page.locator('[data-handle="corner"]').boundingBox())!;
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x - 120, handle.y - 60, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await outline()).width_mm).toBeLessThan(160);

  // A round board, then an L-shape with one corner moved.
  await page.getByTestId('shape-kind').selectOption('circle');
  await expect.poll(async () => (await outline()).shape).toBe('circle');
  await page.getByTestId('shape-kind').selectOption('l-shape');
  await expect.poll(async () => (await outline()).points.length).toBe(6);
  const before = (await outline()).points[2];
  await page.locator('[data-corner="2"]').scrollIntoViewIfNeeded();
  const corner = (await page.locator('[data-corner="2"]').boundingBox())!;
  await page.mouse.move(corner.x + corner.width / 2, corner.y + corner.height / 2);
  await page.mouse.down();
  await page.mouse.move(corner.x + 40, corner.y + 30, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await outline()).points[2]).not.toEqual(before);
  await page.screenshot({ path: testInfo.outputPath('5-l-shape.png'), fullPage: true });

  // An outline from an enclosure drawing: a circle 60 mm across.
  const dxf = '0\nSECTION\n2\nENTITIES\n0\nCIRCLE\n8\n0\n10\n0\n20\n0\n40\n30\n0\nENDSEC\n0\nEOF\n';
  await page.getByTestId('import-dxf').locator('input').setInputFiles({ name: 'case.dxf', mimeType: 'application/dxf', buffer: Buffer.from(dxf) });
  await expect(page.getByTestId('cb-message')).toContainText('case.dxf');
  await expect.poll(async () => Math.round((await outline()).width_mm)).toBe(60);
  await page.screenshot({ path: testInfo.outputPath('6-dxf.png'), fullPage: true });
  expect(errors).toEqual([]);
});

test('the circuit is drawn as a schematic, and symbols can be moved', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  const project = await (await page.request.post('/api/v1/projects', { data: { name: 'Schematic' } })).json();
  await page.goto(`/projects/${project.id}/circuit`);
  await page.getByTestId('start-custom-board').click();
  await page.getByTestId('mode-schematic').click();
  await expect(page.getByTestId('schematic-canvas')).toBeVisible({ timeout: 30_000 });
  // Every part is a symbol (the controller's power pins too); wires join them, ground is drawn as ground.
  expect(await page.locator('[data-symbol]').count()).toBeGreaterThanOrEqual(30);
  expect(await page.locator('line.wire').count()).toBeGreaterThan(3);
  expect(await page.locator('circle.dot').count()).toBeGreaterThan(0);
  expect(await page.locator('g.ground').count()).toBeGreaterThan(5);
  expect(await page.locator('g.rail').count()).toBeGreaterThan(5);
  await expect(page.locator('[data-symbol="buck/R1"] polyline').first()).toBeAttached();
  await page.getByTestId('cb-schematic').screenshot({ path: testInfo.outputPath('7-schematic.png') });

  await page.getByTestId('schematic-zoom-in').click();
  await page.getByTestId('schematic-zoom-in').click();
  await page.getByTestId('schematic-zoom-in').click();
  await page.getByTestId('schematic-scroll').screenshot({ path: testInfo.outputPath('7-schematic-zoomed.png') });
  await page.getByTestId('schematic-fit').click();

  // Drag a resistor: it lands on KiCad's 1.27 mm grid and is saved in the design.
  await page.locator('[data-symbol="buck/R1"] rect.hit').scrollIntoViewIfNeeded();
  const box = (await page.locator('[data-symbol="buck/R1"] rect.hit').boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 60, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator('[data-symbol="buck/R1"]')).toHaveClass(/selected/);
  await expect
    .poll(async () => {
      const saved = await (await page.request.get(`/api/v1/projects/${project.id}`)).json();
      const at = saved.spec.custom_board.schematic?.['buck/R1'];
      return at ? Math.abs(Math.round(at.x_mm / 1.27) * 1.27 - at.x_mm) < 1e-6 : null;
    })
    .toBe(true);
  await expect(page.getByTestId('reset-schematic')).toBeEnabled();
  await page.getByTestId('reset-schematic').click();
  await expect
    .poll(async () => Object.keys((await (await page.request.get(`/api/v1/projects/${project.id}`)).json()).spec.custom_board.schematic ?? {}).length)
    .toBe(0);
  expect(errors).toEqual([]);
});

test('the checks say which part fails first, at the temperature around the board', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  const project = await (await page.request.post('/api/v1/projects', { data: { name: 'Hot cabinet' } })).json();
  await page.goto(`/projects/${project.id}/circuit`);
  await page.getByTestId('start-custom-board').click();
  const risks = page.getByTestId('cb-risks');
  await expect(risks.locator('.risk').first()).toBeVisible({ timeout: 30_000 });
  // The 3.3 V regulator says how much current keeps it within its derated junction temperature.
  await expect(risks).toContainText('127 mA');
  await page.setViewportSize({ width: 1440, height: 2400 });
  await page.screenshot({ path: testInfo.outputPath('8-risks.png') });

  await page.getByTestId('ambient').fill('85');
  await page.getByTestId('ambient').press('Enter');
  await page.getByTestId('ambient').blur();
  await expect(risks).toContainText('64 mA', { timeout: 20_000 });
  await expect
    .poll(async () => (await (await page.request.get(`/api/v1/projects/${project.id}`)).json()).spec.custom_board.ambient_max_c)
    .toBe(85);
  await page.getByTestId('all-risks').click();
  await expect.poll(() => risks.locator('.risk').count()).toBeGreaterThan(6);
  await page.screenshot({ path: testInfo.outputPath('8-risks-hot.png') });
  expect(errors).toEqual([]);
});

test('My Projects starts a monitoring controller, with its code', async ({ page }, testInfo) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await signIn(page);
  await page.goto('/projects');
  await page.getByTestId('new-project').click();
  await page.getByTestId('method-manual').click();
  await page.getByTestId('type-industrial').click();
  await expect(page.getByTestId('new-board-monitoring')).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath('9-starters.png') });
  await page.getByTestId('new-board-monitoring').click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}\/circuit$/);
  await expect(page.getByTestId('board-canvas')).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('[data-part]')).toHaveCount(93);
  await expect(page.getByTestId('cb-status')).toHaveText('No errors', { timeout: 30_000 });
  await page.setViewportSize({ width: 1440, height: 1500 });
  await page.screenshot({ path: testInfo.outputPath('9-monitoring-board.png') });
  // The code came with it: the sketch, its settings and the pins from the wiring.
  const id = page.url().split('/')[4];
  const saved = await (await page.request.get(`/api/v1/projects/${id}`)).json();
  expect(saved.spec.firmware.files.map((f: { path: string }) => f.path).sort()).toEqual(['ardiground_pins.h', 'config.h', 'main.ino']);
  expect(saved.spec.firmware.libraries.map((l: { name: string }) => l.name)).toContain('TinyGSM');
  await page.getByRole('link', { name: 'Code' }).click();
  await expect(page.getByText('main.ino')).toBeVisible({ timeout: 20_000 });
  expect(errors).toEqual([]);
});
