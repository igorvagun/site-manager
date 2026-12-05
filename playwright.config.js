import { defineConfig, devices } from '@playwright/test';

// End-to-end checks run against the production build in local (demo) mode.
// CHROME_PATH lets a machine without Playwright's own browser use an installed Chrome.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: true,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4173',
    serviceWorkers: 'block',
    // Screens are checked once they are still: no fade-ins half way through when contrast is measured.
    reducedMotion: 'reduce',
    launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {},
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'phone', use: { ...devices['Pixel 7'] } },
  ],
  webServer: [
    {
      command: 'npm run build && npx vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: !process.env.CI,
      env: { VITE_SUPABASE_URL: '', VITE_SUPABASE_ANON_KEY: '' },
      timeout: 120_000,
    },
    {
      // Cloud mode against a stand-in Supabase that the tests answer themselves (tests/e2e/fake-supabase.js).
      command: 'npx vite build --outDir dist-cloud && npx vite preview --outDir dist-cloud --port 4174 --strictPort',
      url: 'http://localhost:4174',
      reuseExistingServer: !process.env.CI,
      env: { VITE_SUPABASE_URL: 'http://fake-supabase.test', VITE_SUPABASE_ANON_KEY: 'test-anon-key' },
      timeout: 120_000,
    },
  ],
});
