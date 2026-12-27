import type Artplayer from 'artplayer';

export function isIOSMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;

  return (
    /iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  );
}

// WebKit may expose a session while rejecting individual actions or writes.
function optional<T>(operation: () => T) {
  try {
    return operation();
  } catch {
    return undefined;
  }
}

export function bindBackgroundPlayback(
  art: Artplayer,
  getTitle: () => string,
  canResume: () => boolean
): () => void {
  const audio = optional(
    () =>
      (
        navigator as Navigator & {
          audioSession?: { type: string; state?: string };
        }
      ).audioSession
  );
  const previousType = optional(() => audio?.type);
  if (audio && previousType) optional(() => (audio.type = 'playback'));

  const session = optional(() => navigator.mediaSession);
  const previousMetadata = optional(() => session?.metadata);
  const previousState = optional(() => session?.playbackState);
  const { video } = art;
  let active = true;
  let hasPosition = false;
  let hidingUntil = 0;

  function clearPosition() {
    if (hasPosition) optional(() => session?.setPositionState());
    hasPosition = false;
  }

  function sync() {
    if (!active || !session) return;
    const { paused, ended, duration, currentTime, playbackRate } = video;
    optional(() => {
      session.playbackState = ended ? 'none' : paused ? 'paused' : 'playing';
    });
    if (typeof MediaMetadata !== 'undefined') {
      optional(() => {
        const title = getTitle();
        if (session.metadata?.title !== title) {
          session.metadata = new MediaMetadata({ title });
        }
      });
    }

    // The OS extrapolates progress between seeks, rate changes and pauses.
    if (art.option?.isLive || !Number.isFinite(duration) || duration <= 0) {
      clearPosition();
      return;
    }
    optional(() => {
      if (!session.setPositionState) return;
      session.setPositionState({
        duration,
        position: Math.max(0, Math.min(duration, currentTime)),
        playbackRate,
      });
      hasPosition = true;
    });
  }

  async function play() {
    if (!active || !video.paused) return;
    try {
      await art.play();
    } catch (error) {
      if (active && (error as Error)?.name === 'NotAllowedError') {
        art.notice.show = '请回到播放页，点击播放后再试';
      }
    }
    sync();
  }

  function pause() {
    cancelHandoff();
    if (!active || video.paused) return;
    art.pause();
    sync();
  }

  // Some WebKit versions pause inline video on the transition to hidden.
  // Allow one resume attempt only for an already-playing stream. Never fight
  // manual pauses, interrupted sessions, a sleep timeout or a later pause.
  function cancelHandoff() {
    hidingUntil = 0;
  }
  function onVisibility() {
    hidingUntil =
      document.hidden && !video.paused && !video.ended && !video.muted
        ? Date.now() + 500
        : 0;
  }
  function onNativePause() {
    const duringHandoff = hidingUntil > Date.now();
    cancelHandoff();
    if (
      duringHandoff &&
      document.hidden &&
      !video.ended &&
      !video.error &&
      canResume() &&
      audio?.state !== 'interrupted'
    )
      void play();
  }
  if (isIOSMobileDevice()) {
    document.addEventListener('visibilitychange', onVisibility);
    video.addEventListener('pause', onNativePause);
    art.on('pause', cancelHandoff);
  }

  const events = [
    'loadedmetadata',
    'durationchange',
    'play',
    'playing',
    'pause',
    'ended',
    'seeked',
    'ratechange',
    'emptied',
  ];
  if (session) {
    optional(() => session.setActionHandler('play', play));
    optional(() => session.setActionHandler('pause', pause));
    events.forEach((event) => video.addEventListener(event, sync));
    sync();
  }

  return () => {
    if (!active) return;
    active = false;
    document.removeEventListener('visibilitychange', onVisibility);
    video.removeEventListener('pause', onNativePause);
    art.off?.('pause', cancelHandoff);
    if (session) {
      events.forEach((event) => video.removeEventListener(event, sync));
      optional(() => session.setActionHandler('play', null));
      optional(() => session.setActionHandler('pause', null));
      clearPosition();
      optional(() => (session.metadata = previousMetadata ?? null));
      optional(() => (session.playbackState = previousState ?? 'none'));
    }
    if (audio && previousType) optional(() => (audio.type = previousType));
  };
}
