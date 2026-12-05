import { test, expect } from '@playwright/test';
import { openAs, firstProjectId } from './helpers.js';

// Project rule: money (costs, pay rates, payroll, receipts, rental prices, spend) is shown to the manager only.
// The demo data is in shekels, so any amount on screen carries "₪".
const FOREMAN_APPS = [
  'dashboard', 'team', 'schedule', 'weekplan', 'calendar', 'log', 'issues', 'safety', 'materials', 'equipment',
  'drawings', 'photos', 'tasklog', 'timeclock', 'docs', 'meetings', 'contacts', 'quality',
];
const MANAGER_ONLY = ['budget', 'receipts', 'subs', 'todo', 'insights', 'history', 'style'];

const noMoney = async (page, label) => {
  await page.waitForTimeout(300);
  const text = await page.locator('body').innerText();
  expect(text.includes('₪'), `${label} shows an amount of money`).toBe(false);
};

test('a foreman sees no money on any screen', async ({ page }) => {
  test.setTimeout(120_000);
  await openAs(page, 'foreman', 'ru');
  await noMoney(page, 'home');
  const pid = await firstProjectId(page, 'foreman');
  expect(pid).toBeTruthy();
  await page.goto(`/#/p/${pid}`);
  await noMoney(page, 'project desktop');
  for (const app of FOREMAN_APPS) {
    await page.goto(`/#/p/${pid}/${app}`);
    await expect(page).toHaveURL(new RegExp(`/${app}$`));
    await noMoney(page, app);
  }
  // The month view of the time clock: hours and overtime, but no rates or pay.
  await page.goto(`/#/p/${pid}/timeclock`);
  await page.getByRole('tab', { name: 'Зарплата за месяц' }).click();
  await expect(page.locator('table.timesheet')).toBeVisible();
  await noMoney(page, 'time clock, month');
});

test('a foreman cannot open the money apps', async ({ page }) => {
  await openAs(page, 'foreman', 'ru');
  const pid = await firstProjectId(page, 'foreman');
  for (const app of MANAGER_ONLY) {
    await page.goto(`/#/p/${pid}/${app}`);
    await expect(page).toHaveURL(new RegExp(`/p/${pid}$`));
  }
});

test('a foreman does not see cost or rate fields in forms', async ({ page }) => {
  await openAs(page, 'foreman', 'ru');
  const pid = await firstProjectId(page, 'foreman');
  await page.goto(`/#/p/${pid}/schedule`);
  await page.getByRole('button', { name: 'Новая задача' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Стоимость в день')).toHaveCount(0);
  await page.goto(`/#/p/${pid}/team`);
  await page.getByRole('button', { name: 'Новый рабочий' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page.getByRole('dialog').getByText('Ставка в час')).toHaveCount(0);
});

test('the manager still sees money', async ({ page }) => {
  await openAs(page, 'manager', 'ru');
  const pid = await firstProjectId(page, 'manager');
  for (const app of ['dashboard', 'budget', 'team', 'timeclock']) {
    await page.goto(`/#/p/${pid}/${app}`);
    await page.waitForTimeout(300);
    expect(await page.locator('body').innerText(), app).toContain('₪');
  }
  await page.goto(`/#/p/${pid}/schedule`);
  await page.getByRole('button', { name: 'Новая задача' }).first().click();
  await expect(page.getByRole('dialog').getByText('Стоимость в день')).toBeVisible();
});
