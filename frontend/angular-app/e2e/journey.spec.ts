import { expect, Page, test } from '@playwright/test';

/**
 * The Phase 1 acceptance journey, through the real UI, API and PostgreSQL. GitHub itself is
 * replaced by scripts/fake_github.py, so the app's complete OAuth code path still runs.
 */
async function signIn(page: Page): Promise<void> {
  // Visitors land on the landing page; its Sign in leads to the sign-in page.
  await page.goto('/');
  await expect(page.getByTestId('landing-plans')).toBeVisible();
  await page.getByTestId('landing-sign-in').click();
  await expect(page).toHaveURL(/\/login/);
  await page.getByRole('link', { name: 'Continue with GitHub' }).click();
  await expect(page.getByRole('heading', { name: 'Simulated GitHub sign-in' })).toBeVisible();
  await page.locator('#authorize').click();
  // A new account picks Individual or Enterprise once, first.
  // The server sends people to /dashboard, and the app moves new accounts on to /welcome.
  const choose = page.getByTestId('choose-individual');
  const home = page.getByRole('heading', { name: /Welcome back/ });
  await expect(choose.or(home)).toBeVisible();
  if (await choose.isVisible()) await choose.click();
  await expect(page).toHaveURL(/\/dashboard/);
}

const POMODORO =
  'I want to build a Pomodoro timer for kids. It should have a colourful display, buttons to start and pause the timer, and sound notifications when each session finishes.';

async function generate(page: Page, prompt: string): Promise<void> {
  await page.goto('/create');
  await page.getByTestId('prompt').fill(prompt);
  await page.getByRole('button', { name: 'Generate Project' }).click();
}

async function waitSaved(page: Page): Promise<void> {
  await expect(page.getByTestId('save-state')).toHaveText('Saved');
}

test('sign in, create, edit, reload, browse hardware, sign out', async ({ page }) => {
  const consoleErrors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()));

  await signIn(page);
  await expect(page.getByRole('heading', { name: /Welcome back/ })).toBeVisible();
  await expect(page.getByText('local-maker').first()).toBeVisible();
  await page.screenshot({ path: 'test-results/1-dashboard-empty.png' });

  // Browser JavaScript cannot read the session.
  const cookies = await page.context().cookies();
  expect(cookies.find((c) => c.name === 'ardiground_session')?.httpOnly).toBe(true);
  expect(await page.evaluate(() => document.cookie)).not.toContain('ardiground_session');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).toBe('{}');

  // Create from a natural-language prompt, with no manual hardware selection.
  await page.getByTestId('new-project').first().click();
  await page.getByTestId('new-project-continue').click();
  await expect(page).toHaveURL(/\/create$/);
  await expect(page.getByRole('heading', { name: 'What do you want to build?' })).toBeVisible();
  await page.screenshot({ path: 'test-results/ai-1-prompt.png' });
  await page.getByRole('button', { name: 'Kids Pomodoro timer' }).click();
  await expect(page.getByTestId('prompt')).toHaveValue(POMODORO);
  await page.getByRole('button', { name: 'Generate Project' }).click();
  await expect(page.getByRole('heading', { name: 'Review your project' })).toBeVisible();
  await expect(page).toHaveURL(/\/create\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('board-card')).toContainText('ESP32-DevKitC V4');
  await expect(page.getByTestId('board-card')).toContainText('It has enough pins');
  await expect(page.locator('[data-part=adafruit-tft-18-358]')).toContainText('Shows the time in colour');
  await expect(page.getByTestId('compatibility')).toContainText('compatible, with notes');
  await page.screenshot({ path: 'test-results/ai-2-review.png', fullPage: true });

  // A reload keeps the proposal.
  await page.reload();
  await expect(page.getByTestId('board-card')).toContainText('ESP32-DevKitC V4');

  await page.getByTestId('review-name').fill('Greenhouse monitor');
  await page.getByTestId('review-description').fill('Tracks air conditions');
  await page.getByRole('button', { name: 'Create My Project' }).click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await expect(page.getByTestId('functional')).toContainText('Start and pause with buttons');
  await expect(page.getByRole('button', { name: /colour TFT/ })).toBeVisible();
  await page.screenshot({ path: 'test-results/ai-3-workspace.png', fullPage: true });

  // Edit through autosave, including catalogue-backed spec fields.
  await page.getByTestId('project-name').fill('Greenhouse monitor v2');
  await waitSaved(page);
  await page.getByTestId('project-requirements').fill('Alert above 30 °C');
  await waitSaved(page);
  await page.getByTestId('add-component').selectOption('aosong-am2302-dht22');
  await waitSaved(page);
  await page.screenshot({ path: 'test-results/2-workspace.png', fullPage: true });

  // Persisted across a full reload.
  await page.reload();
  await expect(page.getByTestId('project-name')).toHaveValue('Greenhouse monitor v2');
  await expect(page.getByTestId('project-description')).toHaveValue('Tracks air conditions');
  await expect(page.getByTestId('project-requirements')).toHaveValue('Alert above 30 °C');
  await expect(page.getByTestId('board-select')).toHaveValue('esp32-devkitc-v4-wroom-32e');
  await expect(page.getByRole('button', { name: /AM2302/ })).toBeVisible();

  // Listed and searchable.
  await page.getByRole('link', { name: 'My Projects' }).first().click();
  const card = page.locator('app-project-card', { hasText: 'Greenhouse monitor v2' });
  // The tile shows the file; its board and part count are in the tooltip.
  await expect(card.locator('a.file')).toHaveAttribute('title', /ESP32-DevKitC V4.* · 5 components/);
  await page.getByRole('searchbox').fill('no such project');
  await expect(page.getByText('No matching projects')).toBeVisible();
  await page.getByRole('searchbox').fill('greenhouse');
  await expect(card).toBeVisible();
  await page.screenshot({ path: 'test-results/3-projects.png' });

  // Hardware catalogue with provenance.
  await page.getByRole('link', { name: 'Hardware Library' }).click();
  await expect(page.getByRole('link', { name: 'Arduino UNO R3', exact: true })).toBeVisible();
  await page.getByRole('button', { name: /^sensors/i }).click();
  await expect(page.getByRole('link', { name: 'Arduino UNO R3', exact: true })).toBeHidden();
  await page.getByRole('heading', { name: /HC-SR04/ }).getByRole('link').click();
  await expect(page.getByRole('cell', { name: '15 mA' })).toBeVisible();
  await expect(page.getByRole('link', { name: /datasheet/i }).first()).toHaveAttribute(
    'href',
    /sparkfun\.com/,
  );
  await page.screenshot({ path: 'test-results/4-hardware-detail.png', fullPage: true });
  await page.goto('/hardware/arduino-uno-r3');
  await expect(page.getByText('Not recorded', { exact: true })).toBeVisible();
  await expect(page.getByText('Not evaluated yet')).toBeVisible();

  // Sign out ends the session.
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL(/\/login/);
  await page.goto('/projects');
  await expect(page).toHaveURL(/\/login/);

  expect(consoleErrors.filter((e) => !e.includes('favicon'))).toEqual([]);
});

test('signing in again shows the persisted project on the dashboard', async ({ page }) => {
  await signIn(page);
  await expect(page.locator('app-project-card', { hasText: 'Greenhouse monitor v2' })).toBeVisible();
  await page.screenshot({ path: 'test-results/5-dashboard.png' });
  // Signed in, the front page is the dashboard rather than the landing page.
  await page.goto('/');
  await expect(page).toHaveURL(/\/dashboard/);
});

test('the landing page lists the features and the plans people can pick', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Everything a project needs' })).toBeVisible();
  await expect(page.locator('[data-plan]')).toHaveCount(4);
  await expect(page.locator('[data-plan="team"]')).toContainText('Up to 10 members');
});

test('the hardware library searches, compares, adds to a project and takes contributions', async ({ page }) => {
  await signIn(page);
  await page.goto('/hardware');
  await page.getByLabel('Search hardware').fill('hc-sr04');
  await expect(page.locator('article.card')).toHaveCount(1);
  await expect(page).toHaveURL(/q=hc-sr04/);

  await page.getByRole('button', { name: 'Compare: HC-SR04' }).click();
  await page.getByLabel('Search hardware').fill('buzzer');
  await expect(page.getByRole('button', { name: /^Compare: .*buzzer/i })).toBeVisible();
  await page.getByRole('button', { name: /^Compare: .*buzzer/i }).click();
  await page.getByRole('link', { name: 'Compare 2' }).click();
  await expect(page.getByRole('heading', { name: 'Compare hardware' })).toBeVisible();
  await expect(page.getByRole('row', { name: /Can be wired/ })).toContainText('Yes');

  await page.goto('/hardware/hc-sr04');
  await page.getByRole('button', { name: 'Add to project' }).click();
  await page.getByTestId('add-to-project-select').selectOption({ label: 'Greenhouse monitor v2' });
  await page.getByRole('dialog').getByRole('button', { name: 'Add to project' }).click();
  await expect(page.getByRole('status')).toContainText('Added to Greenhouse monitor v2');
  await page.getByRole('button', { name: 'Done' }).click();

  await page.goto('/hardware/contribute');
  await page.locator('[name=manufacturer]').fill('Acme');
  await page.locator('[name=model]').fill('S1');
  await page.locator('[name=title]').fill('Acme S1 sensor');
  await page.locator('[name=details]').fill('A light sensor we use.');
  await page.locator('[name=source_url]').fill('https://example.com/s1.pdf');
  await page.getByRole('button', { name: 'Submit for review' }).click();
  await expect(page.getByRole('status')).toContainText('waiting for review');
  await expect(page.locator('article', { hasText: 'Acme S1 sensor' })).toContainText('pending');
  await page.goto('/hardware?q=acme');
  await expect(page.getByRole('heading', { name: 'Nothing matches' })).toBeVisible();
});

test('archive, duplicate and delete', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await signIn(page);
  await page.locator('app-project-card', { hasText: 'Greenhouse monitor v2' }).click();
  await page.getByRole('button', { name: 'Duplicate' }).click();
  await expect(page.getByTestId('project-name')).toHaveValue('Greenhouse monitor v2 (copy)');
  await page.getByRole('button', { name: 'Archive' }).click();
  await waitSaved(page);
  await page.getByRole('link', { name: 'My Projects' }).first().click();
  await expect(page.getByText('Greenhouse monitor v2 (copy)')).toBeHidden();
  await page.getByLabel('Status').selectOption('archived');
  await page.getByText('Greenhouse monitor v2 (copy)').click();
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/projects$/);
  await expect(page.getByText('Greenhouse monitor v2 (copy)')).toBeHidden();
});

test('a stale tab gets a conflict instead of overwriting newer work', async ({ browser }) => {
  const context = await browser.newContext();
  const first = await context.newPage();
  await signIn(first);
  await first.locator('app-project-card', { hasText: 'Greenhouse monitor v2' }).click();
  await expect(first).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  const url = first.url();
  const second = await context.newPage();
  await second.goto(url);
  await expect(second.getByTestId('project-name')).toHaveValue('Greenhouse monitor v2');
  await expect(first.getByTestId('project-name')).toHaveValue('Greenhouse monitor v2');

  await first.getByTestId('project-description').fill('Edited in first tab');
  await waitSaved(first);
  await second.getByTestId('project-description').fill('Edited in stale tab');
  await expect(second.getByTestId('save-state')).toHaveText('Changed elsewhere');
  await second.getByRole('button', { name: 'Reload latest' }).click();
  await expect(second.getByTestId('project-description')).toHaveValue('Edited in first tab');
  await context.close();
});

test('main pages fit a phone-width screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await signIn(page);
  for (const path of ['/dashboard', '/projects', '/hardware', '/hardware/arduino-uno-r3', '/hardware/contribute', '/hardware/compare?slugs=arduino-uno-r3&slugs=arduino-nano', '/settings']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
  await page.screenshot({ path: 'test-results/6-mobile.png' });
});

test('asks a clarifying question when an answer changes the build', async ({ page }) => {
  await signIn(page);
  await generate(page, 'ASK_QUESTION A small device that runs for a long time.');
  await expect(page.getByRole('heading', { name: 'A couple of quick questions' })).toBeVisible();
  await page.getByRole('button', { name: 'Battery' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { name: 'Review your project' })).toBeVisible();
});

test('a failed AI step offers a retry and loses nothing', async ({ page }) => {
  await signIn(page);
  await generate(page, 'SIMULATE_OVERLOAD A timer with a display and a buzzer.');
  await expect(page.getByRole('alert')).toContainText('busy or unreachable');
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect(page.getByRole('heading', { name: 'Review your project' })).toBeVisible();
});

test('the user controls the final hardware', async ({ page }) => {
  page.on('dialog', (d) => d.accept());
  await signIn(page);
  await generate(page, POMODORO);
  await expect(page.getByRole('heading', { name: 'Review your project' })).toBeVisible();

  const buttons = page.locator('[data-part=omron-b3f-1000]');
  await buttons.getByLabel('Quantity of').fill('3');
  await buttons.getByLabel('Quantity of').blur();
  await expect(page.getByTestId('compatibility')).toContainText('9 / 22');

  await page.getByRole('button', { name: /Remove PS1240/ }).click();
  await expect(page.locator('[data-part=tdk-ps1240-buzzer]')).toHaveCount(0);

  await page.getByTestId('review-add').selectOption('kingbright-wp7113srd-d');
  await expect(page.getByTestId('compatibility')).toContainText('series resistor');

  // Replacing the board re-validates immediately; too many pins blocks saving.
  await buttons.getByLabel('Quantity of').fill('20');
  await buttons.getByLabel('Quantity of').blur();
  await page.getByTestId('replace-board').selectOption('arduino-uno-r3');
  await expect(page.getByTestId('compatibility')).toContainText('incompatible');
  const create = page.getByRole('button', { name: 'Create My Project' });
  await expect(create).toBeDisabled();
  await page.screenshot({ path: 'test-results/ai-4-incompatible.png', fullPage: true });

  // Asking the AI to reconsider returns a fresh, validated proposal.
  await page.getByTestId('feedback').fill('Please use three buttons');
  await page.getByRole('button', { name: 'Reconsider' }).click();
  await expect(page.locator('[data-part=omron-b3f-1000]').getByLabel('Quantity of')).toHaveValue('3');
  await expect(page.getByTestId('board-card')).toContainText('ESP32-DevKitC V4');
  await expect(create).toBeEnabled();
  await page.getByTestId('review-name').fill('Temporary project');
  await create.click();
  await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}$/);
  await page.getByRole('button', { name: 'Delete' }).click();
  await expect(page).toHaveURL(/\/projects$/);
});

test('states clearly when AI is not configured', async ({ page }) => {
  await signIn(page);
  await page.route('**/api/v1/ai/status', (route) =>
    route.fulfill({
      json: {
        available: false,
        provider: 'anthropic',
        model: null,
        reason: 'No API key is configured on the server.',
      },
    }),
  );
  await page.goto('/create');
  await page.getByTestId('prompt').fill(POMODORO);
  await expect(page.getByTestId('ai-unavailable')).toContainText('No API key');
  await expect(page.getByRole('button', { name: 'Generate Project' })).toBeDisabled();
  await page.setViewportSize({ width: 390, height: 800 });
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});
