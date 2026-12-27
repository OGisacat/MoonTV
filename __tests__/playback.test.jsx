/* eslint-env jest */
import { act, render } from '@testing-library/react';
import Artplayer from 'artplayer';

import { getAllPlayRecords, getAllSkipConfigs } from '@/lib/db.client';

import PlayPage from '@/app/play/page';

jest.mock('@/lib/db.client', () => {
  const db = jest.requireActual('@/lib/db.client');
  return {
    ...db,
    getAllPlayRecords: jest.fn(db.getAllPlayRecords),
    getAllSkipConfigs: jest.fn(db.getAllSkipConfigs),
  };
});

jest.mock('next/navigation', () => ({
  useRouter: () => ({}),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
jest.mock(
  '@/components/PageLayout',
  () =>
    ({ children }) =>
      children
);
let mockSelector;
jest.mock('@/components/EpisodeSelector', () => (props) => {
  mockSelector = props;
  return null;
});

// Artplayer pauses the previous video synchronously when switching URLs.
jest.mock('artplayer', () => jest.fn());
const originalFetch = global.fetch;
const source = (name, count) => ({
  source: name,
  source_name: name,
  id: '1',
  title: 'Test Show',
  year: '2026',
  episodes: Array.from({ length: count }, (_, i) => name + (i + 1) + '.m3u8'),
  episodes_titles: [],
});
const first = source('A', 10);
const second = source('B', 3);
const record = {
  title: first.title,
  year: first.year,
  index: 8,
  total_episodes: 10,
  play_time: 1234,
  total_time: 2400,
  search_title: 'Test',
  save_time: Date.now(),
};
const stored = () => JSON.parse(localStorage.getItem('moontv_play_records'));

let player;
beforeEach(() => {
  jest.useFakeTimers();
  localStorage.clear();
  jest.clearAllMocks();
  localStorage.setItem('enableOptimization', 'false');
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ results: [first, second] }),
  });
  mockSelector = null;
  player = null;
  Artplayer.mockImplementation((options) => {
    const handlers = {};
    player = {
      options,
      video: document.createElement('video'),
      notice: {},
      duration: 2400,
      currentTime: 0,
      destroy: jest.fn(),
      on(type, handler) {
        (handlers[type] ||= []).push(handler);
      },
      emit(type) {
        handlers[type]?.forEach((handler) => handler());
      },
      set switch(url) {
        this.emit('pause');
        this.currentTime = 0;
        this.options.url = url;
      },
    };
    return player;
  });
});
afterEach(() => {
  jest.useRealTimers();
  global.fetch = originalFetch;
});

async function open(records, query = 'source=A&id=1&stitle=Test') {
  window.history.replaceState(
    {},
    '',
    '/play?title=Test+Show&year=2026&' + query
  );
  localStorage.setItem('moontv_play_records', JSON.stringify(records));
  let page;
  await act(async () => {
    page = render(<PlayPage />);
  });
  await act(async () => {
    player?.emit('video:canplay');
  });
  return page;
}

it('restores the resolved source and its intro settings on title-only entry', async () => {
  localStorage.setItem(
    'moontv_skip_configs',
    JSON.stringify({
      'A+1': { enable: true, intro_time: 60, outro_time: 0 },
    })
  );
  await open({ 'A+1': record }, 'prefer=true');
  expect(player.options.url).toBe('A8.m3u8');
  expect(player.currentTime).toBe(1234);
  expect(
    player.options.settings.find((s) => s.name === '跳过片头片尾').switch
  ).toBe(true);
});

it('repairs a past out-of-range record without carrying its timestamp', async () => {
  await open({ 'A+1': { ...record, index: 11 } });
  expect(player?.options.url).toBe('A1.m3u8');
  expect(player.currentTime).toBe(0);
});

it('stores a valid position before migrating to a shorter source', async () => {
  await open({ 'A+1': record });
  await act(async () => {
    await mockSelector.onSourceChange('B', '1', first.title);
  });
  expect(stored()['B+1']).toMatchObject({
    index: 1,
    total_episodes: 3,
    play_time: 0,
    total_time: 0,
    watched_episodes: { 8: expect.any(Number) },
  });
  expect(stored()['A+1']).toBeUndefined();
  expect(player.options.url).toBe('B1.m3u8');
});

it('keeps the time on a compatible source and ignores a second switch while saving', async () => {
  await open({ 'A+1': { ...record, index: 2 } });
  await act(async () => {
    await Promise.all([
      mockSelector.onSourceChange('B', '1', first.title),
      mockSelector.onSourceChange('B', '1', first.title),
    ]);
  });
  await act(async () => {
    player.emit('video:canplay');
  });
  expect(player.options.url).toBe('B2.m3u8');
  expect(player.currentTime).toBe(1234);
  expect(stored()['B+1']).toMatchObject({ index: 2, play_time: 1234 });
});

it('merges only the same show, independent of search terms, within 180 days', async () => {
  await open({
    'X+1': { ...record, title: 'Test Movie', index: 5 },
    'Y+1': { ...record, title: 'testshow', search_title: 'Show', index: 2 },
    'Z+1': { ...record, year: '2025', index: 3 },
    'W+1': { ...record, save_time: Date.now() - 181 * 86400000 },
  });
  expect(mockSelector.watchedEpisodes).toEqual({ 2: record.save_time });
});

it('keeps the previous time on the previous episode when switching during playback', async () => {
  await open({ 'A+1': record });
  player.currentTime = 1337;
  await act(async () => {
    mockSelector.onChange(3);
  });
  expect(stored()['A+1']).toMatchObject({ index: 8, play_time: 1337 });
  expect(player.options.url).toBe('A4.m3u8');
});

it('does not let delayed autoplay override a manual selection', async () => {
  await open({ 'A+1': record });
  await act(async () => {
    player.emit('video:ended');
  });
  await act(async () => {
    mockSelector.onChange(1);
  });
  await act(async () => {
    jest.advanceTimersByTime(1000);
  });
  expect(player.options.url).toBe('A2.m3u8');
});

it('advances once after playback finishes without any manual input', async () => {
  await open({ 'A+1': record });
  await act(async () => {
    player.emit('video:ended');
    player.emit('video:ended');
    jest.advanceTimersByTime(1000);
  });
  expect(player.options.url).toBe('A9.m3u8');
});

it('cleans up manual landscape after React detaches the player element', async () => {
  const ua = jest
    .spyOn(window.navigator, 'userAgent', 'get')
    .mockReturnValue('iPhone');
  const remove = jest.spyOn(window, 'removeEventListener');
  try {
    const page = await open({});
    const control = player.options.controls.find(
      (c) => c.name === 'ios-manual-landscape'
    );
    control.click();
    expect(document.body).toHaveClass('ios-manual-landscape-page');
    page.unmount();
    expect(document.body).not.toHaveClass('ios-manual-landscape-page');
    expect(document.documentElement).not.toHaveClass(
      'ios-manual-landscape-page'
    );
    expect(
      document.querySelector('meta[data-ios-manual-landscape-theme-color]')
    ).toBeNull();
    expect(remove).toHaveBeenCalledWith('resize', expect.any(Function));
  } finally {
    ua.mockRestore();
    remove.mockRestore();
  }
});

it('does not start episode one over slow playback history, even if settings time out', async () => {
  let finish;
  getAllPlayRecords.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  getAllSkipConfigs.mockReturnValueOnce(new Promise(() => undefined));
  await open({});
  await act(async () => {
    jest.advanceTimersByTime(4000);
  });
  expect(player).toBeNull();
  await act(async () => {
    finish({ 'A+1': record });
  });
  expect(player.options.url).toBe('A8.m3u8');
  expect(getAllPlayRecords).toHaveBeenCalledTimes(1);
});

it('uses a fresher history event received during source selection', async () => {
  let resolve;
  global.fetch.mockReturnValueOnce(
    new Promise((done) => {
      resolve = done;
    })
  );
  await open({ 'A+1': { ...record, index: 2 } });
  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('playRecordsUpdated', { detail: { 'A+1': record } })
    );
    resolve({ ok: true, json: async () => ({ results: [first] }) });
  });
  expect(player.options.url).toBe('A8.m3u8');
});
