/* eslint-env jest */
import { act, fireEvent, render } from '@testing-library/react';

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

// Artplayer detects the native fullscreen API once, at import time.
// Keep the actual player, controls and DOM handlers; supply jsdom's missing APIs.
let PlayPage;
const originalFetch = global.fetch;
beforeAll(() => {
  document.exitFullscreen = jest.fn(async () => {
    document.fullscreenElement = null;
    fireEvent(document, new Event('fullscreenchange'));
  });
  URL.revokeObjectURL = jest.fn();
  PlayPage = jest.requireActual('@/app/play/page').default;
});

afterAll(() => {
  delete document.exitFullscreen;
  delete document.fullscreenElement;
  delete document.fullscreenEnabled;
  delete document.pictureInPictureEnabled;
  delete document.pictureInPictureElement;
  delete document.exitPictureInPicture;
  delete URL.revokeObjectURL;
  global.fetch = originalFetch;
});

let player, video, page;
const get = (selector) => player.querySelector(selector);
const click = async (selector) => {
  await act(async () => {
    fireEvent.click(get(selector));
  });
};

beforeEach(async () => {
  jest.useFakeTimers();
  localStorage.clear();
  localStorage.setItem('enableOptimization', 'false');
  window.history.replaceState({}, '', '/play?title=Demo&source=A&id=1');
  const item = {
    source: 'A',
    source_name: 'Test source',
    id: '1',
    title: 'Demo',
    year: '2026',
    poster: '',
    episodes: ['https://example.test/video.mp4'],
    episodes_titles: [],
  };
  global.fetch = jest.fn().mockResolvedValue({
    ok: true,
    json: async () => ({ results: [item] }),
  });
  document.pictureInPictureEnabled = true;
  document.pictureInPictureElement = null;
  document.fullscreenEnabled = false;
  document.fullscreenElement = null;
  await act(async () => {
    page = render(<PlayPage />);
  });
  player = page.container.querySelector('.art-video-player');
  video = get('video');
  Object.defineProperty(video, 'duration', { value: 600 });
});

function ready() {
  fireEvent.loadedMetadata(video);
  fireEvent.canPlay(video);
  act(() => jest.advanceTimersByTime(1));
}

afterEach(() => {
  jest.useRealTimers();
});

it('enters and exits native fullscreen through the fullscreen control', async () => {
  document.fullscreenEnabled = true;
  player.requestFullscreen = jest.fn(async () => {
    document.fullscreenElement = player;
    fireEvent(document, new Event('fullscreenchange'));
  });
  ready();
  await click('.art-control-fullscreen');
  expect(player.requestFullscreen).toHaveBeenCalledTimes(1);
  expect(player).toHaveClass('art-fullscreen');
  await click('.art-control-fullscreen');
  expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
  expect(player).not.toHaveClass('art-fullscreen');
});

it('enters native video fullscreen with the WebKit fallback', async () => {
  video.webkitSupportsFullscreen = true;
  video.webkitEnterFullscreen = jest.fn();
  ready();
  await click('.art-control-fullscreen');
  expect(video.webkitEnterFullscreen).toHaveBeenCalledTimes(1);
  expect(player).not.toHaveClass('art-fullscreen-web');
});

it('moves to web fullscreen and restores the original container', async () => {
  ready();
  const container = player.parentElement;
  await click('.art-control-fullscreenWeb');
  expect(player).toHaveClass('art-fullscreen-web');
  expect(player.parentElement).toBe(document.body);
  await click('.art-control-fullscreenWeb');
  expect(player).not.toHaveClass('art-fullscreen-web');
  expect(player.parentElement).toBe(container);
});

it('enters and leaves picture-in-picture from the same control', async () => {
  video.requestPictureInPicture = jest.fn(async () => {
    document.pictureInPictureElement = video;
    fireEvent(video, new Event('enterpictureinpicture'));
  });
  document.exitPictureInPicture = jest.fn(async () => {
    document.pictureInPictureElement = null;
    fireEvent(video, new Event('leavepictureinpicture'));
  });
  ready();
  await click('.art-control-pip');
  expect(video.requestPictureInPicture).toHaveBeenCalledTimes(1);
  await click('.art-control-pip');
  expect(document.exitPictureInPicture).toHaveBeenCalledTimes(1);
});

it('switches play and pause icons in response to video events', async () => {
  video.play = jest.fn(async () => fireEvent.playing(video));
  video.pause = jest.fn(() => fireEvent.pause(video));
  ready();
  await click('.art-control-playAndPause .art-icon-play');
  expect(video.play).toHaveBeenCalledTimes(1);
  expect(get('.art-icon-pause')).toHaveStyle({ display: 'flex' });
  await click('.art-control-playAndPause .art-icon-pause');
  expect(video.pause).toHaveBeenCalledTimes(1);
  expect(get('.art-icon-play')).toHaveStyle({ display: 'flex' });
});

it('mutes, unmutes and changes volume on the slider', async () => {
  ready();
  await click('.art-control-volume .art-icon-volume');
  expect(video.muted).toBe(true);
  await click('.art-control-volume .art-icon-volumeClose');
  expect(video.muted).toBe(false);
  const slider = get('.art-volume-slider');
  slider.getBoundingClientRect = () => ({ top: 20, height: 100 });
  fireEvent.mouseDown(slider, { button: 0, clientY: 95 });
  fireEvent.mouseUp(document);
  expect(video.volume).toBeCloseTo(0.25);
});

it('opens settings, changes playback speed and closes the panel', async () => {
  ready();
  await click('.art-control-setting');
  expect(player).toHaveClass('art-setting-show');
  await click('.art-setting-panel.art-current [data-name="playback-rate"]');
  await click('.art-setting-panel.art-current [data-name="playback-rate-1.5"]');
  expect(video.playbackRate).toBe(1.5);
  await click('.art-control-setting');
  expect(player).not.toHaveClass('art-setting-show');
});

it('seeks on click and while dragging the progress bar', () => {
  ready();
  const progress = get('.art-progress');
  Object.defineProperty(progress, 'clientWidth', { value: 400 });
  progress.getBoundingClientRect = () => ({ left: 20, width: 400 });
  const control = get('.art-control-progress');
  fireEvent.click(control, { clientX: 120 });
  expect(video.currentTime).toBe(150);
  fireEvent.mouseDown(control, { button: 0, clientX: 120 });
  fireEvent.mouseMove(document, { clientX: 320 });
  fireEvent.mouseUp(document);
  expect(video.currentTime).toBe(450);
});

it('changes speed, toggles video info and dismisses the desktop context menu', async () => {
  ready();
  fireEvent.contextMenu(video);
  expect(player).toHaveClass('art-contextmenu-show');
  await click('.art-contextmenu-playbackRate [data-value="1.25"]');
  expect(video.playbackRate).toBe(1.25);
  expect(player).not.toHaveClass('art-contextmenu-show');
  fireEvent.contextMenu(video);
  await click('.art-contextmenu-info');
  expect(player).toHaveClass('art-info-show');
  await click('.art-info-close');
  expect(player).not.toHaveClass('art-info-show');
  fireEvent.contextMenu(video);
  await click('.art-contextmenu-close');
  expect(player).not.toHaveClass('art-contextmenu-show');
});

it('removes the fullscreen player from the body when leaving the page', async () => {
  ready();
  await click('.art-control-fullscreenWeb');
  expect(player.parentElement).toBe(document.body);
  page.unmount();
  expect(player.isConnected).toBe(false);
});

it('uses Escape to exit web fullscreen and return to the page', async () => {
  ready();
  const container = player.parentElement;
  await click('.art-control-fullscreenWeb');
  expect(player).toHaveClass('art-fullscreen-web');
  fireEvent.keyDown(document, { key: 'Escape', code: 'Escape' });
  expect(player).not.toHaveClass('art-fullscreen-web');
  expect(player.parentElement).toBe(container);
});

it.each([0.75, 1.25])(
  'shows the exact %sx speed in settings and the context menu',
  async (rate) => {
    ready();
    fireEvent.contextMenu(video);
    const contextOption = get(
      `.art-contextmenu-playbackRate [data-value="${rate}"]`
    );
    expect(contextOption).toHaveTextContent(String(rate));
    await click('.art-contextmenu-close');
    await click('.art-control-setting');
    await click('.art-setting-panel.art-current [data-name="playback-rate"]');
    const option = `.art-setting-panel.art-current [data-name="playback-rate-${rate}"]`;
    expect(get(option)).toHaveTextContent(String(rate));
    await click(option);
    expect(video.playbackRate).toBe(rate);
    expect(
      get('[data-name="playback-rate"] .art-setting-item-right-tooltip')
    ).toHaveTextContent(String(rate));
  }
);

it('leaves Space on focused buttons and browser shortcuts alone', () => {
  ready();
  const button = page.container.querySelector('h1 button');
  expect(fireEvent.keyDown(button, { key: ' ' })).toBe(true);
  expect(fireEvent.keyDown(document, { key: 'f', ctrlKey: true })).toBe(true);
  expect(fireEvent.keyDown(document, { key: 'f', metaKey: true })).toBe(true);
  expect(fireEvent.keyDown(document, { key: 'ArrowRight' })).toBe(false);
  expect(video.currentTime).toBe(10);
});
