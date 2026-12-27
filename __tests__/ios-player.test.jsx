/* eslint-env jest */
import { act, fireEvent, render, within } from '@testing-library/react';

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
jest.mock('@/components/EpisodeSelector', () => () => null);

const originalFetch = global.fetch;
const originalColor = '#123456';
const stream = 'https://example.test/episode.m3u8';
const get = (selector) => player.querySelector(selector);
let PlayPage, page, theme, player, video, mediaActions;

beforeAll(() => {
  // The real Artplayer reads the user agent during module initialization.
  jest
    .spyOn(navigator, 'userAgent', 'get')
    .mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'
    );
  jest
    .spyOn(HTMLMediaElement.prototype, 'canPlayType')
    .mockImplementation((type) =>
      type === 'application/vnd.apple.mpegurl' ? 'probably' : ''
    );
  jest
    .spyOn(HTMLMediaElement.prototype, 'load')
    .mockImplementation(() => undefined);
  jest.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
  PlayPage = jest.requireActual('@/app/play/page').default;
});

afterAll(() => {
  jest.restoreAllMocks();
  global.fetch = originalFetch;
});

beforeEach(async () => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  localStorage.clear();
  localStorage.setItem('enableOptimization', 'false');
  theme = document.createElement('meta');
  theme.name = 'theme-color';
  theme.content = originalColor;
  document.head.appendChild(theme);
  window.history.replaceState({}, '', '/play?title=Demo&source=A&id=1');
  const source = {
    source: 'A',
    source_name: 'Test source',
    id: '1',
    title: 'Demo',
    year: '2026',
    poster: '',
    episodes: [stream],
    episodes_titles: [],
  };
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ results: [source] }),
  });
  navigator.audioSession = { type: 'ambient' };
  mediaActions = new Map();
  navigator.mediaSession = {
    setActionHandler(action, handler) {
      if (handler === null) mediaActions.delete(action);
      else mediaActions.set(action, handler);
    },
  };
  await mountPlayer();
});

async function mountPlayer() {
  await act(async () => {
    page = render(<PlayPage />);
  });
  player = page.container.querySelector('.art-video-player.art-mobile');
  video = get('video');
  Object.defineProperty(video, 'duration', { value: 600 });
  await act(async () => {
    jest.advanceTimersByTime(10);
  });
  expect(video.src).toBe(stream);
  fireEvent.loadedMetadata(video);
  fireEvent.canPlay(video);
  act(() => jest.advanceTimersByTime(10));
}

afterEach(() => {
  delete navigator.audioSession;
  delete navigator.mediaSession;
  delete document.visibilityState;
  delete document.hidden;
  theme.remove();
  jest.useRealTimers();
});

function expectTheme(color) {
  const tags = document.head.querySelectorAll('meta[name="theme-color"]');
  expect(tags).toHaveLength(1);
  expect(tags[0]).toBe(theme);
  expect(theme.content).toBe(color);
}

it.each([
  ['manual landscape', '.art-control-ios-manual-landscape'],
  ['web fullscreen', '.art-control-fullscreenWeb'],
])('restores the existing theme on %s exit and unmount', (_, selector) => {
  expectTheme(originalColor);
  const toggle = get(selector);
  fireEvent.click(toggle);
  expectTheme('#000000');
  fireEvent.click(toggle);
  expectTheme(originalColor);
  fireEvent.click(toggle);
  expectTheme('#000000');
  page.unmount();
  expectTheme(originalColor);
  expect(document.body).not.toHaveClass('ios-manual-landscape-page');
  expect(player.isConnected).toBe(false);
});

it('blocks double tap seeking while locked and resumes it after unlocking', () => {
  const lock = get('.art-layer-lock');
  video.currentTime = 90;
  fireEvent.click(lock);
  expect(player).toHaveClass('art-lock');
  // Artplayer recognizes a double tap from two video click events.
  fireEvent.click(video);
  fireEvent.click(video);
  expect(video.currentTime).toBe(90);
  fireEvent.click(lock);
  expect(player).not.toHaveClass('art-lock');
  fireEvent.click(video);
  fireEvent.click(video);
  expect(video.currentTime).toBe(100);
  act(() => jest.advanceTimersByTime(400));
  expect(video.play).not.toHaveBeenCalled();
});

function progressBar() {
  const track = get('.art-progress');
  Object.defineProperty(track, 'clientWidth', { value: 400 });
  track.getBoundingClientRect = () => ({
    left: 20,
    top: 40,
    width: 400,
    height: 800,
  });
  video.currentTime = 90;
  return get('.art-control-progress-inner');
}

function touch(clientX, clientY = 50, identifier = 1) {
  return { clientX, clientY, pageX: clientX, pageY: clientY, identifier };
}

it('ignores progress taps, small slips and swipes across the bar', () => {
  const bar = progressBar();
  for (const moves of [[], [touch(307)], [touch(302, 80), touch(380, 90)]]) {
    fireEvent.touchStart(bar, { touches: [touch(300)] });
    expect(video.currentTime).toBe(90);
    for (const point of moves) fireEvent.touchMove(bar, { touches: [point] });
    fireEvent.touchEnd(bar);
    expect(video.currentTime).toBe(90);
  }
});

it('previews a drag and seeks only once on release, even across time updates', async () => {
  const bar = progressBar();
  const seek = jest.spyOn(video, 'currentTime', 'set');
  fireEvent.touchStart(bar, { touches: [touch(120)] });
  fireEvent.touchMove(bar, { touches: [touch(220)] });
  fireEvent.touchMove(bar, { touches: [touch(320)] });
  await act(async () => fireEvent.timeUpdate(video));
  expect(get('.art-progress-played').style.width).toBe('75%');
  expect(seek).not.toHaveBeenCalled();
  fireEvent.touchEnd(bar);
  expect(seek).toHaveBeenCalledTimes(1);
  expect(video.currentTime).toBe(450);
});

it('uses the rotated progress bounds, including the top inset, in manual landscape', () => {
  fireEvent.click(get('.art-control-ios-manual-landscape'));
  const bar = progressBar();
  fireEvent.touchStart(bar, { touches: [touch(30, 600)] });
  fireEvent.touchMove(bar, { touches: [touch(60, 602)] });
  fireEvent.touchEnd(bar);
  expect(video.currentTime).toBe(90);
  fireEvent.touchStart(bar, { touches: [touch(30, 600)] });
  fireEvent.touchMove(bar, { touches: [touch(30, 240)] });
  fireEvent.touchEnd(bar);
  expect(video.currentTime).toBe(150);
});

it('discards cancelled, multi-touch, hidden and locked progress gestures', () => {
  const bar = progressBar();
  function drag() {
    fireEvent.touchStart(bar, { touches: [touch(60)] });
    fireEvent.touchMove(bar, { touches: [touch(200)] });
  }
  drag();
  fireEvent.touchCancel(bar);
  expect(get('.art-progress-played').style.width).toBe('15%');
  drag();
  fireEvent.touchStart(video, { touches: [touch(200), touch(250, 80, 2)] });
  fireEvent.touchEnd(video, { touches: [touch(200)] });
  fireEvent.touchEnd(bar);
  expect(video.currentTime).toBe(90);
  fireEvent.click(video);
  expect(player).not.toHaveClass('art-control-show');
  drag();
  fireEvent.touchEnd(bar);
  expect(video.currentTime).toBe(90);
  fireEvent.click(get('.art-layer-lock'));
  drag();
  fireEvent.touchEnd(bar);
  expect(video.currentTime).toBe(90);
});

it('explains unavailable ad filtering for native HLS without resetting playback', async () => {
  video.currentTime = 80;
  const preference = localStorage.getItem('enable_blockad');
  fireEvent.click(get('.art-control-setting'));
  await act(async () => {
    fireEvent.click(within(player).getByText('去广告'));
  });
  expect(page.container.querySelector('video')).toBe(video);
  expect(video.currentTime).toBe(80);
  expect(localStorage.getItem('enable_blockad')).toBe(preference);
  expect(player).toHaveClass('art-notice-show');
  expect(get('.art-notice-inner').innerText).toMatch(/不支持|不可用|无法/);
});

it('keeps the top black through fullscreen transitions and restores the latest theme', () => {
  const { setThemeColor } = jest.requireActual('@/lib/player-screen');
  const rotate = get('.art-control-ios-manual-landscape');
  fireEvent.click(rotate);
  expect(rotate).toHaveAttribute('aria-pressed', 'true');
  expect(document.documentElement).toHaveClass('player-fullscreen');
  setThemeColor('dark');
  expectTheme('#000000');
  fireEvent(video, new Event('webkitbeginfullscreen'));
  expect(rotate).toHaveAttribute('aria-pressed', 'false');
  expect(document.body).not.toHaveClass('ios-manual-landscape-page');
  expectTheme('#000000');
  fireEvent(video, new Event('webkitendfullscreen'));
  expectTheme('#0c111c');
  fireEvent.click(get('.art-control-fullscreenWeb'));
  fireEvent.click(rotate);
  expect(player).not.toHaveClass('art-fullscreen-web');
  expect(rotate).toHaveAttribute('aria-pressed', 'true');
  expectTheme('#000000');
  fireEvent.keyDown(document, { key: 'Escape' });
  expect(document.documentElement).not.toHaveClass('player-fullscreen');
  expectTheme('#0c111c');
});

function backgroundSetting() {
  if (!player.classList.contains('art-setting-show')) {
    fireEvent.click(get('.art-control-setting'));
  }
  return within(player).getByText('后台播放').closest('.art-setting-item');
}

async function toggleBackground() {
  await act(async () => {
    fireEvent.click(backgroundSetting());
  });
}

function expectBackground(enabled) {
  const row = backgroundSetting();
  const hiddenIcon = enabled ? '.art-icon-switchOff' : '.art-icon-switchOn';
  expect(row.querySelector(hiddenIcon)).toHaveStyle({ display: 'none' });
  expect(navigator.audioSession.type).toBe(enabled ? 'playback' : 'ambient');
  for (const action of ['play', 'pause']) {
    expect(mediaActions.has(action)).toBe(enabled);
  }
}

async function setVisibility(state) {
  Object.defineProperties(document, {
    visibilityState: { configurable: true, value: state },
    hidden: { configurable: true, value: state === 'hidden' },
  });
  await act(async () => {
    fireEvent(document, new Event('visibilitychange'));
    jest.advanceTimersByTime(1500);
  });
}

it('remembers background playback and releases system controls on disable or unmount', async () => {
  expectBackground(false);
  await toggleBackground();
  expectBackground(true);
  page.unmount();
  expect(navigator.audioSession.type).toBe('ambient');
  expect(mediaActions.has('play')).toBe(false);
  expect(mediaActions.has('pause')).toBe(false);

  // A fresh player must read the preference without another user gesture.
  await mountPlayer();
  expectBackground(true);
  await toggleBackground();
  expectBackground(false);
  page.unmount();
  await mountPlayer();
  expectBackground(false);
});

it('lets system controls play and pause while hiding the page keeps playback running', async () => {
  let paused = true;
  Object.defineProperties(video, {
    paused: { get: () => paused },
    readyState: { value: HTMLMediaElement.HAVE_ENOUGH_DATA },
  });
  video.currentTime = 10;
  video.play = jest.fn(async () => {
    paused = false;
    fireEvent.play(video);
    fireEvent.playing(video);
  });
  video.pause = jest.fn(() => {
    paused = true;
    fireEvent.pause(video);
  });
  await toggleBackground();
  await act(async () => {
    await mediaActions.get('play')({ action: 'play' });
  });
  expect(video.play).toHaveBeenCalledTimes(1);
  await setVisibility('hidden');
  expect(video.pause).not.toHaveBeenCalled();
  await act(async () => {
    await mediaActions.get('pause')({ action: 'pause' });
  });
  expect(video.pause).toHaveBeenCalledTimes(1);
  await setVisibility('visible');
  expect(video.play).toHaveBeenCalledTimes(1);
  expect(video.paused).toBe(true);
});

it('does not start paused media when enabling background playback or switching apps', async () => {
  expect(video.paused).toBe(true);
  // Observe all media elements, including any separate audio element.
  HTMLMediaElement.prototype.play.mockClear();
  await toggleBackground();
  await setVisibility('hidden');
  await setVisibility('visible');
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
});

it('reserves a non-rotated black edge in the iPhone Home Screen app', () => {
  const { setThemeColor } = jest.requireActual('@/lib/player-screen');
  Object.defineProperty(navigator, 'standalone', {
    configurable: true,
    value: true,
  });
  const rotate = get('.art-control-ios-manual-landscape');
  try {
    setThemeColor('light');
    expectTheme('#000000');
    fireEvent.click(rotate);
    const edge = document.body.querySelector(':scope > .player-top-edge');
    expect(edge).toHaveAttribute('aria-hidden', 'true');
    const container = page.container.querySelector(
      '.ios-manual-landscape-player'
    );
    for (const inset of [16, 59]) {
      Object.defineProperty(edge, 'offsetHeight', {
        configurable: true,
        value: inset,
      });
      fireEvent(window, new Event('resize'));
      expect(
        parseFloat(container.style.top) - parseFloat(container.style.width) / 2
      ).toBe(inset);
      expect(
        parseFloat(container.style.top) + parseFloat(container.style.width) / 2
      ).toBe(window.innerHeight);
    }
    fireEvent.click(rotate);
    expectTheme('#000000');
    expect(edge.isConnected).toBe(false);
    fireEvent.click(rotate);
    page.unmount();
    expect(document.querySelector('.player-top-edge')).toBeNull();
  } finally {
    delete navigator.standalone;
  }
});

it('allows one WebKit resume on hiding, but respects a subsequent system pause', async () => {
  let paused = false;
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.play = jest.fn(async () => {
    paused = false;
    fireEvent.play(video);
  });
  video.pause = jest.fn(() => {
    paused = true;
    fireEvent.pause(video);
  });
  await toggleBackground();
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    value: true,
  });
  await act(async () => {
    fireEvent(document, new Event('visibilitychange'));
    paused = true;
    fireEvent.pause(video);
  });
  expect(video.play).toHaveBeenCalledTimes(1);
  await act(async () => mediaActions.get('pause')());
  expect(video.paused).toBe(true);
  expect(video.play).toHaveBeenCalledTimes(1);
});

it('never wakes playback if the sleep deadline falls during the app switch', async () => {
  let paused = false;
  Object.defineProperty(video, 'paused', { get: () => paused });
  video.play = jest.fn();
  video.pause = jest.fn(() => {
    paused = true;
    fireEvent.pause(video);
  });
  await toggleBackground();
  await act(async () => fireEvent.click(within(player).getByText('定时关闭')));
  await act(async () => fireEvent.click(within(player).getByText('15 分钟')));
  act(() => jest.advanceTimersByTime(15 * 60000 - 100));
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    value: true,
  });
  fireEvent(document, new Event('visibilitychange'));
  act(() => jest.advanceTimersByTime(100));
  expect(video.paused).toBe(true);
  expect(video.play).not.toHaveBeenCalled();
});
