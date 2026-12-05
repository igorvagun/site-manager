// Open the demo app (local mode) signed in as one of the demo accounts, in the given language.
export const USERS = {
  manager: '00000000-0000-4000-8000-000000000001',
  foreman: '00000000-0000-4000-8000-000000000002',
  worker: '00000000-0000-4000-8000-000000000003',
};

export async function openAs(page, role, lang = 'ru', path = '') {
  await page.addInitScript(
    ([uid, l]) => {
      if (!sessionStorage.getItem('e2e-init')) {
        localStorage.clear();
        localStorage.setItem('site-manager:lang', l);
        if (uid) localStorage.setItem('site-manager:session', uid);
        sessionStorage.setItem('e2e-init', '1');
      }
    },
    [role ? USERS[role] : '', lang]
  );
  await page.goto('/#/' + path);
  await page.waitForLoadState('networkidle');
}

// The first project of the demo data that this person works on.
export async function firstProjectId(page, role) {
  return page.evaluate(
    ([uid, role]) => {
      const data = JSON.parse(localStorage.getItem('site-manager:data:v2'));
      const live = data.projects.filter((p) => !p.archived);
      if (role === 'manager') return live[0].id;
      return live.find((p) => data.workers.some((w) => w.project_id === p.id && w.user_id === uid))?.id;
    },
    [USERS[role], role]
  );
}
