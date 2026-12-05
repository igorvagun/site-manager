import { test, expect } from '@playwright/test';
import { openAs, firstProjectId } from './helpers.js';

// On a touch screen the controls people tap all day are big enough for a gloved finger:
// at least 40 px tall (most are 44), on the busiest field screens, in Russian and Hebrew.
const SCREENS = ['', 'team', 'log', 'issues', 'materials', 'tasklog', 'safety', 'todo'];
const SELECTOR = [
  '.icon-btn:not(.reorder .icon-btn)', '.btn', '.segmented button', '.att', '.pill', 'select',
  'input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=color]):not([type=file])',
].join(', ');

test.describe('touch targets', () => {
  test.skip(({ isMobile }) => !isMobile, 'phone only');

  for (const lang of ['ru', 'he']) {
    test(`field screens · ${lang}`, async ({ page }) => {
      test.setTimeout(120_000);
      await openAs(page, 'foreman', lang);
      const pid = await firstProjectId(page, 'foreman');
      for (const app of SCREENS) {
        await page.goto(`/#/p/${pid}${app ? '/' + app : ''}`);
        await page.waitForTimeout(300);
        const small = await page.evaluate((sel) => {
          const out = [];
          for (const el of document.querySelectorAll(sel)) {
            const r = el.getBoundingClientRect();
            if (!r.width || !r.height || getComputedStyle(el).opacity === '0') continue;
            if (r.height < 39.5) out.push(`${el.className || el.tagName} "${(el.getAttribute('aria-label') || el.textContent).trim().slice(0, 24)}" ${Math.round(r.height)}px`);
          }
          return out;
        }, SELECTOR);
        expect(small, `${app || 'project'}: controls under 40 px`).toEqual([]);
      }
    });
  }

  test('Hebrew counters read 9+, not +9', async ({ page }) => {
    await openAs(page, 'manager', 'he');
    const badge = page.locator('.notif-count').first();
    await expect(badge).toBeVisible();
    expect(await badge.evaluate((el) => getComputedStyle(el).direction)).toBe('ltr');
  });

  test('Russian plural: 1 проект', async ({ page }) => {
    await openAs(page, 'worker', 'ru');
    await expect(page.getByText(/· 1 проект$/)).toBeVisible();
  });
});
