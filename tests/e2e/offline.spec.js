import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { fakeSupabase, CLOUD_URL } from './fake-supabase.js';

// The installed app opens offline through its service worker.
test.use({ serviceWorkers: 'allow' });

// Cloud mode on a site with bad signal: a foreman starts a worker's shift with no connection, reloads the
// app still offline, and the change is sent once the connection is back.
test('changes made offline are kept and sent when the connection returns', async ({ page, context }) => {
  test.setTimeout(90_000);
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-init')) {
      localStorage.clear();
      localStorage.setItem('site-manager:lang', 'ru');
      sessionStorage.setItem('e2e-init', '1');
    }
  });
  const server = await fakeSupabase(context, 'ru');

  await page.goto(CLOUD_URL + '/#/');
  // Let the service worker take over and keep a copy of the app, as on a phone that opened it before.
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.reload();
  await page.waitForLoadState('networkidle');
  await page.locator('#login-email').fill('foreman@demo.site');
  await page.locator('#login-password').fill('secret');
  await page.getByRole('button', { name: 'Войти' }).click();
  const pid = server.db.projects.find((p) => server.db.workers.some((w) => w.project_id === p.id && w.user_id === server.db.users.find((u) => u.role === 'foreman').id)).id;
  await page.goto(`${CLOUD_URL}/#/p/${pid}/timeclock`);
  const row = page.locator('ul.clock-list li').filter({ has: page.getByRole('button', { name: 'Начать смену' }) }).first();
  const name = (await row.locator('b').first().innerText()).trim();

  // Signal lost.
  server.offline = true;
  await context.setOffline(true);
  const writesBefore = server.writes.length;
  await row.getByRole('button', { name: 'Начать смену' }).click();
  const pill = page.getByRole('status').filter({ hasText: /Ждут отправки|Нет связи/ });
  await expect(pill).toBeVisible();
  await expect(page.locator('ul.clock-list li').filter({ hasText: name }).getByText('На смене с')).toBeVisible();
  expect(server.writes.length).toBe(writesBefore);

  // The app is closed and opened again, still with no signal: same data, the change still waiting.
  await page.reload();
  await expect(page.locator('ul.clock-list li').filter({ hasText: name }).getByText('На смене с')).toBeVisible();
  await expect(page.getByRole('status').filter({ hasText: 'Ждут отправки' })).toBeVisible();
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  expect(violations.map((v) => v.id), 'accessibility with the offline notice shown').toEqual([]);
  await page.screenshot({ path: test.info().outputPath('offline.png') });

  // Signal back: the waiting change reaches the server and the notice goes away.
  server.offline = false;
  await context.setOffline(false);
  await expect(page.getByRole('status').filter({ hasText: /Ждут отправки|Нет связи/ })).toHaveCount(0, { timeout: 15_000 });
  const shift = server.db.shifts.find((s) => s.worker_id === server.db.workers.find((w) => w.project_id === pid && w.name === name).id && !s.clock_out);
  expect(shift, 'the shift reached the server').toBeTruthy();
});

test('signing out clears this device', async ({ page, context }) => {
  await fakeSupabase(context, 'ru');
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('e2e-init')) {
      localStorage.clear();
      localStorage.setItem('site-manager:lang', 'ru');
      sessionStorage.setItem('e2e-init', '1');
    }
  });
  await page.goto(CLOUD_URL + '/#/');
  await page.locator('#login-email').fill('manager@demo.site');
  await page.locator('#login-password').fill('secret');
  await page.getByRole('button', { name: 'Войти' }).click();
  await page.waitForTimeout(800);
  expect(await page.evaluate(() => !!localStorage.getItem('site-manager:cloud-cache:v1'))).toBe(true);
  await page.getByRole('button', { name: 'Выйти' }).click();
  await expect(page.locator('#login-email')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('site-manager:cloud-cache:v1'))).toBeNull();
});
