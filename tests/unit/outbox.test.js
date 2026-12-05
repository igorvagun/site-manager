import { describe, it, expect, vi } from 'vitest';
import { createOutbox, enqueue, isNetworkError, OUTBOX_KEY } from '../../src/lib/outbox';

const memory = () => {
  const m = new Map();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), m };
};
const OFFLINE = { error: { message: 'TypeError: Failed to fetch', code: '' }, status: 0 };
const OK = { error: null, status: 201 };
const REFUSED = { error: { message: 'new row violates row-level security policy', code: '42501' }, status: 403 };

describe('isNetworkError', () => {
  it('tells a lost connection from a refusal', () => {
    expect(isNetworkError({ message: 'TypeError: Failed to fetch' }, true)).toBe(true);
    expect(isNetworkError({ message: 'TypeError: Load failed' }, true)).toBe(true);
    expect(isNetworkError({ message: 'anything', status: 0 }, true)).toBe(true);
    expect(isNetworkError({ message: 'anything' }, false)).toBe(true);
    expect(isNetworkError({ message: 'new row violates row-level security policy', status: 403 }, true)).toBe(false);
    expect(isNetworkError(null)).toBe(false);
  });
});

describe('enqueue', () => {
  it('folds edits of a new row into its insert', () => {
    let q = enqueue([], { kind: 'insert', table: 'tasks', id: 'a', row: { id: 'a', name: 'x', progress: 0 } });
    q = enqueue(q, { kind: 'update', table: 'tasks', id: 'a', patch: { progress: 50 } });
    expect(q).toEqual([{ kind: 'insert', table: 'tasks', id: 'a', row: { id: 'a', name: 'x', progress: 50 } }]);
  });
  it('merges repeated edits', () => {
    let q = enqueue([], { kind: 'update', table: 'tasks', id: 'a', patch: { progress: 10 } });
    q = enqueue(q, { kind: 'update', table: 'tasks', id: 'a', patch: { progress: 20, status: 'active' } });
    expect(q).toEqual([{ kind: 'update', table: 'tasks', id: 'a', patch: { progress: 20, status: 'active' } }]);
  });
  it('drops a row created and deleted while offline', () => {
    let q = enqueue([], { kind: 'insert', table: 'issues', id: 'a', row: { id: 'a' } });
    q = enqueue(q, { kind: 'insert', table: 'issues', id: 'b', row: { id: 'b' } });
    q = enqueue(q, { kind: 'delete', table: 'issues', id: 'a' });
    expect(q.map((x) => x.id)).toEqual(['b']);
  });
  it('never changes a change already on its way', () => {
    let q = [{ kind: 'update', table: 'tasks', id: 'a', patch: { progress: 10 } }];
    q = enqueue(q, { kind: 'update', table: 'tasks', id: 'a', patch: { progress: 20 } }, 1);
    expect(q).toHaveLength(2);
  });
});

describe('outbox', () => {
  it('sends straight away when online', async () => {
    const send = vi.fn().mockResolvedValue(OK);
    const box = createOutbox({ storage: memory(), send });
    expect(await box.write({ kind: 'insert', table: 'tasks', id: 'a', row: { id: 'a' } })).toEqual({ ok: true });
    expect(box.size()).toBe(0);
  });

  it('keeps changes made offline, in this browser, and sends them in order later', async () => {
    const storage = memory();
    let online = false;
    const sent = [];
    const send = vi.fn(async (op) => {
      if (!online) return OFFLINE;
      sent.push(op);
      return OK;
    });
    const onChange = vi.fn();
    const box = createOutbox({ storage, send, onChange });
    expect(await box.write({ kind: 'insert', table: 'shifts', id: 's1', row: { id: 's1' } })).toEqual({ queued: true });
    expect(await box.write({ kind: 'update', table: 'tasks', id: 't1', patch: { progress: 40 } })).toEqual({ queued: true });
    expect(box.size()).toBe(2);
    expect(JSON.parse(storage.getItem(OUTBOX_KEY))).toHaveLength(2);
    expect(onChange).toHaveBeenLastCalledWith(2);

    // The page is reloaded while still offline: nothing is lost.
    const again = createOutbox({ storage, send });
    expect(again.size()).toBe(2);
    expect(await again.flush()).toBe(2);

    online = true;
    expect(await again.flush()).toBe(0);
    expect(sent.map((o) => o.id)).toEqual(['s1', 't1']);
    expect(storage.getItem(OUTBOX_KEY)).toBeNull();
  });

  it('waits behind earlier changes so the order is kept', async () => {
    let online = false;
    const sent = [];
    const send = async (op) => (online ? (sent.push(op.id), OK) : OFFLINE);
    const box = createOutbox({ storage: memory(), send });
    await box.write({ kind: 'insert', table: 'issues', id: 'first', row: {} });
    online = true;
    await box.write({ kind: 'insert', table: 'issues', id: 'second', row: {} });
    await box.flush();
    expect(sent).toEqual(['first', 'second']);
  });

  it('reports a change the server refuses and goes on with the rest', async () => {
    let online = false;
    const send = async (op) => (!online ? OFFLINE : op.id === 'bad' ? REFUSED : OK);
    const onDropped = vi.fn();
    const box = createOutbox({ storage: memory(), send, onDropped });
    await box.write({ kind: 'insert', table: 'expenses', id: 'bad', row: {} });
    await box.write({ kind: 'insert', table: 'issues', id: 'good', row: {} });
    online = true;
    expect(await box.flush()).toBe(0);
    expect(onDropped).toHaveBeenCalledTimes(1);
    expect(onDropped.mock.calls[0][0].id).toBe('bad');
  });

  it('returns a refusal to the caller when online, so the screen can be put back', async () => {
    const box = createOutbox({ storage: memory(), send: async () => REFUSED });
    const r = await box.write({ kind: 'update', table: 'tasks', id: 'a', patch: {} });
    expect(r.error.code).toBe('42501');
    expect(box.size()).toBe(0);
  });

  it('treats a repeated insert that already reached the server as saved', async () => {
    const box = createOutbox({ storage: memory(), send: async () => ({ error: { code: '23505', message: 'duplicate key value' }, status: 409 }) });
    expect(await box.write({ kind: 'insert', table: 'tasks', id: 'a', row: {} })).toEqual({ ok: true });
  });

  it('retries when the sign-in token ran out instead of losing the change', async () => {
    let expired = true;
    const send = async () => (expired ? { error: { code: 'PGRST301', message: 'JWT expired' }, status: 401 } : OK);
    const box = createOutbox({ storage: memory(), send });
    expect(await box.write({ kind: 'update', table: 'tasks', id: 'a', patch: {} })).toEqual({ queued: true });
    expired = false;
    expect(await box.flush()).toBe(0);
  });

  it('a thrown network error counts as offline', async () => {
    const box = createOutbox({ storage: memory(), send: async () => { throw new TypeError('Failed to fetch'); } });
    expect(await box.write({ kind: 'delete', table: 'tasks', id: 'a' })).toEqual({ queued: true });
  });
});
