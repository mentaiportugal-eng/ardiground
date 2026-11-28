import { readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import { expect, Page, test } from '@playwright/test';

/** The redesigned workspace, through the real UI and API. The model is a local stand-in. */
const POMODORO = 'A Pomodoro timer for kids with a colourful display, two buttons and a buzzer.';

async function signIn(page: Page): Promise<void> {
  await page.goto('/login');
  await page.getByRole('link', { name: 'Continue with GitHub' }).click();
  await page.locator('#authorize').click();
  // A new account picks Individual or Enterprise once, first.
  const choose = page.getByTestId('choose-individual');
  const home = page.getByRole('heading', { name: /Welcome back/ });
  await expect(choose.or(home)).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  await expect(page).toHaveURL(/\/dashboard/);
}

async function newProject(page: Page): Promise<string> {
  await page.goto('/create');
  await page.getByTestId('prompt').fill(POMODORO);
  await page.getByRole('button', { name: 'Generate Project' }).click();
  await page.getByRole('button', { name: 'Create My Project' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('project-name')).toBeVisible();
  return page.url();
}

async function saved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
}

function trackErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  return errors;
}

async function wire(page: Page, from: string, to: string): Promise<void> {
  await page.locator(`[data-pin="${from}"]`).click();
  await page.locator(`[data-pin="${to}"]`).click();
}

test('every tab opens, and templates start a project idea', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Examples' }).click();
  await page.locator('[data-template=doorbell]').click();
  await expect(page.getByTestId('prompt')).toHaveValue(/doorbell/);
  await page.getByRole('link', { name: 'Community' }).click();
  await expect(page.getByTestId('unavailable')).toContainText("isn't open yet");

  await newProject(page);
  for (const [tab, marker] of [
    ['Circuit', 'circuit-canvas'],
    ['Code', 'generate-code'],
    ['3D Model', 'enclosure-canvas'],
    ['Playground', 'readiness'],
    ['Documentation', 'bom'],
  ]) {
    await page.getByRole('navigation', { name: 'Project workspace' }).getByRole('link', { name: tab }).click();
    await expect(page.getByTestId(marker)).toBeVisible();
  }
  await page.screenshot({ path: 'test-results/w-docs.png' });
  await expect(page.getByTestId('bom')).toContainText('ESP32-DevKitC');
  await expect(page.getByTestId('wiring')).toContainText('Board IO32');
  expect(errors).toEqual([]);
});

test('the project overview presents a responsive studio for building and checking the prototype', async ({ page }) => {
  await signIn(page);
  await newProject(page);

  const path = page.getByTestId('build-path');
  await expect(path).toBeVisible();
  await expect(path.getByTestId('workflow-prototype')).toBeVisible();
  await expect(path.getByTestId('workflow-parts')).toHaveAttribute('href', '#hardware');
  await expect(path.getByTestId('workflow-circuit')).toBeVisible();
  await expect(path.getByTestId('workflow-code')).toBeVisible();
  await expect(path.getByTestId('workflow-test')).toBeVisible();
  await expect(path.getByTestId('workflow-enclosure')).toBeVisible();
  await expect(page.getByTestId('project-checks')).toBeVisible();
  await expect(page.getByTestId('prototype-exploded')).toBeVisible();
  await page.getByTestId('prototype-exploded').fill('0');

  await path.getByTestId('workflow-circuit').click();
  await expect(page).toHaveURL(/\/circuit$/);
  await page.getByRole('navigation', { name: 'Project workspace' }).getByRole('link', { name: 'Prototype' }).click();
  await page.getByTestId('workflow-code').click();
  await expect(page).toHaveURL(/\/code$/);
  await page.getByRole('navigation', { name: 'Project workspace' }).getByRole('link', { name: 'Prototype' }).click();
  await page.getByTestId('workflow-test').click();
  await expect(page).toHaveURL(/\/playground$/);
  await expect(page.getByTestId('readiness')).toBeVisible();
  // The finished-device preview is on the Prototype tab: check it fits a phone there.
  await page.getByRole('navigation', { name: 'Project workspace' }).getByRole('link', { name: 'Prototype' }).click();

  await page.setViewportSize({ width: 390, height: 800 });
  await expect(page.getByTestId('model-preview')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test('a generated project opens fully wired and stays consistent', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);

  // TFT 7 + two buttons 4 + buzzer 2: every required pin is wired, and every wire is drawn.
  await expect(page.getByTestId('wire-count')).toHaveText('13');
  await expect(page.locator('[data-wire]')).toHaveCount(13);
  await page.getByTestId('tab-connections').click();
  await expect(page.locator('[data-connection="0"]')).toContainText('VCC_3V3');
  await page.getByTestId('tab-library').click();
  await page.getByTestId('surface-breadboard').click();
  await expect(page.locator('[data-rail=GND]')).toBeAttached();
  await page.getByTestId('surface-direct').click();
  await expect(page.locator('[data-rail=GND]')).toHaveCount(0);

  // Every wire starts and ends exactly on a drawn pin.
  const onPins = await page.evaluate(() => {
    const canvas = document.querySelector('[data-testid=circuit-canvas]') as SVGSVGElement;
    const place = (el: SVGGraphicsElement, x: number, y: number) => {
      const m = canvas.getCTM()!.inverse().multiply(el.getCTM()!);
      return new DOMPoint(x, y).matrixTransform(m);
    };
    const pads = [...canvas.querySelectorAll<SVGCircleElement>('circle.pad')].map((c) => place(c, c.cx.baseVal.value, c.cy.baseVal.value));
    const lines = [...canvas.querySelectorAll<SVGPathElement>('[data-wire] .line')];
    const misses = lines.flatMap((line) => {
      const start = line.getPointAtLength(0);
      const end = line.getPointAtLength(line.getTotalLength());
      return [start, end].filter((p) => {
        const q = place(line, p.x, p.y);
        return !pads.some((pad) => Math.hypot(pad.x - q.x, pad.y - q.y) < 0.75);
      });
    });
    return { wires: lines.length, pads: pads.length, misses: misses.length };
  });
  expect(onPins.wires).toBe(13);
  expect(onPins.misses).toBe(0);

  // Selecting a wire shows its electrical details.
  await page.locator('[data-wire="0"] .hit').dispatchEvent('pointerdown', { bubbles: true });
  await expect(page.getByTestId('wire-inspector')).toContainText('VCC_3V3');
  await expect(page.getByTestId('wire-inspector')).toContainText('3.3 V');
  await page.keyboard.press('Escape');

  // Filters and the library come from the real catalogue.
  await page.locator('[data-filter=sensors]').click();
  await expect(page.locator('[data-palette=hc-sr04]')).toBeVisible();
  await expect(page.locator('[data-palette=omron-b3f-1000]')).toBeHidden();
  await page.locator('[data-filter=all]').click();
  await expect(page.locator('[data-group=missing]')).toHaveClass(/sev-ok/);
  await expect(page.locator('[data-group=ground]')).toHaveClass(/sev-ok/);
  await expect(page.locator('[data-group=gpio]')).toHaveClass(/sev-ok/);
  await expect(page.getByTestId('project-status')).toHaveText('Warning');
  await expect(page.getByTestId('project-ready')).toHaveText('Not ready yet');
  await page.setViewportSize({ width: 1660, height: 940 });
  await page.getByRole('button', { name: 'Fit to screen' }).click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: 'test-results/w-circuit.png' });

  // The schematic is another rendering of the same wires.
  await page.getByTestId('view-schematic').click();
  await expect(page.getByTestId('circuit-canvas')).toHaveAttribute('data-mode', 'schematic');
  await expect(page.locator('[data-wire]')).toHaveCount(13);
  await expect(page.locator('[data-flag=GND]')).toHaveCount(4);
  await expect(page.locator('[data-pin="board:0/GND"]')).toHaveCount(0);
  await page.screenshot({ path: 'test-results/w-schematic.png' });
  await page.getByTestId('view-breadboard').click();
  await page.setViewportSize({ width: 1280, height: 720 });

  // Search filters the real catalogue.
  await page.getByTestId('part-search').fill('hc-sr04');
  await expect(page.locator('[data-palette=hc-sr04]')).toBeVisible();
  await expect(page.locator('[data-palette=omron-b3f-1000]')).toBeHidden();
  await page.getByTestId('part-search').fill('');

  // A conflict on a signal pin is caught by the server's validator, and undo clears it.
  await page.getByRole('button', { name: 'Wire', exact: true }).click();
  await page.getByRole('radio', { name: 'Green' }).click();
  await wire(page, 'part3:0/Ground', 'board:0/IO32');
  await expect(page.getByTestId('wire-count')).toHaveText('14');
  await expect(page.locator('[data-group=gpio]')).toHaveClass(/sev-error/);
  await page.locator('[data-group=gpio]').click();
  await expect(page.getByTestId('validation-details')).toContainText('more than one signal');
  await page.getByTestId('undo').click();
  await expect(page.getByTestId('wire-count')).toHaveText('13');
  await page.getByTestId('redo').click();
  await expect(page.getByTestId('wire-count')).toHaveText('14');
  await page.getByTestId('undo').click();
  await expect(page.locator('[data-group=gpio]')).toHaveClass(/sev-ok/);

  // Moving a part keeps its wires attached.
  await page.getByRole('button', { name: 'Move', exact: true }).click();
  const unit = page.locator('[data-unit="part3:0"]');
  const before = await unit.getAttribute('transform');
  const wireBefore = await page.locator('[data-wire="11"] .line').getAttribute('d');
  const box = (await unit.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height * 0.3);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height * 0.3 + 50, { steps: 4 });
  await page.mouse.up();
  await expect(unit).not.toHaveAttribute('transform', before!);
  expect(await page.locator('[data-wire="11"] .line').getAttribute('d')).not.toBe(wireBefore);
  await saved(page);

  // Rotating moves the pins with the part, and undo puts it back.
  await page.getByRole('button', { name: 'Select', exact: true }).click();
  await unit.dispatchEvent('pointerdown', { bubbles: true });
  const flat = await page.locator('[data-wire="11"] .line').getAttribute('d');
  await page.getByTestId('rotate').click();
  await expect(unit).toHaveAttribute('transform', /rotate\(90/);
  expect(await page.locator('[data-wire="11"] .line').getAttribute('d')).not.toBe(flat);
  await saved(page);
  const moved = await unit.getAttribute('transform');

  // Rewiring by hand makes the code stale, and Sync fixes it through review.
  await page.getByTestId('tab-connections').click();
  await page.getByLabel('Board pin for PS1240').first().selectOption('IO26');
  await saved(page);
  await expect(page.locator('[data-group=firmware]')).toHaveClass(/sev-error/);
  await expect(page.getByTestId('project-status')).toHaveText('Error');
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('sync').click();
  await expect(page.getByTestId('apply-proposal')).toBeVisible();
  await page.getByTestId('apply-proposal').click();
  await expect(page.locator('[data-group=firmware]')).not.toHaveClass(/sev-error/);
  await page.getByRole('button', { name: 'Close Ask Ardiground' }).click();

  await page.reload();
  await expect(page.getByTestId('wire-count')).toHaveText('13');
  await expect(page.locator('[data-unit="part3:0"]')).toHaveAttribute('transform', moved!);
  await page.getByTestId('tab-connections').click();
  await expect(page.locator('[data-connection="11"]')).toContainText('BUZZER');

  // A wire can be removed with the Delete tool.
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.locator('[data-wire="0"] .hit').dispatchEvent('pointerdown', { bubbles: true });
  await expect(page.getByTestId('wire-count')).toHaveText('12');
  await saved(page);
  await expect(page.locator('[data-group=missing]')).toHaveClass(/sev-warning/);

  // Regenerate restores a complete circuit, again only after review.
  await page.getByTestId('actions-menu').click();
  await page.getByTestId('regenerate-circuit').click();
  await page.getByTestId('apply-proposal').click();
  await expect(page.getByTestId('wire-count')).toHaveText('13');
  expect(errors).toEqual([]);
});

test('ask ardiground proposes, and only applied changes reach the project', async ({ page }) => {
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);
  await expect(page.getByTestId('wire-count')).toHaveText('13');
  await page.getByTestId('assistant-toggle').click();
  await page.getByTestId('assistant-input').fill('Add a light that shows the timer state');
  await page.getByTestId('assistant-send').click();

  await expect(page.getByTestId('apply-proposal')).toBeVisible();
  await expect(page.getByTestId('assistant-log')).toContainText('Add one red LED.');
  await expect(page.getByTestId('assistant-log')).toContainText('code vs circuit');
  await expect(page.getByTestId('assistant-log')).toContainText('compile: unavailable');
  await expect(page.getByTestId('wire-count')).toHaveText('13');
  await page.screenshot({ path: 'test-results/w-assistant.png' });

  await page.getByTestId('reject-proposal').click();
  await expect(page.getByTestId('apply-proposal')).toBeHidden();
  await expect(page.getByTestId('wire-count')).toHaveText('13');

  await page.getByTestId('assistant-input').fill('Add a light that shows the timer state');
  await page.getByTestId('assistant-send').click();
  await page.getByTestId('apply-proposal').click();
  await expect(page.getByTestId('wire-count')).toHaveText('15');
  await expect(page.locator('[data-unit="ledAdded:0"]')).toBeAttached();
  await expect(page.getByTestId('undo-proposal')).toBeVisible();

  // An LED needs a resistor by hand, so a person has to accept that.
  await expect(page.getByTestId('project-status')).toHaveText('Requires user confirmation');
  await page.getByRole('button', { name: 'Close Ask Ardiground' }).click();
  await page.locator('[data-group=voltage]').click();
  await page.locator('[data-confirm^=series_resistor]').click();
  await expect(page.getByTestId('project-status')).toHaveText('Warning');
  await saved(page);

  await page.getByTestId('assistant-toggle').click();
  await page.getByTestId('undo-proposal').click();
  await expect(page.getByTestId('wire-count')).toHaveText('13');
  await expect(page.locator('[data-unit="ledAdded:0"]')).toHaveCount(0);

  // A question answers without proposing anything.
  await page.getByTestId('assistant-input').fill('EXPLAIN what this does');
  await page.getByTestId('assistant-send').click();
  await expect(page.getByTestId('assistant-log')).toContainText('counts down sessions');
  await expect(page.getByTestId('apply-proposal')).toBeHidden();
});

test('generated code uses the wired pins and can be edited in Monaco', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/code`);
  await expect(page.getByTestId('compile')).toBeDisabled();
  await expect(page.getByTestId('code-output')).toContainText('ARDUINO_CLI_PATH');

  await page.getByRole('button', { name: 'ardiground_pins.h', exact: true }).click();
  await expect(page.getByTestId('monaco').locator('.view-lines')).toContainText('BUTTON_1_SIGNAL', { timeout: 30_000 });
  await page.getByRole('button', { name: 'main.ino', exact: true }).click();
  const editor = page.getByTestId('monaco');
  await expect(editor.locator('.view-lines')).toContainText('Serial.begin');
  await expect(page.getByTestId('firmware-status')).not.toHaveText('out of step with circuit');

  await editor.locator('.view-lines').click();
  await page.keyboard.press('Control+End');
  await page.keyboard.type('void bad() { pinMode(12, OUTPUT); }');
  await saved(page);
  await expect(page.getByTestId('firmware-status')).toHaveText('out of step with circuit');
  await page.getByTestId('pane-checks').click();
  await expect(page.getByTestId('code-output')).toContainText('fixed pin');
  await page.screenshot({ path: 'test-results/w-code.png' });
  await page.reload();
  await expect(page.getByTestId('monaco').locator('.view-lines')).toContainText('bad', { timeout: 30_000 });

  const download = page.waitForEvent('download');
  await page.getByTestId('download-code').click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('main.ino');
  expect(readFileSync(await file.path(), 'utf8')).toContain('Serial.begin');

  await page.getByRole('navigation', { name: 'Project workspace' }).getByRole('link', { name: 'Prototype' }).click();
  await expect(page.getByTestId('code-preview')).toContainText('Serial.begin');
  expect(errors).toEqual([]);
});

async function stats(page: Page): Promise<string> {
  return (await page.getByTestId('mesh-stats').textContent()) ?? '';
}

async function canvasCenter(page: Page): Promise<{ x: number; y: number }> {
  const box = (await page.getByTestId('enclosure-canvas').boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function clickCenter(page: Page, dx = 0, dy = 0): Promise<void> {
  const c = await canvasCenter(page);
  await page.mouse.click(c.x + dx, c.y + dy);
}

test('the circuit editor supports dragging parts and working at full size', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);
  const canvas = page.getByTestId('circuit-canvas');
  await expect(canvas).toBeVisible();

  // A part's label is written on when the mouse is over it, and goes away after.
  await expect(page.locator('[data-note]')).toHaveCount(0);
  const board = (await page.locator('[data-unit="board:0"]').boundingBox())!;
  await page.mouse.move(board.x + board.width / 2, board.y + board.height / 2);
  await expect(page.locator('[data-note="board:0"]')).toBeVisible();
  await expect(page.locator('[data-note="board:0"] tspan').first()).toHaveCSS('animation-name', /write-letter/);
  const empty = (await canvas.boundingBox())!;
  await page.mouse.move(empty.x + 4, empty.y + empty.height - 4);
  await expect(page.locator('[data-note]')).toHaveCount(0);

  // Drag a new part in, and it lands where it was dropped.
  const before = await page.locator('[data-unit]').count();
  const box = (await canvas.boundingBox())!;
  await page.locator('[data-palette="hc-sr04"]').dragTo(canvas, { targetPosition: { x: box.width / 3, y: box.height / 4 } });
  await expect(page.locator('[data-unit]')).toHaveCount(before + 1);
  const dropped = page.locator('g.unit.selected');
  const droppedBox = (await dropped.boundingBox())!;
  expect(Math.abs(droppedBox.x + droppedBox.width / 2 - (box.x + box.width / 3))).toBeLessThan(40);
  await page.getByTestId('undo').click();
  await expect(page.locator('[data-unit]')).toHaveCount(before);

  // Parts move with the Select tool too.
  const part = page.locator('[data-unit="board:0"]');
  const start = await part.getAttribute('transform');
  const partBox = (await part.boundingBox())!;
  await page.mouse.move(partBox.x + partBox.width / 2, partBox.y + partBox.height / 2);
  await page.mouse.down();
  await page.mouse.move(partBox.x + partBox.width / 2 + 40, partBox.y + partBox.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await expect(part).not.toHaveAttribute('transform', start!);

  // A breadboard shows even before any power is wired, and can be turned off.
  await page.getByTestId('surface-breadboard').click();
  await expect(page.getByTestId('breadboard')).toBeAttached();
  await page.getByTestId('surface-direct').click();
  await expect(page.getByTestId('breadboard')).toHaveCount(0);

  // Deleting the board is allowed, and Undo restores it with its wires.
  const wires = await page.getByTestId('wire-count').textContent();
  await page.getByRole('button', { name: 'Delete', exact: true }).click();
  await page.locator('[data-unit="board:0"]').click();
  await expect(page.locator('[data-unit="board:0"]')).toHaveCount(0);
  await page.getByTestId('undo').click();
  await expect(page.locator('[data-unit="board:0"]')).toBeAttached();
  await expect(page.getByTestId('wire-count')).toHaveText(wires!);
  await page.getByRole('button', { name: 'Select', exact: true }).click();

  // The library panel folds away and the canvas takes the room.
  const narrow = (await canvas.boundingBox())!.width;
  await page.getByTestId('toggle-library').click();
  await expect(page.getByTestId('tab-library')).toBeHidden();
  await expect.poll(async () => (await canvas.boundingBox())!.width).toBeGreaterThan(narrow);
  await page.getByTestId('toggle-library').click();
  await expect(page.getByTestId('tab-library')).toBeVisible();

  // Maximize hides everything around the editor; Escape brings it back.
  await page.getByTestId('maximize').click();
  await expect(page.getByRole('link', { name: 'Hardware Library' })).toBeHidden();
  await expect(page.getByTestId('assistant-toggle')).toBeHidden();
  await expect(page.getByTestId('circuit-details')).toHaveCount(0);
  await expect(canvas).toBeVisible();
  await page.mouse.click(5, 5);
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('assistant-toggle')).toBeVisible();

  // The main menu collapses, and stays collapsed after a reload.
  await page.getByTestId('toggle-rail').click();
  await expect(page.getByTestId('toggle-rail')).toHaveAttribute('aria-expanded', 'false');
  await page.reload();
  await expect(page.getByTestId('toggle-rail')).toHaveAttribute('aria-expanded', 'false');
  await page.getByTestId('toggle-rail').click();
  expect(errors).toEqual([]);
});

test('an example opens as a project with its circuit and code', async ({ page }) => {
  await signIn(page);
  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Examples' }).click();
  await expect(page.locator('[data-example]')).toHaveCount(7);
  await page.getByRole('button', { name: 'Open example: Doorbell with a light' }).click();
  await expect(page).toHaveURL(/\/playground$/);
  await expect(page.getByRole('heading', { name: 'Doorbell with a light' })).toBeVisible();
  await page.goto(page.url().replace('/playground', '/circuit'));
  await expect(page.getByTestId('wire-count')).not.toHaveText('0');
  await page.goto(page.url().replace('/circuit', '/code'));
  await expect(page.getByText('main.ino').first()).toBeVisible();
});

test('a part with a realistic model shows that model in the 3D view', async ({ page }) => {
  const errors = trackErrors(page);
  const glb = 'models/hardware/arduino-uno-r3.glb';
  await signIn(page);
  const url = await newProject(page);
  // Generated projects use an ESP32, so give its placement the Uno's model file.
  await page.route('**/validate*', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (body.model?.placements?.[0]) body.model.placements[0].model_url = glb;
    await route.fulfill({ response, json: body });
  });
  const loaded = page.waitForResponse((r) => r.url().endsWith(glb));
  await page.goto(`${url}/model`);
  await page.getByTestId('show-parts').check();
  await page.getByTestId('exploded').check();
  const response = await loaded;
  expect(response.status()).toBe(200);
  await page.waitForTimeout(1500);
  await page.getByTestId('enclosure-canvas').screenshot({ path: 'test-results/w-hardware-model.png' });
  expect(errors).toEqual([]);
});

test('the circuit can be seen in 3D, from the same parts and wires', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);
  await expect(page.locator('[data-palette] img.thumb-3d').first()).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('view-3d').click();
  const canvas = page.getByTestId('circuit-3d-canvas');
  // The 3D code loads on demand, and a cold dev server compiles it on this first request.
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('circuit-3d-reset').click();
  await page.waitForTimeout(800);
  // A blank canvas compresses to almost nothing; a rendered circuit doesn't.
  expect((await canvas.screenshot({ path: 'test-results/w-circuit-3d.png' })).length).toBeGreaterThan(20000);

  const box = (await canvas.boundingBox())!;
  const rotate = page.getByTestId('rotate');
  const grid: { x: number; y: number }[] = [];
  for (let row = 2; row < 9; row++) for (let col = 1; col < 10; col++) grid.push({ x: box.x + (box.width * col) / 10, y: box.y + (box.height * row) / 10 });

  // Selecting a part enables Rotate, which is how the test finds one on screen.
  let part: { x: number; y: number } | null = null;
  for (const point of grid) {
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(60);
    if (await rotate.isEnabled()) {
      part = point;
      break;
    }
  }
  expect(part).not.toBeNull();

  // Dragging a part in 3D moves it in the saved circuit, the same as dragging it in 2D.
  const layout = async (): Promise<string> =>
    JSON.stringify(await page.evaluate(async (id) => (await (await fetch(`/api/v1/projects/${id}`)).json()).spec.circuit_layout?.positions ?? {}, url.split('/').pop()!));
  const before = await layout();
  await page.mouse.move(part!.x, part!.y);
  await page.mouse.down();
  await page.mouse.move(part!.x + 70, part!.y + 30, { steps: 6 });
  await page.mouse.up();
  await expect.poll(layout, { timeout: 15_000 }).not.toBe(before);

  // Wiring: hovering names a pin, and clicking one starts a wire that Esc cancels.
  await page.getByRole('button', { name: 'Wire' }).click();
  await page.getByRole('radio', { name: 'Green' }).click();
  const note = page.getByTestId('circuit-3d-note');
  await expect(note).toContainText('Click a pin to start a wire');
  const label = page.getByTestId('circuit-3d-pin');
  let pin: { x: number; y: number } | null = null;
  for (let row = 2; row < 45 && !pin; row++) {
    for (let col = 1; col < 40; col++) {
      const point = { x: box.x + (box.width * col) / 40, y: box.y + (box.height * row) / 45 };
      await page.mouse.move(point.x, point.y);
      if (await label.isVisible()) {
        pin = point;
        break;
      }
    }
  }
  expect(pin).not.toBeNull();
  await page.mouse.click(pin!.x, pin!.y);
  await expect(note).toContainText('Click the second pin');
  await page.keyboard.press('Escape');
  await expect(note).toContainText('Click a pin to start a wire');

  // Deleting and undoing go through the same history as the other views.
  // A click can land on a part or on a wire lying over it, so both are counted.
  const totals = async () => `${await page.locator('dt:has-text("Total components") + dd').innerText()}/${await page.locator('dt:has-text("Connections") + dd').innerText()}`;
  const count = await totals();
  await page.getByRole('button', { name: 'Delete' }).first().click();
  let removed = false;
  for (const point of grid) {
    await page.mouse.click(point.x, point.y);
    await page.waitForTimeout(60);
    if ((await totals()) !== count) {
      removed = true;
      break;
    }
  }
  expect(removed).toBe(true);
  await page.getByRole('button', { name: 'Select' }).click();
  await page.keyboard.press('Control+z');
  await expect.poll(totals).toBe(count);

  await page.getByTestId('view-breadboard').click();
  await expect(page.getByTestId('circuit-canvas')).toBeVisible();
  expect(errors).toEqual([]);
});

test('the hardware library shows a product\'s 3D model', async ({ page }) => {
  const errors = trackErrors(page);
  const glb = 'models/hardware/arduino-uno-r3.glb';
  await signIn(page);
  const loaded = page.waitForResponse((r) => r.url().endsWith(glb));
  await page.goto('/hardware/arduino-uno-r3');
  expect((await loaded).status()).toBe(200);
  await page.getByRole('button', { name: 'Reset view' }).waitFor();
  const canvas = page.getByTestId('hardware-model-canvas');
  await canvas.scrollIntoViewIfNeeded();
  await page.waitForTimeout(800);
  await page.screenshot({ path: 'test-results/w-library-model.png' });
  // A blank canvas compresses to almost nothing; a rendered board doesn't.
  expect((await canvas.screenshot()).length).toBeGreaterThan(20000);
  expect(errors).toEqual([]);
});

test('the enclosure is built from the parts and exports what is shown', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/model`);
  await expect(page.getByTestId('enclosure-size')).toContainText('×');
  // The ESP32's recorded size is the module's, so the app must not call this compatible.
  await expect(page.getByTestId('enclosure-warnings')).toContainText('ESP32-DevKitC');
  await expect(page.getByTestId('model-status')).toHaveText('Not confirmed');
  await page.waitForTimeout(300);
  await page.screenshot({ path: 'test-results/w-model.png' });

  // A blank canvas compresses to almost nothing; a rendered model doesn't.
  expect((await page.getByTestId('enclosure-canvas').screenshot()).length).toBeGreaterThan(8000);

  // Beginner: real parameters change real geometry, and too-small sizes are reported.
  const before = await stats(page);
  await page.getByTestId('ventilation').check();
  await expect.poll(() => stats(page)).not.toBe(before);
  await page.locator('[data-size=width_mm]').fill('20');
  await page.locator('[data-size=width_mm]').blur();
  await expect(page.getByTestId('enclosure-size')).toContainText('20.0 ×');
  await expect(page.getByTestId('enclosure-warnings')).toContainText('Too small');
  await expect(page.getByTestId('model-status')).toHaveText('Problems found');
  await page.locator('[data-size=width_mm]').fill('');
  await page.locator('[data-size=width_mm]').blur();
  await page.getByRole('radio', { name: 'industrial' }).click();
  await saved(page);

  const download = page.waitForEvent('download');
  await page.getByTestId('download-case').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/-case\.stl$/);
  const stl = readFileSync(await file.path());
  const triangles = stl.readUInt32LE(80);
  expect(triangles).toBeGreaterThan(100);
  expect(stl.length).toBe(84 + triangles * 50);
  await expect(page.getByTestId('export-report')).toContainText('case: watertight');
  await expect(page.getByTestId('export-report')).toContainText('lid: watertight');

  const threeMf = page.waitForEvent('download');
  await page.getByTestId('download-3mf').click();
  const archive = readFileSync(await (await threeMf).path());
  expect(archive.subarray(0, 2).toString()).toBe('PK');

  await page.reload();
  await expect(page.getByRole('radio', { name: 'industrial' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('ventilation')).toBeChecked();
  expect(errors).toEqual([]);
});

test('advanced mode edits the real geometry', async ({ page }) => {
  const errors = trackErrors(page);
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/model`);
  await page.locator('[data-mode-button=advanced]').click();
  await expect(page.getByTestId('mesh-stats')).toContainText('case');
  await page.locator('[data-view=top]').click();
  await page.getByTestId('ortho').check();
  await page.waitForTimeout(200);

  // A face can be selected and reports its real size.
  await page.locator('[data-tool=face]').click();
  await clickCenter(page, -30, 0);
  await expect(page.getByTestId('face-properties')).toContainText('mm²');

  // Cut: a click makes a real opening, and it is watertight afterwards.
  const plain = await stats(page);
  await page.locator('[data-tool=cut]').click();
  // The view frames the case to fit, so how far from the middle the case reaches depends on the
  // window (CI's Linux runner lays out a little differently): step in towards the middle until
  // a click lands on it.
  for (const [dx, dy] of [[90, 60], [60, 40], [35, 20], [15, 8]]) {
    await clickCenter(page, dx, dy);
    if (await page.getByTestId('feature-list').getByText('Opening').count()) break;
    await page.waitForTimeout(300);
    if (await page.getByTestId('feature-list').getByText('Opening').count()) break;
  }
  await expect(page.getByTestId('feature-list')).toContainText('Opening');
  await expect.poll(() => stats(page)).not.toBe(plain);
  await expect(page.getByTestId('opening-kind')).toBeVisible();
  await page.getByTestId('opening-kind').selectOption('vent');
  await page.locator('[data-feature-size="0"]').fill('14');
  await page.locator('[data-feature-size="0"]').blur();
  await saved(page);
  const cut = await stats(page);

  // Undo and redo restore the actual geometry.
  await page.getByTestId('model-undo').click();
  await page.getByTestId('model-undo').click();
  await page.getByTestId('model-undo').click();
  await expect(page.getByTestId('feature-list')).not.toContainText('Opening');
  await expect.poll(() => stats(page)).toBe(plain);
  await page.getByTestId('model-redo').click();
  await page.getByTestId('model-redo').click();
  await page.getByTestId('model-redo').click();
  await expect.poll(() => stats(page)).toBe(cut);

  // Drag a face to extrude it.
  await page.locator('[data-tool=extrude]').click();
  await page.locator('[data-view=iso]').click();
  await page.getByTestId('ortho').uncheck();
  await page.waitForTimeout(200);
  const c = await canvasCenter(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y - 90, { steps: 5 });
  await page.mouse.up();
  await expect(page.getByTestId('feature-list')).toContainText('Extrude');

  // Add a primitive, resize it numerically, then subtract it with a boolean.
  await page.locator('[data-add=cylinder]').click();
  await expect(page.getByTestId('feature-name')).toHaveValue('Cylinder');
  await page.locator('[data-pos="1"]').fill('8');
  await page.locator('[data-pos="1"]').blur();
  const joined = await stats(page);
  await page.getByTestId('bool-subtract').click();
  await expect.poll(() => stats(page)).not.toBe(joined);
  await page.getByTestId('duplicate-feature').click();
  await expect(page.getByTestId('feature-name')).toHaveValue('Cylinder copy');
  await page.getByTestId('delete-feature').click();

  // Edges can be bevelled.
  await page.locator('[data-view=top]').click();
  await page.waitForTimeout(150);
  await page.locator('[data-tool=edge]').click();
  const box = (await page.getByTestId('enclosure-canvas').boundingBox())!;
  for (const dx of [-160, -140, -120, -100, -80, -60]) {
    await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2);
    if (await page.getByTestId('edge-properties').isVisible()) break;
  }
  await expect(page.getByTestId('edge-properties')).toContainText('mm');
  const unbevelled = await stats(page);
  await page.getByTestId('apply-bevel').click();
  await expect.poll(() => stats(page)).not.toBe(unbevelled);

  // Measure between two points, once the bevel has saved and the solid has stopped rebuilding.
  await saved(page);
  await page.locator('[data-tool=measure]').click();
  // A click that lands while the solid is being swapped hits nothing and is ignored, so repeat it.
  const result = page.getByTestId('measure-result');
  await expect(async () => {
    await clickCenter(page, -40, 0);
    await expect(result).toContainText('second point', { timeout: 1000 });
  }).toPass();
  await expect(async () => {
    await clickCenter(page, 40, 0);
    await expect(result).toContainText('mm', { timeout: 1000 });
  }).toPass();

  // Export checks run on the edited solid.
  await saved(page);
  await page.getByTestId('download-case').click();
  await expect(page.getByTestId('export-report')).toContainText('case');
  await page.screenshot({ path: 'test-results/w-model-advanced.png' });

  // It all survives a reload, because the design steps are the stored source.
  await page.reload();
  await page.locator('[data-mode-button=advanced]').click();
  await expect(page.getByTestId('feature-list')).toContainText('Opening');
  await expect(page.getByTestId('feature-list')).toContainText('Bevel');
  expect(errors).toEqual([]);
});

test('AI changes to the model are previewed, and revisions can be restored', async ({ page }) => {
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/model`);
  await page.locator('[data-mode-button=ai]').click();
  await expect(page.getByTestId('mesh-stats')).toContainText('case');
  const before = await stats(page);
  await page.getByTestId('model-request').fill('Change the enclosure');
  await page.getByTestId('generate-model').click();
  await expect(page.getByTestId('model-proposal')).toContainText('Add ventilation');
  await expect(page.getByTestId('model-preview-banner')).toBeVisible();
  await expect.poll(() => stats(page)).not.toBe(before);

  // Reject puts the real model back.
  await page.getByTestId('model-proposal').getByTestId('reject-proposal').click();
  await expect.poll(() => stats(page)).toBe(before);

  await page.getByTestId('model-request').fill('Change the enclosure');
  await page.getByTestId('generate-model').click();
  await page.getByTestId('model-proposal').getByTestId('apply-proposal').click();
  await expect(page.getByTestId('model-proposal')).toBeHidden();
  await expect.poll(() => stats(page)).not.toBe(before);
  await page.locator('[data-mode-button=beginner]').click();
  await expect(page.getByTestId('ventilation')).toBeChecked();

  await page.getByTestId('save-model').click();
  await expect(page.getByTestId('model-revisions')).toContainText('Saved 3D model');
  const first = page.locator('[data-revision]').last();
  const revision = await first.getAttribute('data-revision');
  await page.locator(`[data-compare="${revision}"]`).click();
  await expect(page.getByTestId('model-comparison')).toContainText('Added Side slot');
  await page.locator(`[data-restore="${revision}"]`).click();
  await expect(page.getByTestId('ventilation')).not.toBeChecked();
  await expect.poll(() => stats(page)).toBe(before);
});

test('the playground does not pretend to simulate', async ({ page }) => {
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/playground`);
  await expect(page.getByTestId('sim-start')).toBeDisabled();
  await expect(page.getByTestId('unavailable')).toContainText('ARDUINO_CLI_PATH');
  await expect(page.getByTestId('readiness')).toContainText('This board can be simulated');
  await expect(page.getByText('never run')).toBeVisible();
});

function hexOf(words: number[]): string {
  const bytes = words.flatMap((w) => [w & 0xff, w >> 8]);
  const sum = bytes.reduce((a, b) => a + b, bytes.length);
  const checksum = (256 - (sum & 0xff)) & 0xff;
  const body = [bytes.length, 0, 0, 0, ...bytes, checksum].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `:${body}\n:00000001FF\n`;
}

// The toolchain is replaced here by a hand-assembled program; the emulator itself is real.
test('the simulator runs machine code and shows its serial output', async ({ page }) => {
  const program = hexOf([0xe200, 0xb904, 0xb905, 0xe018, 0x9310, 0x00c1, 0xe421, 0x9320, 0x00c6, 0xcfff]);
  await page.route('**/api/v1/capabilities', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.compile = { available: true, reason: null };
    body.simulation = { ...body.simulation, available: true, reason: null, boards: ['esp32-devkitc-v4-wroom-32e'] };
    await route.fulfill({ response, json: body });
  });
  await page.route('**/firmware/build', (route) =>
    route.fulfill({
      json: { status: 'passed', message: 'ok', output: '', size: null, source_hash: 'x', hex: Buffer.from(program).toString('base64') },
    }),
  );
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/playground`);
  await expect(page.getByTestId('sim-limits')).toContainText('colour TFT');
  await page.getByTestId('sim-start').click();
  await expect(page.getByTestId('sim-running')).toBeVisible();
  await expect(page.getByTestId('sim-serial')).toHaveText('A');
  await expect(page.getByText('ran this session')).toBeVisible();
  await page.screenshot({ path: 'test-results/w-playground.png' });
  await page.getByTestId('sim-stop').click();
  await expect(page.getByTestId('sim-running')).toBeHidden();
});

test('run stays on the circuit screen and shows the log', async ({ page }) => {
  const program = hexOf([0xe200, 0xb904, 0xb905, 0xe018, 0x9310, 0x00c1, 0xe421, 0x9320, 0x00c6, 0xcfff]);
  await page.route('**/api/v1/capabilities', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.simulation = { ...body.simulation, available: true, reason: null, boards: ['esp32-devkitc-v4-wroom-32e'] };
    await route.fulfill({ response, json: body });
  });
  await page.route('**/firmware/build', (route) =>
    route.fulfill({
      json: { status: 'passed', message: 'ok', output: '', size: null, source_hash: 'x', hex: Buffer.from(program).toString('base64') },
    }),
  );
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);
  await expect(page.getByTestId('circuit-canvas')).toBeVisible();
  await page.getByTestId('run').click();
  await expect(page.getByTestId('circuit-running')).toBeVisible();
  await expect(page).toHaveURL(/\/circuit$/);
  await expect(page.getByTestId('circuit-log')).toContainText('Firmware started.');
  await expect(page.getByTestId('circuit-log')).toContainText('A');
  await expect(page.getByTestId('run')).toContainText('Stop');

  // Running mode: the circuit can't be edited, by the toolbar, the library or the keyboard.
  await expect(page.getByTestId('run-mode')).toContainText('editing is locked');
  await expect(page.getByTestId('tab-library')).toBeHidden();
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Undo', exact: true })).toHaveCount(0);
  await expect(page.getByTestId('actions-menu')).toHaveCount(0);
  const unit = page.locator('[data-unit="board:0"]');
  const before = await unit.getAttribute('transform');
  const area = (await unit.boundingBox())!;
  await page.mouse.move(area.x + area.width / 2, area.y + area.height / 2);
  await page.mouse.down();
  await page.mouse.move(area.x + area.width / 2 + 50, area.y + area.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  await expect(unit).toHaveAttribute('transform', before!);
  await expect(page.locator('g.unit.selected')).toHaveCount(0);
  await page.keyboard.press('Delete');
  await expect(unit).toBeAttached();

  await page.getByTestId('run').click();
  await expect(page.getByTestId('circuit-running')).toHaveCount(0);
  await expect(page.getByTestId('run-mode')).toHaveCount(0);
  await expect(page.getByTestId('tab-library')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toBeVisible();
  await page.getByTestId('circuit-log-close').click();
  await expect(page.getByTestId('circuit-details')).toBeVisible();
});

test('the interface switches between English and both Portuguese variants, and remembers the choice', async ({ page }) => {
  const errors = trackErrors(page);
  await page.goto('/login');
  // Nothing is stored until someone picks a language.
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe('{}');
  await page.getByTestId('language').selectOption('pt-PT');
  await expect(page.getByRole('heading', { name: 'Iniciar sessão no Ardiground' })).toBeVisible();
  await page.getByTestId('language').selectOption('pt-BR');
  await expect(page.getByRole('link', { name: 'Continuar com o GitHub' })).toBeVisible();
  await expect(page.locator('html')).toHaveAttribute('lang', 'pt-BR');
  await page.getByRole('link', { name: 'Continuar com o GitHub' }).click();
  await page.locator('#authorize').click();
  // A new account picks Individual or Enterprise once, first.
  const choose = page.getByTestId('choose-individual');
  const projects = page.getByRole('link', { name: 'Meus projetos' });
  await expect(choose.or(projects).first()).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  await expect(page).toHaveURL(/\/dashboard/);
  await expect(projects.first()).toBeVisible();
  await expect(page).toHaveTitle(/^Início · Ardiground$/);

  // Stays Portuguese after a reload, inside a project, and back to English when switched.
  await page.goto('/create');
  await page.getByTestId('prompt').fill(POMODORO);
  await page.getByRole('button', { name: 'Gerar projeto' }).click();
  await page.getByRole('button', { name: 'Criar meu projeto' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await page.reload();
  await page.getByRole('navigation', { name: 'Espaço de trabalho do projeto' }).getByRole('link', { name: 'Circuito' }).click();
  await expect(page.getByRole('radio', { name: 'Físico' })).toBeVisible();
  await expect(page.getByText('Detalhes do circuito')).toBeVisible();
  // The sidebar has no switcher; Settings does.
  await expect(page.getByTestId('language')).toHaveCount(0);
  await page.getByRole('link', { name: 'Configurações' }).click();
  await page.getByTestId('language').selectOption('en');
  await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'My Projects' })).toBeVisible();
  expect(errors).toEqual([]);
});

test('every 3D model is in the circuit library, and any part shows its properties', async ({ page }) => {
  const errors = trackErrors(page);
  // The test catalogue has no imported products, so one with a 3D model but no pinout is added here.
  await page.route('**/api/v1/hardware/details', async (route) => {
    const response = await route.fetch();
    const items = await response.json();
    const uno = items.find((d: { slug: string }) => d.slug === 'arduino-uno-r3');
    items.push({ ...uno, slug: 'arduino-nano-esp32', name: 'Arduino Nano ESP32', model: 'ABX00083', engineering_ready: false, pins: [], specifications: [] });
    await route.fulfill({ response, json: items });
  });
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);
  // A board with a 3D model but no verified pinout is listed, and can't be added.
  const nano = page.locator('[data-palette="arduino-nano-esp32"]');
  await expect(nano).toContainText('3D only');
  // The project already has a board, so another one would be added beside it, if it could be wired.
  await expect(nano.getByRole('button', { name: /^Add another board: / })).toBeDisabled();
  await nano.getByTestId('palette-info').click();
  const props = page.getByTestId('part-properties');
  await expect(props).toContainText('ABX00083');
  await expect(props).toContainText('no verified pinout');
  await page.getByRole('button', { name: 'Close properties' }).click();
  await expect(props).toHaveCount(0);

  // The project's board shows its pins and specifications.
  await page.locator('[data-palette="esp32-devkitc-v4-wroom-32e"]').getByTestId('palette-info').click();
  await expect(props).toContainText('Can be wired');
  await expect(props).toContainText('Pins (');
  await expect(props).toContainText('Board');
  expect(errors).toEqual([]);
});

test('a running circuit stays live in 3D, and its buttons can be pressed', async ({ page }) => {
  const errors = trackErrors(page);
  const program = hexOf([0xe200, 0xb904, 0xb905, 0xe018, 0x9310, 0x00c1, 0xe421, 0x9320, 0x00c6, 0xcfff]);
  await page.route('**/api/v1/capabilities', async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    body.simulation = { ...body.simulation, available: true, reason: null, boards: ['esp32-devkitc-v4-wroom-32e'] };
    await route.fulfill({ response, json: body });
  });
  await page.route('**/firmware/build', (route) =>
    route.fulfill({
      json: { status: 'passed', message: 'ok', output: '', size: null, source_hash: 'x', hex: Buffer.from(program).toString('base64') },
    }),
  );
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);
  await page.getByTestId('view-3d').click();
  const canvas = page.getByTestId('circuit-3d-canvas');
  await expect(canvas).toBeVisible({ timeout: 30_000 });
  await page.getByTestId('run').click();
  await expect(page.getByTestId('circuit-running')).toBeVisible();

  // Still in 3D while running, with editing locked and a way back to the 2D view.
  await expect(canvas).toBeVisible();
  const status = page.getByTestId('circuit-3d-status');
  await expect(status).toContainText('Running.');
  await expect(page.getByTestId('circuit-3d-note')).toContainText('Click a button to press it');
  await expect(page.getByTestId('view-breadboard')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete', exact: true })).toHaveCount(0);

  // The pointer changes over a button, which is how the test finds one on screen.
  const box = (await canvas.boundingBox())!;
  let button: { x: number; y: number } | null = null;
  for (let row = 2; row < 45 && !button; row++) {
    for (let col = 1; col < 60; col++) {
      const point = { x: box.x + (box.width * col) / 60, y: box.y + (box.height * row) / 45 };
      await page.mouse.move(point.x, point.y);
      if ((await canvas.evaluate((c) => (c as HTMLElement).style.cursor)) === 'pointer') {
        button = point;
        break;
      }
    }
  }
  expect(button).not.toBeNull();
  await page.mouse.move(button!.x, button!.y);
  await page.mouse.down();
  await expect(status).toContainText('held down');
  await page.mouse.up();
  await expect(status).not.toContainText('held down');

  await page.getByTestId('run').click();
  await expect(page.getByTestId('circuit-running')).toHaveCount(0);
  await expect(canvas).toBeVisible();
  await expect(status).toHaveText('Not running.');
  expect(errors).toEqual([]);
});

test('export and share do what they say', async ({ page, context }) => {
  await signIn(page);
  const url = await newProject(page);
  const name = await page.getByTestId('project-name').inputValue();

  // Export writes a .ardg file: a ZIP whose first entry names its type.
  const download = page.waitForEvent('download');
  await page.getByTestId('export').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/\.ardg$/);
  const bytes = readFileSync(await file.path());
  expect(bytes.subarray(0, 2).toString()).toBe('PK');
  expect(bytes.subarray(30, 76).toString()).toBe('mimetypeapplication/vnd.ardiground.project+zip');

  // Opening the same file again goes back to that project instead of making a copy.
  await page.goto('/projects');
  await page.getByTestId('open-file').locator('input[type=file]').setInputFiles(await file.path());
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  expect(page.url()).toBe(url);
  await expect(page.getByTestId('project-name')).toHaveValue(name);
  await page.goto(`${page.url()}/documentation`);
  await expect(page.getByTestId('bom')).toContainText('ESP32-DevKitC');

  // Something that isn't a project file is refused with a reason.
  await page.goto('/projects');
  await page.getByTestId('open-file').locator('input[type=file]').setInputFiles({ name: 'notes.ardg', mimeType: 'text/plain', buffer: Buffer.from('hello') });
  await expect(page.getByTestId('open-file-error')).toContainText('not an Ardiground project file');

  await page.goto(url);

  await page.getByTestId('share').click();
  await expect(page.getByTestId('share-panel')).toContainText('private');
  await page.getByTestId('make-public').click();
  await saved(page);
  await expect(page.getByTestId('share-panel').getByRole('textbox')).toHaveValue(page.url());
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();
});

test('workspace tabs fit a tablet without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1100 });
  await signIn(page);
  const url = await newProject(page);
  for (const tab of ['', '/circuit', '/code', '/model', '/playground', '/documentation']) {
    await page.goto(url + tab);
    await expect(page.getByTestId('assistant-toggle')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, tab).toBeLessThanOrEqual(0);
  }
  await page.goto(`${url}/circuit`);
  await page.getByTestId('toggle-library').click();
  await expect(page.getByTestId('part-search')).toBeVisible();
  await page.screenshot({ path: 'test-results/w-tablet.png' });
});

test('key screens have no serious accessibility violations', async ({ page }) => {
  await signIn(page);
  const url = await newProject(page);
  for (const path of ['/dashboard', '/create', '/templates', '/hardware', url, `${url}/circuit`, `${url}/code`, `${url}/model`, `${url}/playground`, `${url}/documentation`]) {
    await page.goto(path);
    await page.waitForTimeout(800);
    const results = await new AxeBuilder({ page }).exclude('[data-testid=monaco]').analyze();
    const serious = results.violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(' ')).join(' | ')}`);
    expect(serious, path).toEqual([]);
  }
});

test('a closed components library can be brought back from where it was', async ({ page }) => {
  await signIn(page);
  const url = await newProject(page);
  await page.goto(`${url}/circuit`);
  await page.getByRole('button', { name: 'Close panel' }).click();
  await expect(page.getByTestId('toggle-library')).not.toHaveClass(/(^| )on( |$)/);
  await page.getByTestId('reopen-library').click();
  await expect(page.getByTestId('part-search')).toBeVisible();
  await expect(page.getByTestId('reopen-library')).toHaveCount(0);
  await expect(page.getByTestId('toggle-library')).toHaveClass(/(^| )on( |$)/);
});
