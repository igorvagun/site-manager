// Cloud mode without a connection: changes wait here, saved in this browser, and are sent in order once the
// connection is back. The screen already shows them (the store updates first), so nothing is lost while
// the phone is in a basement or on the top floor.

export const OUTBOX_KEY = 'site-manager:outbox:v1';

// A failure to reach the server (as opposed to the server saying no).
export function isNetworkError(error, online = typeof navigator === 'undefined' ? true : navigator.onLine) {
  if (!error) return false;
  if (!online) return true;
  if (error.status === 0) return true;
  const text = `${error.name || ''} ${error.message || ''} ${error.details || ''}`;
  return /failed to fetch|fetch failed|networkerror|network request failed|load failed|timed? ?out|ERR_INTERNET|ERR_NETWORK/i.test(text);
}

// Worth trying again later: no connection, or the sign-in token ran out (the client renews it once back online).
export const isRetryable = (error) =>
  isNetworkError(error) || error?.status === 401 || error?.code === 'PGRST301' || /jwt expired/i.test(error?.message || '');

// The row was already saved (the reply was lost on the way back): sending it again is not an error.
const alreadySaved = (op, error) => op.kind === 'insert' && (error?.code === '23505' || /duplicate key/i.test(error?.message || ''));

// Fold a new change into the waiting ones, so a row edited ten times offline is sent once.
// `from` skips changes already on their way to the server (they can no longer be changed).
export function enqueue(queue, op, from = 0) {
  const q = [...queue];
  let i = -1;
  for (let k = q.length - 1; k >= from; k--) {
    if (q[k].table === op.table && q[k].id === op.id) {
      i = k;
      break;
    }
  }
  const last = i >= 0 ? q[i] : null;
  if (last && op.kind === 'update') {
    if (last.kind === 'insert') q[i] = { ...last, row: { ...last.row, ...op.patch } };
    else if (last.kind === 'update') q[i] = { ...last, patch: { ...last.patch, ...op.patch } };
    else q.push(op);
    return q;
  }
  if (last && op.kind === 'delete' && last.kind === 'insert') {
    // Created and removed while offline: the server never needs to hear about it.
    return q.filter((x, k) => k < from || !(x.table === op.table && x.id === op.id));
  }
  if (last && op.kind === 'delete' && last.kind === 'update') {
    q.splice(i, 1);
  }
  q.push(op);
  return q;
}

export function createOutbox({ storage, send, onChange = () => {}, onDropped = () => {} }) {
  let queue = [];
  try {
    queue = JSON.parse(storage.getItem(OUTBOX_KEY) || '[]');
    if (!Array.isArray(queue)) queue = [];
  } catch {
    queue = [];
  }
  let flushing = null;

  const save = () => {
    try {
      if (queue.length) storage.setItem(OUTBOX_KEY, JSON.stringify(queue));
      else storage.removeItem(OUTBOX_KEY);
    } catch {
      // Storage full: the changes still sit in memory until the page is closed.
    }
    onChange(queue.length);
  };

  const attempt = async (op) => {
    let error = null;
    try {
      const res = await send(op);
      if (res?.error) error = { ...res.error, message: res.error.message, status: res.status ?? res.error.status };
    } catch (e) {
      error = e;
    }
    if (!error || alreadySaved(op, error)) return 'ok';
    return isRetryable(error) ? 'offline' : { error };
  };

  // Send everything waiting, oldest first. Stops at the first connection failure and keeps the rest.
  function flush() {
    // Already sending: go again once that round is over, so changes added meanwhile are included.
    if (flushing) return flushing.then(() => flush());
    flushing = (async () => {
      while (queue.length) {
        const op = queue[0];
        const r = await attempt(op);
        if (r === 'offline') break;
        queue = queue.slice(1);
        save();
        if (r !== 'ok') onDropped(op, r.error);
      }
      return queue.length;
    })().finally(() => (flushing = null));
    return flushing;
  }

  // Send one change now. Resolves { ok } when saved, { queued } when it waits for the connection,
  // or { error } when the server refused it (the caller puts the screen back).
  async function write(op) {
    if (queue.length || flushing) {
      // Keep the order: anything newer waits behind what is already waiting.
      queue = enqueue(queue, op, flushing ? 1 : 0);
      save();
      flush();
      return { queued: true };
    }
    const r = await attempt(op);
    if (r === 'ok') return { ok: true };
    if (r === 'offline') {
      queue = enqueue(queue, op);
      save();
      return { queued: true };
    }
    return r;
  }

  const clear = () => {
    queue = [];
    save();
  };

  return { write, flush, clear, size: () => queue.length, pending: () => [...queue] };
}
