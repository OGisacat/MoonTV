/* eslint-env jest */
/* eslint-disable @typescript-eslint/no-var-requires */
const originalFetch = global.fetch;
const favorite = { title: 'A', source_name: 'Test' };
const records = { 'test+1': favorite };
const updated = jest.fn();

function login(username, timestamp = 1) {
  const auth = JSON.stringify({ username, timestamp });
  document.cookie = `auth=${encodeURIComponent(auth)}; path=/`;
}

function loadDb(storage = 'upstash') {
  window.RUNTIME_CONFIG = { STORAGE_TYPE: storage };
  return require('../src/lib/db.client');
}

function response(data) {
  return { ok: true, json: async () => data };
}

function deferredFetch() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  global.fetch.mockReturnValueOnce(promise);
  return (data) => resolve(response(data));
}

function cached(username = 'alice') {
  return JSON.parse(localStorage.getItem('moontv_cache_' + username))?.favorites
    ?.data;
}

beforeEach(() => {
  jest.resetModules();
  global.fetch = jest.fn().mockResolvedValue(response({}));
  login('alice');
  updated.mockClear();
  window.addEventListener('favoritesUpdated', updated);
});

afterEach(() => {
  window.removeEventListener('favoritesUpdated', updated);
  localStorage.clear();
  delete window.RUNTIME_CONFIG;
  document.cookie = 'auth=;max-age=0;path=/';
  global.fetch = originalFetch;
  jest.restoreAllMocks();
});

it('shares one cold request across cards and reads cached results during a single refresh', async () => {
  const db = loadDb();
  const checks = () =>
    Array.from({ length: 24 }, (_, i) => db.isFavorited('test', String(i)));
  global.fetch.mockResolvedValueOnce(response(records));
  const [all, flags] = await Promise.all([
    db.getAllFavorites(),
    Promise.all(checks()),
  ]);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(all).toEqual(records);
  expect(flags.filter(Boolean)).toHaveLength(1);
  expect(flags[1]).toBe(true);

  const finish = deferredFetch();
  expect(await Promise.all(checks())).toEqual(flags);
  expect(global.fetch).toHaveBeenCalledTimes(2);
  const event = new Promise((resolve) =>
    window.addEventListener('favoritesUpdated', resolve, { once: true })
  );
  finish({});
  expect((await event).detail).toEqual({});
  expect(updated).toHaveBeenCalledTimes(1);
  expect(cached()).toEqual({});
});

it('ignores the old session on account changes, logout and cache reset', async () => {
  const db = loadDb();
  const finish = deferredFetch();
  const alice = db.getAllFavorites();
  login('bob');
  const finishBob = deferredFetch();
  const bob = db.getAllFavorites();
  expect(global.fetch).toHaveBeenCalledTimes(2);
  finish(records);
  expect(await alice).toEqual({});
  expect(cached('bob')).toBeUndefined();
  document.cookie = 'auth=;max-age=0;path=/';
  finishBob(records);
  expect(await bob).toEqual({});
  login('alice', 2);
  const finishOld = deferredFetch();
  const old = db.getAllFavorites();
  db.clearUserCache();
  finishOld(records);
  expect(await old).toEqual({});
  expect(cached()).toBeUndefined();
  expect(updated).not.toHaveBeenCalled();
});

it('keeps optimistic saves when an older read completes before or after a write', async () => {
  const db = loadDb();
  const finishRead = deferredFetch();
  const read = db.getAllFavorites();
  const finishWrite = deferredFetch();
  const write = db.saveFavorite('test', '1', favorite);
  expect(await db.isFavorited('test', '1')).toBe(true);
  expect(global.fetch).toHaveBeenCalledTimes(2);
  finishWrite({});
  await write;
  finishRead({});
  expect(await read).toEqual(records);
  expect(cached()).toEqual(records);
  expect(updated).toHaveBeenCalledTimes(1);
});

it.each(['deleteFavorite', 'clearAllFavorites'])(
  'keeps %s when a refresh returns stale records',
  async (action) => {
    const db = loadDb();
    global.fetch.mockResolvedValueOnce(response(records));
    await db.getAllFavorites();
    global.fetch.mockResolvedValueOnce(response({})); // play records
    const finish = deferredFetch();
    const refresh = db.refreshAllCache();
    await db[action]('test', '1');
    finish(records);
    await refresh;
    expect(cached()).toEqual({});
    expect(updated).toHaveBeenCalledTimes(1);
  }
);

it('retries a failed shared read and reconciles rejected optimistic writes', async () => {
  const db = loadDb();
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
  jest.spyOn(console, 'error').mockImplementation(() => undefined);
  global.fetch.mockRejectedValueOnce(new Error('offline'));
  expect(
    await Promise.all([db.getAllFavorites(), db.getAllFavorites()])
  ).toEqual([{}, {}]);
  expect(global.fetch).toHaveBeenCalledTimes(1);
  global.fetch.mockResolvedValueOnce(response(records));
  expect(await db.getAllFavorites()).toEqual(records);

  global.fetch.mockRejectedValueOnce(new Error('failed write'));
  global.fetch.mockResolvedValueOnce(response(records));
  await expect(db.deleteFavorite('test', '1')).rejects.toThrow('failed write');
  expect(cached()).toEqual(records);
  expect(updated.mock.calls.map(([event]) => event.detail)).toEqual([
    {},
    records,
  ]);
  expect(global.fetch).toHaveBeenCalledTimes(4);
});

it('keeps browser-only favorites local and dispatches changes', async () => {
  const db = loadDb('localstorage');
  await db.saveFavorite('test', '1', favorite);
  expect(await db.isFavorited('test', '1')).toBe(true);
  await db.deleteFavorite('test', '1');
  expect(await db.isFavorited('test', '1')).toBe(false);
  expect(global.fetch).not.toHaveBeenCalled();
  expect(updated).toHaveBeenCalledTimes(2);
});
