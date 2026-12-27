/** @jest-environment node */
/* eslint-env jest */
import { gzipSync } from 'zlib';

import { db } from '@/lib/db';
import { isHashed } from '@/lib/password';
import { BaseRedisStorage } from '@/lib/redis-base.db';
import { UpstashRedisStorage } from '@/lib/upstash.db';

import { POST } from '@/app/api/admin/data_migration/import/route';

jest.mock('next/server', () => ({
  NextResponse: {
    json: (data, init) => ({ data, status: init?.status ?? 200 }),
  },
}));
jest.mock('@/lib/auth', () => ({
  getAuthInfoFromCookie: () => ({ username: 'test-owner' }),
}));
jest.mock('@/lib/config', () => ({
  configSelfCheck: jest.fn((config) => config),
  setCachedConfig: jest.fn(),
}));
jest.mock('@/lib/crypto', () => ({
  SimpleCrypto: { decrypt: (data) => data },
}));
jest.mock('redis', () => ({}));
jest.mock('@upstash/redis', () => ({}));
jest.mock('@/lib/db', () => {
  const { DbManager } = jest.requireActual('@/lib/db');
  return {
    db: Object.assign(Object.create(DbManager.prototype), {
      clearAllData: jest.fn(),
      saveAdminConfig: jest.fn(),
    }),
  };
});

const originalEnv = process.env;
beforeEach(() => {
  jest.clearAllMocks();
  process.env = {
    ...originalEnv,
    NEXT_PUBLIC_STORAGE_TYPE: 'redis',
    USERNAME: 'test-owner',
  };
});
afterEach(() => {
  process.env = originalEnv;
});

function restore(userData) {
  const data = { adminConfig: { UserConfig: { Users: [] } }, userData };
  const file = {
    text: async () => gzipSync(JSON.stringify({ data })).toString('base64'),
  };
  return POST({
    formData: async () =>
      new Map([
        ['file', file],
        ['password', 'test'],
      ]),
  });
}

it.each([BaseRedisStorage, UpstashRedisStorage])(
  'restores current and legacy accounts with %p',
  async (Storage) => {
    const values = new Map();
    const add = jest.fn();
    db.storage = Object.assign(Object.create(Storage.prototype), {
      client: {
        sAdd: add,
        sadd: add,
        set: (key, value) => values.set(key, value),
        get: (key) => values.get(key),
      },
      withRetry: (operation) => operation(),
    });
    await db.registerUser('viewer', 'test-password');
    const saved = values.get('u:viewer:pwd');
    values.clear();
    add.mockClear();
    const res = await restore({
      viewer: { password: saved },
      legacy: { password: 'test-legacy' },
    });
    expect(res.status).toBe(200);
    expect(add).toHaveBeenCalledTimes(2);
    expect(await db.verifyUser('viewer', 'test-password')).toBe(true);
    expect(await db.verifyUser('legacy', 'test-legacy')).toBe(true);
    expect(isHashed(values.get('u:legacy:pwd'))).toBe(true);
    // A normal registration always hashes the new password, even if it looks like a stored value.
    await db.registerUser('separate', saved);
    expect(values.get('u:separate:pwd')).not.toEqual(saved);
  }
);

it.each([[], { invalid: null }, { invalid: { password: {} } }])(
  'rejects invalid account data before clearing storage (%p)',
  async (users) => {
    expect((await restore(users)).status).toBe(400);
    expect(db.clearAllData).not.toHaveBeenCalled();
  }
);
