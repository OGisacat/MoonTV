/* eslint-env jest */
import { act, fireEvent, render, screen } from '@testing-library/react';
import Artplayer from 'artplayer';
import Hls from 'hls.js';

import PlayPage from '@/app/play/page';

const mockPush = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ push: mockPush }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
jest.mock(
  '@/components/PageLayout',
  () =>
    ({ children }) =>
      children
);

// Mount the real player, including its settings and control DOM. Replace the
// media transport because jsdom does not implement decoding or HLS.
jest.mock('hls.js', () => {
  const FakeHls = jest.fn((config) => ({
    config,
    loadSource: jest.fn(),
    attachMedia: jest.fn(),
    destroy: jest.fn(),
    on: jest.fn(),
  }));
  FakeHls.DefaultConfig = { loader: class {} };
  FakeHls.Events = { ERROR: 'error' };
  return FakeHls;
});

const source = (name) => ({
  id: '1',
  source: name,
  source_name: name + ' source',
  title: 'Demo',
  year: '2026',
  poster: 'https://example.com/demo.png',
  episodes: [1, 2, 3].map((i) => `https://example.com/${name}${i}.m3u8`),
  episodes_titles: [],
});

const originalFetch = global.fetch;
const player = () => Artplayer.instances[0];
const video = () => player().video;
const click = async (el) => {
  await act(async () => {
    fireEvent.click(el);
  });
};
async function ready() {
  await act(async () => {
    jest.advanceTimersByTime(10);
  });
  await act(async () => {
    fireEvent.loadedMetadata(video());
    fireEvent.canPlay(video());
  });
  await act(async () => {
    jest.advanceTimersByTime(10);
  });
}

beforeEach(async () => {
  jest.useFakeTimers();
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  jest
    .spyOn(HTMLMediaElement.prototype, 'pause')
    .mockImplementation(() => undefined);
  jest
    .spyOn(HTMLMediaElement.prototype, 'load')
    .mockImplementation(() => undefined);
  jest
    .spyOn(HTMLMediaElement.prototype, 'duration', 'get')
    .mockReturnValue(600);
  HTMLElement.prototype.scrollTo = jest.fn();
  URL.revokeObjectURL = jest.fn();
  localStorage.clear();
  localStorage.setItem('enableOptimization', 'false');
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ results: [source('A'), source('B')] }),
  });
  window.history.replaceState({}, '', '/play?title=Demo&source=A&id=1');
  await act(async () => {
    render(<PlayPage />);
  });
  expect(Artplayer.instances).toHaveLength(1);
  await ready();
});

afterEach(() => {
  jest.restoreAllMocks();
  jest.useRealTimers();
  global.fetch = originalFetch;
  delete HTMLElement.prototype.scrollTo;
  delete URL.revokeObjectURL;
});

it('sets and clears the intro and outro through the player settings', async () => {
  await click(player().controls.setting);
  expect(player().setting.show).toBe(true);
  video().currentTime = 25;
  await click(screen.getByText('设置片头'));
  expect(player().setting.find('设置片头').tooltip).toBe('00:25');
  video().currentTime = 570;
  await click(screen.getByText('设置片尾'));
  expect(player().setting.find('设置片尾').tooltip).toBe('-00:30');
  await click(screen.getByText('跳过片头片尾'));
  expect(player().setting.find('跳过片头片尾').switch).toBe(true);
  expect(
    JSON.parse(localStorage.getItem('moontv_skip_configs'))['A+1']
  ).toEqual({ enable: true, intro_time: 25, outro_time: -30 });
  await click(screen.getByText('删除跳过配置'));
  expect(player().setting.find('跳过片头片尾').switch).toBe(false);
  expect(player().setting.find('设置片头').tooltip).toBe('设置片头时间');
  expect(player().setting.find('设置片尾').tooltip).toBe('设置片尾时间');
  expect(
    JSON.parse(localStorage.getItem('moontv_skip_configs'))['A+1']
  ).toBeUndefined();
});

it('keeps the setting labels and existing values on invalid skip positions', async () => {
  await click(player().controls.setting);
  for (const [name, time] of [
    ['设置片头', 0],
    ['设置片尾', 600],
    ['设置片头', 600],
    ['设置片尾', 0],
  ]) {
    video().currentTime = time;
    await click(screen.getByText(name));
    expect(player().setting.find(name).tooltip).toBe(name + '时间');
    expect(player().template.$noticeInner.innerText).toBe('请先播放到有效位置');
  }
  expect(localStorage.getItem('moontv_skip_configs')).toBeNull();
});

it('applies and disables skipping and advances once at the configured outro', async () => {
  await click(player().controls.setting);
  video().currentTime = 59.8;
  await click(screen.getByText('设置片头'));
  const intro = player().setting.find('设置片头').tooltip;
  video().currentTime = 570;
  await click(screen.getByText('设置片尾'));
  await click(screen.getByText('跳过片头片尾'));
  await act(async () => {
    video().currentTime = 1;
    fireEvent.timeUpdate(video());
  });
  expect(video().currentTime).toBeCloseTo(59.8);
  await click(screen.getByText('跳过片头片尾'));
  await act(async () => {
    jest.advanceTimersByTime(2000);
    video().currentTime = 1;
    fireEvent.timeUpdate(video());
  });
  expect(video().currentTime).toBe(1);
  await click(screen.getByText('跳过片头片尾'));
  let skipped;
  await act(async () => {
    video().currentTime = 571;
    fireEvent.timeUpdate(video());
    // Artplayer's subsequent URL switch can replace the notice with the pause state.
    skipped = player().template.$noticeInner.innerText;
  });
  expect([intro, skipped]).toEqual(['01:00', '已跳过片尾 (00:30)']);
  await ready();
  expect(video().hls.loadSource).toHaveBeenCalledWith(source('A').episodes[1]);
});

it('switches the HLS loader in both directions without losing playback progress', async () => {
  expect(video().hls.config.loader).not.toBe(Hls.DefaultConfig.loader);
  video().currentTime = 123;
  for (const enabled of [false, true]) {
    const old = video().hls;
    await click(player().controls.setting);
    await click(screen.getByText('去广告'));
    expect(old.destroy).toHaveBeenCalled();
    await ready();
    expect(localStorage.getItem('enable_blockad')).toBe(String(enabled));
    expect(video().hls.config.loader === Hls.DefaultConfig.loader).toBe(
      !enabled
    );
    expect(video().currentTime).toBe(123);
  }
});

it('selects an episode, advances to the last one, switches sources and returns to search', async () => {
  await click(screen.getByRole('button', { name: '2' }));
  await ready();
  expect(video().hls.loadSource).toHaveBeenCalledWith(source('A').episodes[1]);
  await click(screen.getByLabelText('播放下一集'));
  await ready();
  expect(video().hls.loadSource).toHaveBeenCalledWith(source('A').episodes[2]);
  await click(screen.getByText('换源'));
  await click(screen.getByText('B source'));
  await ready();
  expect(video().hls.loadSource).toHaveBeenCalledWith(source('B').episodes[2]);
  expect(window.location.search).toContain('source=B');
  await click(screen.getByText('影片匹配有误？点击去搜索'));
  expect(mockPush).toHaveBeenCalledWith('/search?q=Demo');
  await click(screen.getByText('选集'));
  expect(screen.getByRole('button', { name: '1' })).toBeInTheDocument();
});

it('notifies on next at the last episode without resetting the current stream', async () => {
  await click(screen.getByRole('button', { name: '3' }));
  await ready();
  const last = video().hls;
  expect(last.loadSource).toHaveBeenCalledWith(source('A').episodes[2]);
  video().currentTime = 135;
  await click(screen.getByLabelText('播放下一集'));
  expect(player().template.$noticeInner.innerText).toBe('已经是最后一集');
  expect(player().template.$player).toHaveClass('art-notice-show');
  expect(video().hls).toBe(last);
  expect(last.destroy).not.toHaveBeenCalled();
  expect(video().currentTime).toBe(135);
});

it('opens the available cast picker and handles unavailable devices', async () => {
  const cast = screen.getByLabelText('TV 投屏');
  await click(cast);
  expect(player().template.$noticeInner.innerText).toContain('不支持');
  video().remote = {
    prompt: jest.fn().mockResolvedValue(),
    state: 'connected',
  };
  await click(cast);
  expect(video().remote.prompt).toHaveBeenCalledTimes(1);
  expect(player().template.$noticeInner.innerText).toContain('已连接');
  video().remote.prompt.mockRejectedValueOnce(
    new DOMException('', 'NotFoundError')
  );
  await click(cast);
  expect(player().template.$noticeInner.innerText).toContain('未发现');
  video().webkitShowPlaybackTargetPicker = jest.fn();
  await click(cast);
  expect(video().webkitShowPlaybackTargetPicker).toHaveBeenCalledTimes(1);
  expect(video().remote.prompt).toHaveBeenCalledTimes(2);
  expect(video().querySelector('source').src).toBe(source('A').episodes[0]);
});

it('collapses and reopens the desktop episode panel and toggles the favorite', async () => {
  await click(screen.getByTitle('隐藏选集面板'));
  expect(screen.getByText('选集').closest('.lg\\:hidden')).not.toBeNull();
  await click(screen.getByTitle('显示选集面板'));
  expect(screen.getByText('选集').closest('.lg\\:hidden')).toBeNull();
  const favorite = screen.getByRole('button', { name: '收藏', pressed: false });
  const saved = () => JSON.parse(localStorage.getItem('moontv_favorites'));
  await click(favorite);
  expect(saved()['A+1']).toMatchObject({ title: 'Demo', total_episodes: 3 });
  await click(screen.getByRole('button', { name: '取消收藏', pressed: true }));
  expect(saved()).toEqual({});
  expect(favorite).toHaveAttribute('aria-pressed', 'false');
});

const timerOptions = [
  '不限时',
  '播完本集',
  '15 分钟',
  '30 分钟',
  '60 分钟',
  '90 分钟',
];
const minute = 60_000;
const advance = (ms) =>
  act(async () => {
    jest.advanceTimersByTime(ms);
  });
const activeMenu = () =>
  player().template.$setting.querySelector('.art-setting-panel.art-current');
const settingItem = (label) => {
  const item = Array.from(
    activeMenu().querySelectorAll('.art-setting-item-left-text')
  ).find((el) => el.textContent === label);
  expect(item).toBeInTheDocument();
  return item.closest('.art-setting-item');
};
const openSettings = async () => {
  if (!player().setting.show) await click(player().controls.setting);
};
const selectTimer = async (label) => {
  await openSettings();
  await click(settingItem('定时关闭'));
  await click(settingItem(label));
};
const checkTimer = async (label) => {
  await openSettings();
  expect(settingItem('定时关闭')).toHaveTextContent(label);
  await click(settingItem('定时关闭'));
  expect(settingItem(label)).toHaveClass('art-current');
  await click(activeMenu().querySelector('.art-setting-item-back'));
};

// jsdom has no decoder. Couple the media operations to the native paused state
// while Artplayer and its control/selection event handling run unchanged.
function playingVideo() {
  const media = video();
  let paused = false;
  media.currentTime = 10;
  jest
    .spyOn(media, 'readyState', 'get')
    .mockReturnValue(HTMLMediaElement.HAVE_ENOUGH_DATA);
  jest.spyOn(media, 'paused', 'get').mockImplementation(() => paused);
  media.pause.mockClear().mockImplementation(() => {
    if (paused) return;
    paused = true;
    fireEvent.pause(media);
  });
  media.play.mockClear().mockImplementation(async () => {
    if (!paused) return;
    paused = false;
    fireEvent.play(media);
    fireEvent.playing(media);
  });
  fireEvent.play(media);
  fireEvent.playing(media);
  return media;
}

it('opens each timer option via the active Artplayer panel and returns to settings', async () => {
  player().template.$player.style.height = '220px';
  await checkTimer('不限时');
  await click(settingItem('定时关闭'));
  expect(
    Array.from(
      activeMenu().querySelectorAll('.art-setting-item-left-text'),
      (item) => item.textContent
    )
  ).toEqual(timerOptions);
  await click(activeMenu().querySelector('.art-setting-item-back'));
  for (const option of timerOptions.slice(1)) {
    await selectTimer(option);
    await checkTimer(option);
  }
  await selectTimer('不限时');
  await checkTimer('不限时');
});

it('pauses at the original deadline even after switching episodes, then clears the timer', async () => {
  await selectTimer('15 分钟');
  const deadline = Date.now() + 15 * minute;
  await advance(5 * minute);
  expect(settingItem('定时关闭')).toHaveTextContent('剩余 10 分钟');
  await click(screen.getByLabelText('播放下一集'));
  await ready();
  const media = playingVideo();
  expect(media.hls.loadSource).toHaveBeenCalledWith(source('A').episodes[1]);
  await advance(deadline - Date.now() - 1);
  expect(media.pause).not.toHaveBeenCalled();
  await advance(1);
  expect(media.pause).toHaveBeenCalledTimes(1);
  expect(media.paused).toBe(true);
  await checkTimer('不限时');
});

it('cancels an armed timer and restores normal autoplay', async () => {
  const media = playingVideo();
  await selectTimer('30 分钟');
  await advance(minute);
  await selectTimer('不限时');
  await advance(30 * minute);
  expect(media.pause).not.toHaveBeenCalled();
  fireEvent.ended(media);
  await advance(1100);
  await ready();
  expect(video().hls.loadSource).toHaveBeenCalledWith(source('A').episodes[1]);
});

it('cancels an already queued next episode if the timer expires before autoplay', async () => {
  const media = playingVideo();
  await selectTimer('15 分钟');
  await advance(15 * minute - 500);
  fireEvent.ended(media);
  await advance(2000);
  await advance(50);
  expect(media.paused).toBe(true);
  expect(media.querySelector('source').src).toBe(source('A').episodes[0]);
  await checkTimer('不限时');
});

it('stops after this episode once and does not autoplay on the ended event', async () => {
  const media = playingVideo();
  await selectTimer('播完本集');
  media.currentTime = 600;
  fireEvent.ended(media);
  expect(media.paused).toBe(true);
  expect(media.autoplay).toBe(false);
  await advance(1500);
  await advance(50);
  expect(media.querySelector('source').src).toBe(source('A').episodes[0]);
  await checkTimer('不限时');

  // A manual replay must not remain stuck in the one-shot sleep state.
  media.currentTime = 0;
  await act(async () => {
    await player().play();
  });
  expect(media.paused).toBe(false);
  media.currentTime = 600;
  fireEvent.ended(media);
  await advance(1100);
  await ready();
  expect(video().hls.loadSource).toHaveBeenCalledWith(source('A').episodes[1]);
});

it('honors stop-after-episode at a configured outro and ignores further time updates', async () => {
  const media = playingVideo();
  await openSettings();
  media.currentTime = 570;
  await click(settingItem('设置片尾'));
  await click(settingItem('跳过片头片尾'));
  await selectTimer('播完本集');
  media.currentTime = 571;
  fireEvent.timeUpdate(media);
  expect(media.paused).toBe(true);
  await advance(1600);
  fireEvent.timeUpdate(media);
  await advance(1600);
  expect(media.querySelector('source').src).toBe(source('A').episodes[0]);
  await checkTimer('不限时');
});

async function visibility(state) {
  jest.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
  jest.spyOn(document, 'hidden', 'get').mockReturnValue(state === 'hidden');
  await act(async () => {
    fireEvent(document, new Event('visibilitychange'));
  });
}

it('pauses a hidden tab by default except during picture-in-picture or casting', async () => {
  const media = playingVideo();
  document.pictureInPictureElement = media;
  try {
    await visibility('hidden');
    expect(media.pause).not.toHaveBeenCalled();
    await visibility('visible');
  } finally {
    delete document.pictureInPictureElement;
  }
  media.remote = { state: 'connected' };
  await visibility('hidden');
  expect(media.pause).not.toHaveBeenCalled();
  await visibility('visible');
  media.remote.state = 'disconnected';
  await visibility('hidden');
  expect(media.paused).toBe(true);
  await visibility('visible');
  expect(media.play).not.toHaveBeenCalled();
});

it('enforces a background deadline when a suspended tab resumes with delayed timers', async () => {
  const media = playingVideo();
  await openSettings();
  await click(settingItem('后台播放'));
  await selectTimer('15 分钟');
  await visibility('hidden');
  expect(media.paused).toBe(false);
  // Move the wall clock without running the scheduled callbacks.
  jest.setSystemTime(Date.now() + 16 * minute);
  await visibility('visible');
  expect(media.paused).toBe(true);
  await checkTimer('不限时');
  await advance(15 * minute);
  expect(media.pause).toHaveBeenCalledTimes(1);
});
