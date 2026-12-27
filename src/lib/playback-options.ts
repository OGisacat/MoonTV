import type Artplayer from 'artplayer';

import { bindBackgroundPlayback } from './background-playback';

const preferenceKey = 'moontv_background_playback';
const minute = 60_000;
type SleepMode = number | 'episode';

function readPreference() {
  try {
    return localStorage.getItem(preferenceKey) === 'true';
  } catch {
    return false;
  }
}

function isExternal(video: HTMLVideoElement) {
  const device = video as HTMLVideoElement & {
    webkitPresentationMode?: string;
    webkitCurrentPlaybackTargetIsWireless?: boolean;
    remote?: { state: string };
  };
  return (
    document.pictureInPictureElement === video ||
    device.webkitPresentationMode === 'picture-in-picture' ||
    device.webkitCurrentPlaybackTargetIsWireless ||
    device.remote?.state === 'connected'
  );
}

// One per playback page. Replacing the player must not restart a wall-clock
// timer, while closing the page must not arm a timer on the next visit.
export function createPlaybackOptions({
  live = false,
  onStop,
}: { live?: boolean; onStop?: () => void } = {}) {
  let background = readPreference();
  let mode: SleepMode = 0;
  let deadline = 0;
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let player: Artplayer | undefined;
  let unbindSession: (() => void) | undefined;
  let getTitle = () => '';

  const choices: { value: SleepMode; html: string }[] = [
    { value: 0, html: '不限时' },
    ...[15, 30, 60, 90].map((value) => ({ value, html: value + ' 分钟' })),
  ];
  if (!live) choices.splice(1, 0, { value: 'episode', html: '播完本集' });

  function label() {
    if (mode === 'episode') return '播完本集';
    if (!deadline) return '不限时';
    const left = Math.max(1, Math.ceil((deadline - Date.now()) / minute));
    return left === mode ? left + ' 分钟' : '剩余 ' + left + ' 分钟';
  }

  // Check the absolute deadline on media/lifecycle events as well as the
  // timeout. A backgrounded Web App may suspend JavaScript for several minutes.
  function stopIfDue(endOfEpisode = false) {
    if (
      !(deadline && Date.now() >= deadline) &&
      !(endOfEpisode && mode === 'episode')
    ) {
      return stopped;
    }
    clearTimeout(timer);
    mode = 0;
    deadline = 0;
    stopped = true;
    onStop?.();
    if (player) {
      const row = player.setting?.find('sleep-timer');
      if (row) {
        row.tooltip = label();
        for (const choice of row.selector ?? []) {
          choice.default = choice.value === 0;
          choice.$item?.classList.toggle('art-current', choice.default);
        }
      }
      player.video.autoplay = false;
      player.pause();
      player.notice.show = '定时关闭，已暂停播放';
    }
    return true;
  }

  function tick() {
    clearTimeout(timer);
    if (!player || !deadline || stopIfDue()) return;
    const row = player.setting?.find('sleep-timer');
    if (row) row.tooltip = label();
    const left = Math.max(0, deadline - Date.now());
    timer = setTimeout(tick, left === 0 ? 0 : left % minute || minute);
  }

  function backgroundBlocked() {
    return (
      !background && document.hidden && player && !isExternal(player.video)
    );
  }

  function checkVisibility() {
    tick();
    if (!stopped && backgroundBlocked()) {
      onStop?.();
      if (player && !player.video.paused) player.pause();
    }
  }

  function handlePlay() {
    if (!player || player.video.paused) return;
    if (backgroundBlocked()) {
      player.pause();
      return;
    }
    // After a one-shot stop, an explicit play starts normal playback again.
    stopped = false;
    if (!stopIfDue()) player.video.autoplay = true;
  }

  function checkDeadline() {
    if (deadline) stopIfDue();
  }

  function syncSession() {
    unbindSession?.();
    unbindSession =
      background && player
        ? bindBackgroundPlayback(
            player,
            getTitle,
            () =>
              !!player &&
              !isExternal(player.video) &&
              !stopped &&
              (!deadline || Date.now() < deadline)
          )
        : undefined;
  }

  function detach() {
    clearTimeout(timer);
    document.removeEventListener('visibilitychange', checkVisibility);
    window.removeEventListener('pageshow', checkVisibility);
    player?.video.removeEventListener('play', handlePlay);
    player?.video.removeEventListener('timeupdate', checkDeadline);
    player = undefined;
    syncSession();
  }

  // Artplayer mutates menu definitions when it mounts them. Create fresh
  // objects for each instance, including Safari episode changes.
  function settings(): NonNullable<Artplayer['option']['settings']> {
    return [
      {
        name: 'background-playback',
        html: '后台播放',
        switch: background,
        onSwitch() {
          background = !background;
          try {
            localStorage.setItem(preferenceKey, String(background));
          } catch {
            // Private browsing may only allow a session preference.
          }
          syncSession();
          this.notice.show = background
            ? '已开启后台播放，锁屏播放取决于系统支持'
            : '已关闭后台播放';
          return background;
        },
      },
      {
        name: 'sleep-timer',
        html: '定时关闭',
        tooltip: label(),
        selector: choices.map(({ value, html }) => ({
          name: 'sleep-' + value,
          value,
          html,
          default: mode === value,
        })),
        onSelect(item) {
          mode = item.value;
          deadline =
            typeof mode === 'number' && mode ? Date.now() + mode * minute : 0;
          stopped = false;
          tick();
          this.notice.show = !mode
            ? '已取消定时关闭'
            : mode === 'episode'
            ? '本集结束后将暂停'
            : mode + ' 分钟后将暂停';
          return label();
        },
      },
    ];
  }

  return {
    settings,
    attach(art: Artplayer, title: () => string) {
      detach();
      player = art;
      getTitle = title;
      syncSession();
      art.video.addEventListener('play', handlePlay);
      art.video.addEventListener('timeupdate', checkDeadline);
      document.addEventListener('visibilitychange', checkVisibility);
      window.addEventListener('pageshow', checkVisibility);
      checkVisibility();
    },
    detach,
    get timed() {
      return deadline > 0;
    },
    get autoplay() {
      return (
        !stopped &&
        (!deadline || Date.now() < deadline) &&
        (background || !document.hidden)
      );
    },
    canContinue(endOfEpisode = false) {
      return !stopIfDue(endOfEpisode) && !backgroundBlocked();
    },
    resume() {
      stopped = false;
    },
  };
}
