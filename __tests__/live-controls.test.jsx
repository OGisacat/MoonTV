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
  Artplayer.mockImplementation((option) => {
    const player = {
      option,
      url: option.url,
      notice: {},
      pause: jest.fn(),
      setting: {
        find: (name) => option.settings.find((item) => item.name === name),
      },
      video: Object.assign(document.createElement('video'), {
        autoplay: option.autoplay,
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
  localStorage.removeItem('moontv_background_playback');
  global.fetch = originalFetch;
  delete window.RUNTIME_CONFIG;
  delete HTMLElement.prototype.scrollTo;
});

it('offers background playback and a sleep timer without an episode option on live TV', () => {
  const [player] = players;
  expect(player.option.setting).toBe(true);
  const background = player.setting.find('background-playback');
  expect(background).toMatchObject({ html: '后台播放', switch: false });
  expect(background.onSwitch.call(player)).toBe(true);
  expect(background.onSwitch.call(player)).toBe(false);
  const timer = player.setting.find('sleep-timer');
  expect(timer.html).toBe('定时关闭');
  expect(timer.selector.map((item) => item.html)).not.toContain('播完本集');
});

it('keeps the original deadline when changing channels and pauses only the new player', async () => {
  const minute = 60_000;
  const [first] = players;
  const timer = first.setting.find('sleep-timer');
  const preset = timer.selector.find((item) => item.html === '15 分钟');
  timer.onSelect.call(first, preset);
  act(() => jest.advanceTimersByTime(5 * minute));
  await click(screen.getByTitle('频道2'));

  expect(first.destroy).toHaveBeenCalledTimes(1);
  const current = players[1];
  expect(current.url).toContain('2.m3u8');
  const activeTimer = current.setting.find('sleep-timer');
  expect(activeTimer.tooltip).toBe('剩余 10 分钟');
  expect(current.video.autoplay).toBe(true);
  act(() => jest.advanceTimersByTime(10 * minute - 1));
  expect(current.pause).not.toHaveBeenCalled();
  act(() => jest.advanceTimersByTime(1));
  expect(current.pause).toHaveBeenCalledTimes(1);
  expect(current.video.autoplay).toBe(false);
  expect(current.notice.show).toContain('已暂停播放');
  expect(activeTimer.tooltip).toBe('不限时');
  expect(activeTimer.selector.filter((item) => item.default)).toEqual([
    expect.objectContaining({ html: '不限时' }),
  ]);
  expect(first.pause).not.toHaveBeenCalled();
});

it('does not autoplay when the timer expires during a channel precheck', async () => {
  const [first] = players;
  const timer = first.setting.find('sleep-timer');
  timer.onSelect.call(
    first,
    timer.selector.find((item) => item.value === 15)
  );
  const previous = global.fetch;
  let finish;
  global.fetch = jest.fn((url, options) => {
    if (url.includes('/precheck?')) {
      return new Promise((resolve) => {
        finish = resolve;
      });
    }
    return previous(url, options);
  });
  await click(screen.getByTitle('频道2'));
  expect(first.destroy).toHaveBeenCalledTimes(1);
  act(() => jest.advanceTimersByTime(15 * 60_000));
  expect(first.pause).not.toHaveBeenCalled();
  await act(async () => {
    finish(response({}));
  });
  expect(players[1].option.autoplay).toBe(false);
  expect(players[1].setting.find('sleep-timer').tooltip).toBe('不限时');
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
