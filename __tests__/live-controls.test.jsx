/* eslint-env jest */
import { act, fireEvent, render, screen } from '@testing-library/react';
import Artplayer from 'artplayer';

import LivePage from '@/app/live/page';

jest.mock('artplayer', () => jest.fn());
jest.mock('next/navigation', () => ({
  useRouter: () => ({ replace: jest.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
jest.mock(
  '@/components/PageLayout',
  () =>
    ({ children }) =>
      children
);

const sources = ['A', 'B', 'C'].map((key) => ({ key, name: '源' + key }));
const channel = (id) => ({
  id,
  name: '频道' + id,
  group: '测试',
  url: 'https://example.test/' + id + '.m3u8',
});
const originalFetch = global.fetch;
const response = (data) => ({
  ok: true,
  json: async () => ({ success: true, data, type: 'm3u8' }),
});
const click = async (target) => {
  await act(async () => {
    fireEvent.click(target);
  });
};
let players;
beforeEach(async () => {
  jest.useFakeTimers();
  window.RUNTIME_CONFIG = { ENABLE_WEB_LIVE: true };
  HTMLElement.prototype.scrollTo = jest.fn();
  players = [];
  Artplayer.mockImplementation(({ url }) => {
    const player = {
      url,
      video: Object.assign(document.createElement('video'), {
        pause: jest.fn(),
        load: jest.fn(),
      }),
      on: jest.fn(),
      off: jest.fn(),
      destroy: jest.fn(),
      toggle: jest.fn(),
    };
    players.push(player);
    return player;
  });
  global.fetch = jest.fn(async (url) => {
    if (url === '/api/live/sources') return response(sources);
    if (url.includes('channels?source=A'))
      return response([channel('1'), channel('2'), channel('3')]);
    if (url.includes('channels?source=B')) return response([]);
    if (url.includes('channels?source=C')) return response([channel('4')]);
    if (url.includes('/epg?')) return response({ programs: [] });
    return response({});
  });
  await act(async () => {
    render(<LivePage />);
  });
  await act(async () => {
    jest.advanceTimersByTime(1300);
  });
  expect(players).toHaveLength(1);
});

afterEach(() => {
  jest.useRealTimers();
  global.fetch = originalFetch;
  delete window.RUNTIME_CONFIG;
  delete HTMLElement.prototype.scrollTo;
});

it('keeps the current live stream when clicked again and loads its initial guide', async () => {
  const first = screen.getByTitle('频道1');
  expect(global.fetch).toHaveBeenCalledWith(
    '/api/live/epg?source=A&tvgId=' + encodeURIComponent('频道1'),
    expect.objectContaining({ signal: expect.anything() })
  );
  await click(first);
  expect(players[0].destroy).not.toHaveBeenCalled();
  expect(players).toHaveLength(1);
  expect(
    global.fetch.mock.calls.filter(([url]) => url.includes('/epg?'))
  ).toHaveLength(1);
  fireEvent.keyDown(first.closest('button'), { key: ' ' });
  expect(players[0].toggle).not.toHaveBeenCalled();
});

it('clears the old channel and favorite on an empty source and recovers on the next source', async () => {
  await click(screen.getByText('直播源'));
  await click(screen.getByText('源B'));
  expect(screen.queryByText('频道1')).toBeNull();
  expect(screen.queryByTitle('收藏')).toBeNull();
  expect(screen.getByText('暂无可用频道')).toBeInTheDocument();
  expect(players[0].destroy).toHaveBeenCalledTimes(1);
  await click(screen.getByText('直播源'));
  await click(screen.getByText('源C'));
  expect(screen.getByTitle('频道4')).toBeInTheDocument();
  expect(players[1].url).toContain('moontv-source=C');
});

it('ignores prechecks that finish after another channel was selected', async () => {
  const previous = global.fetch;
  let finish;
  global.fetch = jest.fn((url, options) => {
    if (url.includes('/precheck?') && url.includes('2.m3u8')) {
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    return previous(url, options);
  });
  await click(screen.getByTitle('频道2'));
  await click(screen.getByTitle('频道3'));
  expect(players[1].url).toContain('3.m3u8');
  await act(async () => {
    finish(response({}));
  });
  expect(players).toHaveLength(2);
  expect(players[1].destroy).not.toHaveBeenCalled();
});

it('locks the source list until the pending switch finishes', async () => {
  let finish;
  global.fetch.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    })
  );
  await click(screen.getByRole('button', { name: '直播源' }));
  await click(screen.getByText('源C'));
  const other = screen.getByText('源B').closest('button');
  expect(other).toBeDisabled();
  await click(other);
  await act(async () => {
    finish(response([channel('4')]));
  });
  expect(
    screen.getByRole('button', { name: '频道', pressed: true })
  ).toBeInTheDocument();
  expect(screen.getByTitle('频道4')).toBeInTheDocument();
  expect(players).toHaveLength(2);
});
