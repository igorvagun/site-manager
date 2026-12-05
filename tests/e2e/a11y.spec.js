import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { openAs, firstProjectId } from './helpers.js';

// Every screen a manager can open, in Russian (left to right) and Hebrew (right to left),
// on a desktop and a phone (see playwright.config.js): no WCAG 2 A/AA violations, the right text
// direction, and nothing wider than the screen.
const PROJECT_APPS = [
  'dashboard', 'team', 'schedule', 'weekplan', 'calendar', 'log', 'budget', 'issues', 'safety', 'materials',
  'equipment', 'drawings', 'photos', 'tasklog', 'timeclock', 'receipts', 'subs', 'docs', 'meetings', 'todo',
  'contacts', 'insights', 'quality', 'history', 'style',
];
const HOME_APPS = ['overview', 'accounts', 'positions', 'settings'];

async function checkScreen(page, lang, label) {
  await page.waitForTimeout(300);
  const dir = await page.evaluate(() => document.documentElement.dir);
  expect(dir, `${label}: text direction`).toBe(lang === 'he' ? 'rtl' : 'ltr');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow, `${label}: page wider than the screen`).toBeLessThanOrEqual(1);
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa']).analyze();
  const summary = violations.map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`);
  expect(summary, `${label}: accessibility violations`).toEqual([]);
}

for (const lang of ['ru', 'he']) {
  test(`sign-in screen · ${lang}`, async ({ page }) => {
    await openAs(page, null, lang);
    await expect(page.locator('#login-email')).toBeVisible();
    await checkScreen(page, lang, 'login');
  });

  test(`home and home apps · ${lang}`, async ({ page }) => {
    await openAs(page, 'manager', lang);
    await checkScreen(page, lang, 'home');
    for (const app of HOME_APPS) {
      await page.goto(`/#/app/${app}`);
      await checkScreen(page, lang, app);
    }
  });

  test(`project apps · ${lang}`, async ({ page }) => {
    test.setTimeout(180_000);
    await openAs(page, 'manager', lang);
    const pid = await firstProjectId(page, 'manager');
    await page.goto(`/#/p/${pid}`);
    await checkScreen(page, lang, 'project desktop');
    for (const app of PROJECT_APPS) {
      await page.goto(`/#/p/${pid}/${app}`);
      await expect(page).toHaveURL(new RegExp(`/${app}$`));
      await checkScreen(page, lang, app);
    }
  });

  test(`worker home · ${lang}`, async ({ page }) => {
    await openAs(page, 'worker', lang);
    await checkScreen(page, lang, 'worker home');
  });
}
