import { useMemo, useSyncExternalStore } from 'react';
import { supabase } from './supabase';
import { buildSeed } from './seed';
import { uid, setWorkCalendar } from './utils';
import { createOutbox, isNetworkError } from './outbox';

// Collections shared by the whole account vs. rows that belong to one project.
export const GLOBAL = ['users', 'positions', 'projects', 'templates', 'checklists'];
export const SCOPED = [
  'tasks',
  'workers',
  'attendance',
  'logs',
  'expenses',
  'budget_lines',
  'change_orders',
  'issues',
  'safety',
  'materials',
  'drawings',
  'messages',
  'shifts',
  'todos',
  'contacts',
  'equipment',
  'absences',
  'activity',
  'requests',
  'inspections',
  'statements',
  'subcontracts',
  'documents',
  'delays',
  'meetings',
];
export const COLLECTIONS = [...GLOBAL, ...SCOPED];

const LS_KEY = 'site-manager:data:v2';
const SESSION_KEY = 'site-manager:session';
// Last cloud data this browser saw, so the app opens with it when there is no connection.
const CLOUD_CACHE_KEY = 'site-manager:cloud-cache:v1';
const readSession = () => {
  try {
    return localStorage.getItem(SESSION_KEY);
  } catch {
    return null;
  }
};
const emptyData = () => Object.fromEntries(COLLECTIONS.map((c) => [c, []]));

let state = {
  data: emptyData(),
  loading: true,
  mode: supabase ? 'cloud' : 'local',
  cloudErrors: [],
  toasts: [],
  projectId: null,
  userId: readSession(),
  online: typeof navigator === 'undefined' ? true : navigator.onLine,
  pending: 0, // changes waiting to be sent (cloud mode)
};
const listeners = new Set();

function set(patch) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

function persist() {
  if (state.mode === 'cloud') return saveCloudCache();
  try {
    localStorage.setItem(LS_KEY, JSON.stringify(state.data));
  } catch (e) {
    notify('storage_full', 'error');
  }
}

let cacheTimer = null;
function writeCloudCache() {
  if (!state.userId) return;
  try {
    localStorage.setItem(CLOUD_CACHE_KEY, JSON.stringify({ userId: state.userId, at: Date.now(), data: state.data }));
  } catch {
    // Too big for this browser's storage: the app still works online, it just cannot open offline.
  }
}
function saveCloudCache({ now = false } = {}) {
  clearTimeout(cacheTimer);
  if (now) writeCloudCache();
  else cacheTimer = setTimeout(writeCloudCache, 400);
}
function readCloudCache(userId) {
  try {
    const c = JSON.parse(localStorage.getItem(CLOUD_CACHE_KEY) || 'null');
    return c && c.userId === userId && c.data ? c.data : null;
  } catch {
    return null;
  }
}

// ───── Sending changes (cloud mode) ─────
async function sendOp(op) {
  const q = supabase.from(op.table);
  if (op.kind === 'insert') return q.insert(op.row);
  if (op.kind === 'update') return q.update(op.patch).eq('id', op.id);
  return q.delete().eq('id', op.id);
}
const memoryStorage = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: (k) => m.delete(k) };
};
let outbox = null;
function getOutbox() {
  if (!outbox) {
    let storage;
    try {
      storage = localStorage;
    } catch {
      storage = memoryStorage();
    }
    outbox = createOutbox({
      storage,
      send: sendOp,
      onChange: (n) => state.pending !== n && set({ pending: n }),
      onDropped: (op, error) => {
        console.error('Change refused by the server', op, error);
        notify('sync_failed', 'error');
      },
    });
    set({ pending: outbox.size() });
  }
  return outbox;
}
// Apply waiting changes on top of freshly loaded data, so the screen keeps showing them.
function applyPending(data) {
  const out = { ...data };
  for (const op of outbox ? outbox.pending() : []) {
    const rows = out[op.table] || [];
    if (op.kind === 'insert') out[op.table] = rows.some((r) => r.id === op.row.id) ? rows : [...rows, op.row];
    else if (op.kind === 'update') out[op.table] = rows.map((r) => (r.id === op.id ? { ...r, ...op.patch } : r));
    else out[op.table] = rows.filter((r) => r.id !== op.id);
  }
  return out;
}
// Send what is waiting, then reload so changes others made meanwhile show up too.
export async function syncNow() {
  if (!remote()) return;
  const left = await getOutbox().flush();
  if (left === 0) await refresh();
}

// Snapshot of the data taken just before the current burst of changes, so a delete can be undone
// together with the clean-up edits that came with it.
let burstStart = null;
let lastChange = 0;
function setRows(name, fn) {
  const now = Date.now();
  if (now - lastChange > 300) burstStart = state.data;
  lastChange = now;
  set({ data: { ...state.data, [name]: fn(state.data[name] || []) } });
  persist();
}

export function notify(message, type = 'info', action = null) {
  const id = uid();
  set({ toasts: [...state.toasts.filter((t) => !action || !t.action), { id, message, type, action }] });
  setTimeout(() => dismissToast(id), action ? UNDO_MS : 3800);
}
export const dismissToast = (id) => set({ toasts: state.toasts.filter((t) => t.id !== id) });

export const UNDO_MS = 7000;
let undoTimer = null;
function offerUndo() {
  const snapshot = burstStart;
  clearTimeout(undoTimer);
  // One toast per burst, shown once the related deletes have all happened.
  undoTimer = setTimeout(() => {
    if (state.toasts.some((t) => t.action?.snapshot === snapshot)) return;
    notify('deleted', 'info', { label: 'undo', snapshot, run: () => restore(snapshot) });
  }, 60);
}

async function restore(snapshot) {
  if (!snapshot) return;
  const { cancelFileDeletes } = await import('./files');
  cancelFileDeletes();
  const now = state.data;
  if (remote()) {
    for (const name of COLLECTIONS) {
      const current = new Map((now[name] || []).map((r) => [r.id, r]));
      const missing = snapshot[name].filter((r) => !current.has(r.id));
      const changed = snapshot[name].filter((r) => current.has(r.id) && current.get(r.id) !== r);
      for (const r of missing) await getOutbox().write({ kind: 'insert', table: name, id: r.id, row: r });
      for (const r of changed) await getOutbox().write({ kind: 'update', table: name, id: r.id, patch: r });
    }
  }
  // Keep anything created after the snapshot; bring back what was removed or edited.
  const next = {};
  COLLECTIONS.forEach((name) => {
    const old = new Set(snapshot[name].map((r) => r.id));
    // In the history, entries for the deletes and edits being reverted go too; records added meanwhile stay.
    next[name] = [...snapshot[name], ...(now[name] || []).filter((r) => !old.has(r.id) && (name !== 'activity' || r.action === 'add'))];
  });
  set({ data: next });
  persist();
  notify('restored_item');
}

function useLocal(lang) {
  let data = null;
  try {
    data = JSON.parse(localStorage.getItem(LS_KEY) || 'null');
  } catch {
    data = null;
  }
  if (!data || !Array.isArray(data.projects)) data = buildSeed(lang);
  set({ data: { ...emptyData(), ...data }, loading: false, mode: 'local' });
  persist();
}

let started = false;
export async function initStore(lang) {
  if (started) return;
  started = true;
  if (!supabase) return useLocal(lang);
  await restoreCloudSession();
  if (typeof addEventListener === 'function') {
    addEventListener('online', () => {
      set({ online: true });
      syncNow();
    });
    addEventListener('offline', () => set({ online: false }));
    // The app is being closed or put in the background: write the copy now rather than in a moment.
    addEventListener('pagehide', () => state.mode === 'cloud' && saveCloudCache({ now: true }));
    // Some phones never fire "online" after a long sleep; try again every half minute while something waits.
    setInterval(() => state.pending && state.online && syncNow(), 30000);
  }
  await getOutbox().flush();
  const loaded = await loadCloud();
  if (!loaded) {
    const cached = readCloudCache(state.userId);
    if (cached) {
      // No connection, but this browser has the data from last time: keep working, send changes later.
      set({ data: applyPending({ ...emptyData(), ...cached }), loading: false, mode: 'cloud', online: false });
      notify('offline_cached', 'info');
      subscribeRealtime();
      return;
    }
  }
  if (loaded === null) {
    useLocal(lang);
    return;
  }
  subscribeRealtime();
}

// Load every table. Returns true when loaded, null when the cloud could not be reached at all.
async function loadCloud({ quiet = false } = {}) {
  const results = await Promise.all(
    COLLECTIONS.map(async (name) => {
      try {
        let query = supabase.from(name).select('*');
        // No signal: answer at once from this browser's copy instead of waiting through the client's retries.
        if (!navigator.onLine && typeof query.retry === 'function') query = query.retry(false);
        const { data, error } = await query;
        return { name, data, error };
      } catch (error) {
        return { name, data: null, error };
      }
    })
  );
  const failed = results.filter((r) => r.error);
  if (failed.length === COLLECTIONS.length) {
    if (quiet) return false;
    if (failed.every((f) => isNetworkError(f.error)) && readCloudCache(state.userId)) return false;
    // Cloud is unreachable or not set up at all — keep the app usable.
    console.error('Supabase unavailable, falling back to local mode', failed[0].error);
    set({ cloudErrors: failed.map((f) => f.name) });
    notify('cloud_unavailable', 'error');
    return null;
  }
  const data = emptyData();
  results.forEach((r) => {
    if (r.data) data[r.name] = r.data;
    else if (state.data[r.name]?.length) data[r.name] = state.data[r.name];
  });
  set({ data: applyPending(data), loading: false, online: true, cloudErrors: failed.map((f) => f.name) });
  saveCloudCache();
  if (failed.length && !quiet) notify('cloud_missing_tables', 'error');
  return true;
}
const refresh = () => loadCloud({ quiet: true });

let realtimeOn = false;
function subscribeRealtime() {
  if (realtimeOn) return;
  realtimeOn = true;
  supabase
    .channel('site-manager')
    .on('postgres_changes', { event: '*', schema: 'public' }, (p) => {
      if (!COLLECTIONS.includes(p.table)) return;
      if (p.eventType === 'DELETE') {
        setRows(p.table, (rows) => rows.filter((r) => r.id !== p.old.id));
      } else {
        setRows(p.table, (rows) =>
          rows.some((r) => r.id === p.new.id)
            ? rows.map((r) => (r.id === p.new.id ? { ...r, ...p.new } : r))
            : [...rows, p.new]
        );
      }
    })
    .subscribe();
}

const remote = () => state.mode === 'cloud' && supabase;

// Load every table again (after sign-in, the database shows what this person may see).
const reloadCloud = () => loadCloud({ quiet: true });

// ───── History ─────
// Who changed what. Kept for the records people ask about later; chats, clock-ins and the like are not logged.
const TRACKED = ['delays', 'meetings', 'subcontracts', 'documents', 'requests', 'inspections', 'statements', 'tasks', 'issues', 'expenses', 'budget_lines', 'change_orders', 'workers', 'equipment', 'materials', 'safety', 'drawings', 'contacts', 'logs'];
const SKIP_FIELDS = ['actions', 'moved', 'payments', 'contact_id', 'items', 'lines', 'approved_at', 'ordered_at', 'delivered_at', 'rejected_at', 'signed_at', 'material_id', 'task_id', 'id', 'created_at', 'project_id', 'media', 'photos', 'photo', 'position', 'reactions', 'checklist', 'subtasks', 'steps', 'url', 'file_id', 'started_by', 'finished_by', 'created_by', 'in_by', 'out_by', 'returned_on', 'user_id', 'drawing_id', 'depends_on', 'pin_x', 'pin_y'];
const MAX_ACTIVITY = 600;
const titleOf = (row) => row.name || row.title || row.description || row.summary || row.number || '';
const same = (a, b) => JSON.stringify(a ?? '') === JSON.stringify(b ?? '');

function logActivity(action, name, row, prev, patch) {
  if (!TRACKED.includes(name) || bulk || !state.userId) return;
  const user = state.data.users.find((u) => u.id === state.userId);
  let changes = [];
  if (action === 'update') {
    changes = Object.keys(patch)
      .filter((k) => !SKIP_FIELDS.includes(k) && !same(prev[k], patch[k]))
      .map((k) => ({ field: k, from: prev[k] ?? '', to: patch[k] ?? '' }));
    if (!changes.length) return;
  }
  const list = state.data.activity || [];
  const last = list[list.length - 1];
  const now = Date.now();
  // Dragging a slider or tapping +/– several times is one change, not ten.
  if (action === 'update' && last && last.action === 'update' && last.row_id === row.id && last.user_id === state.userId && now - new Date(last.at) < 60000) {
    const merged = [...last.changes];
    changes.forEach((c) => {
      const i = merged.findIndex((m) => m.field === c.field);
      if (i >= 0) merged[i] = { ...merged[i], to: c.to };
      else merged.push(c);
    });
    const entry = { ...last, at: new Date().toISOString(), changes: merged.filter((m) => !same(m.from, m.to)) };
    setRows('activity', (rows) => (entry.changes.length ? rows.map((r) => (r.id === last.id ? entry : r)) : rows.filter((r) => r.id !== last.id)));
    if (remote()) getOutbox().write(entry.changes.length ? { kind: 'update', table: 'activity', id: last.id, patch: { at: entry.at, changes: entry.changes } } : { kind: 'delete', table: 'activity', id: last.id });
    return;
  }
  const entry = {
    id: uid(),
    created_at: new Date().toISOString(),
    at: new Date().toISOString(),
    project_id: row.project_id || state.projectId,
    user_id: state.userId,
    user_name: user?.name || '',
    action,
    collection: name,
    row_id: row.id,
    title: String(titleOf(row)).slice(0, 120),
    changes,
  };
  setRows('activity', (rows) => [...rows, entry].slice(-MAX_ACTIVITY));
  if (remote()) getOutbox().write({ kind: 'insert', table: 'activity', id: entry.id, row: entry });
}

export async function addRow(name, row) {
  const full = { id: uid(), created_at: new Date().toISOString(), ...row };
  if (SCOPED.includes(name) && !full.project_id) full.project_id = state.projectId;
  setRows(name, (rows) => [...rows, full]);
  if (remote()) {
    const { error } = await getOutbox().write({ kind: 'insert', table: name, id: full.id, row: full });
    if (error) {
      console.error(error);
      setRows(name, (rows) => rows.filter((r) => r.id !== full.id));
      notify('save_failed', 'error');
      return null;
    }
  }
  logActivity('add', name, full);
  return full;
}

export async function updateRow(name, id, patch) {
  const prev = (state.data[name] || []).find((r) => r.id === id);
  if (!prev) return;
  setRows(name, (rows) => rows.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  logActivity('update', name, prev, prev, patch);
  if (remote()) {
    const { error } = await getOutbox().write({ kind: 'update', table: name, id, patch });
    if (error) {
      console.error(error);
      setRows(name, (rows) => rows.map((r) => (r.id === id ? prev : r)));
      notify('save_failed', 'error');
    }
  }
}

export async function removeRow(name, id, { silent = false } = {}) {
  const prev = (state.data[name] || []).find((r) => r.id === id);
  if (!prev) return;
  setRows(name, (rows) => rows.filter((r) => r.id !== id));
  logActivity('delete', name, prev);
  if (!bulk && !silent) offerUndo();
  if (remote()) {
    const { error } = await getOutbox().write({ kind: 'delete', table: name, id });
    if (error) {
      console.error(error);
      setRows(name, (rows) => [...rows, prev]);
      notify('save_failed', 'error');
    }
  }
}

// Replace everything (demo reset / backup restore).
let bulk = false; // demo reset / project delete are confirmed separately and are not undoable
export async function replaceAll(data) {
  const next = { ...emptyData() };
  COLLECTIONS.forEach((c) => {
    if (Array.isArray(data[c])) next[c] = data[c];
  });
  if (remote()) {
    for (const name of COLLECTIONS) {
      const ids = (state.data[name] || []).map((r) => r.id);
      if (ids.length) {
        const { error } = await supabase.from(name).delete().in('id', ids);
        if (error) return notify('save_failed', 'error');
      }
      if (next[name].length) {
        const { error } = await supabase.from(name).insert(next[name]);
        if (error) return notify('save_failed', 'error');
      }
    }
  }
  set({ data: next });
  persist();
  if (!next.users.some((u) => u.id === state.userId)) logout();
}

// ───── Session ─────
function setSession(userId) {
  try {
    if (userId) localStorage.setItem(SESSION_KEY, userId);
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* private mode */
  }
  set({ userId: userId || null });
}

async function restoreCloudSession() {
  try {
    const { data, error } = await supabase.auth.getSession();
    // Offline with an old token: stay signed in on this device; the token is renewed once back online.
    if (!data?.session && !(error && isNetworkError(error))) set({ userId: null });
  } catch {
    set({ userId: null });
  }
}

// Demo accounts all use this password in local mode; real auth goes through Supabase.
export const DEMO_PASSWORD = 'demo';

export async function login(email, password) {
  const byEmail = () => state.data.users.find((u) => (u.email || '').toLowerCase() === String(email).trim().toLowerCase());
  let user = byEmail();
  if (remote()) {
    const { error } = await supabase.auth.signInWithPassword({ email: String(email).trim(), password });
    if (error) return 'login_bad';
    // The database shows nothing before sign-in, so load this person's data now.
    await reloadCloud();
    user = byEmail();
    if (!user) return 'login_no_profile';
  } else if (!user || password !== DEMO_PASSWORD) {
    return 'login_bad';
  }
  setSession(user.id);
  return null;
}

export function loginAs(userId) {
  if (state.mode === 'local' && state.data.users.some((u) => u.id === userId)) setSession(userId);
}

export function logout() {
  if (remote()) {
    supabase.auth.signOut().catch(() => {});
    // A shared phone: the next person must not see this person's data or send their unsent changes.
    set({ data: emptyData() });
    getOutbox().clear();
    try {
      localStorage.removeItem(CLOUD_CACHE_KEY);
    } catch {
      /* private mode */
    }
  }
  setSession(null);
}

export function setProject(id) {
  if (state.projectId !== id) set({ projectId: id });
}

export async function deleteProject(id) {
  bulk = true;
  try {
    await removeProjectRows(id);
  } finally {
    bulk = false;
  }
}
async function removeProjectRows(id) {
  for (const name of SCOPED) {
    for (const r of state.data[name].filter((x) => x.project_id === id)) await removeRow(name, r.id);
  }
  await removeRow('projects', id);
}

export const loadDemo = (lang) => replaceAll(buildSeed(lang));
export const getState = () => state;

const subscribe = (l) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useStore() {
  return useSyncExternalStore(subscribe, getState);
}
// Data as seen from inside the open project: scoped rows are filtered to it.
export function useData() {
  const { data, projectId } = useStore();
  return useMemo(() => {
    const out = {};
    GLOBAL.forEach((c) => (out[c] = data[c]));
    SCOPED.forEach((c) => (out[c] = data[c].filter((r) => r.project_id === projectId)));
    out.project = data.projects.filter((p) => p.id === projectId);
    // Date maths in every view follows this project's working days and shift.
    setWorkCalendar(out.project[0]);
    return out;
  }, [data, projectId]);
}

export function useUser() {
  const { data, userId } = useStore();
  return data.users.find((u) => u.id === userId) || null;
}
