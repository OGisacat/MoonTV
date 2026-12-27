/** @jest-environment node */
/* eslint-env jest */
import { ReadableStream } from 'stream/web';

import { getAvailableApiSites } from '@/lib/config';
import { searchFromApi } from '@/lib/downstream';
import { getCachedSearchPage } from '@/lib/search-cache';

import { GET as search } from '@/app/api/search/route';
import { GET as stream } from '@/app/api/search/ws/route';

jest.mock('next/server', () => ({
  NextResponse: {
    json: (data, init) => ({ data: JSON.parse(JSON.stringify(data)), ...init }),
  },
}));
jest.mock('@/lib/auth', () => ({
  getAuthInfoFromCookie: () => ({ username: 'viewer' }),
}));
jest.mock('@/lib/config', () => ({
  API_CONFIG: {
    search: { path: '?wd=', pagePath: '?wd={query}&pg={page}' },
  },
  getConfig: async () => ({ SiteConfig: { SearchDownstreamMaxPage: 3 } }),
  getCacheTime: async () => 300,
  getAvailableApiSites: jest.fn(),
}));
jest.mock('@/lib/utils', () => ({ cleanHtmlTags: (text) => text }));

const site = { key: 'demo', name: 'Demo', api: 'https://example.test/' };
const request = (q) => ({
  url: 'https://example.test/api/search?q=' + q,
  signal: new AbortController().signal,
});

function page(id, pagecount = 1, type_name = '电影') {
  return {
    ok: true,
    json: async () => ({
      pagecount,
      list: [
        {
          vod_id: id,
          vod_name: 'Demo',
          vod_play_url: 'HD$https://example.test/video.m3u8',
          type_name,
        },
      ],
    }),
  };
}

// Jest 27's node environment omits the Web response and stream globals.
beforeEach(() => {
  global.ReadableStream = ReadableStream;
  global.Response = class {
    constructor(body) {
      this.body = body;
    }
  };
  global.fetch = jest.fn();
  getAvailableApiSites.mockResolvedValue([site]);
});

test('repeated and overlapping searches leave each cached page intact', async () => {
  fetch.mockResolvedValueOnce(page(1, 2)).mockResolvedValueOnce(page(2));
  const first = await searchFromApi(site, 'repeat');
  const other = await Promise.all([
    searchFromApi(site, 'repeat'),
    searchFromApi(site, 'repeat'),
  ]);
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(getCachedSearchPage(site.key, 'repeat', 1).data).toHaveLength(1);
  for (const results of [first, ...other]) {
    expect(results.map((item) => item.id)).toEqual(['1', '2']);
  }
});

test('a stream with no available sites completes and closes', async () => {
  getAvailableApiSites.mockResolvedValueOnce([]);
  const response = await stream(request('empty'));
  const reader = response.body.getReader();
  const read = async () => {
    const { value } = await reader.read();
    return JSON.parse(new TextDecoder().decode(value).slice(6));
  };
  expect(await read()).toMatchObject({ type: 'start', totalSources: 0 });
  expect(await read()).toMatchObject({
    type: 'complete',
    completedSources: 0,
    totalResults: 0,
  });
  expect((await reader.read()).done).toBe(true);
});

test('cancelling a stream aborts the source without caching a timeout', async () => {
  let sourceSignal;
  fetch.mockImplementation((_, { signal }) => {
    sourceSignal = signal;
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason));
    });
  });
  const response = await stream(request('cancel'));
  const reader = response.body.getReader();
  await reader.read();
  await reader.cancel();
  expect(sourceSignal.aborted).toBe(true);
  fetch.mockResolvedValueOnce(page(1));
  expect(await searchFromApi(site, 'cancel')).toHaveLength(1);
});

test('both transports apply the same source filter and do not share viewer results', async () => {
  fetch
    .mockResolvedValueOnce(page(1, 2))
    .mockResolvedValueOnce(page(2, 1, '福利'));
  const response = await search(request('viewer'));
  expect(response.headers['Cache-Control']).toContain('private');
  expect(response.data.results.map((item) => item.id)).toEqual(['1']);

  const streamed = await stream(request('viewer'));
  const events = [];
  for await (const chunk of streamed.body) {
    events.push(JSON.parse(new TextDecoder().decode(chunk).slice(6)));
  }
  expect(events[1]).toMatchObject({
    type: 'source_result',
    results: response.data.results,
  });
  expect(events[2]).toMatchObject({ type: 'complete', totalResults: 1 });
});

test('aborting the HTTP request while reading the body stops pagination', async () => {
  const controller = new AbortController();
  const req = { ...request('body'), signal: controller.signal };
  let notify;
  const reading = new Promise((resolve) => {
    notify = resolve;
  });
  fetch.mockImplementationOnce(async (_, { signal }) => ({
    ok: true,
    json: () =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason));
        notify();
      }),
  }));

  const response = search(req);
  await reading;
  controller.abort();
  expect((await response).data.results).toEqual([]);
  expect(getCachedSearchPage(site.key, 'body', 1)).toBeNull();
});
