import type Artplayer from 'artplayer';

const dragThreshold = 12; // CSS pixels along the progress bar

export function bindTouchProgress(art: Artplayer) {
  const bar = art.template?.$progress;
  if (!bar) return;

  let start: Touch | undefined;
  let preview: number | undefined;

  function cancel() {
    start = undefined;
    if (preview === undefined) return;
    preview = undefined;
    art.emit('setBar', 'played', art.played || 0);
  }

  // Artplayer 5.2 seeks on touchstart, even with gesture disabled. Capture
  // just the bar's touch events before its handlers, leaving mouse input alone.
  const capture = { capture: true, passive: false };
  art.proxy(document, 'touchstart', cancel, true); // A second finger anywhere cancels.
  art.proxy(
    bar,
    'touchstart',
    (event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      const { touches } = event as TouchEvent;
      if (art.isLock || touches.length !== 1) return;
      // Artplayer keeps the invisible bar hit-testable when controls fade out.
      if (art.controls.show) start = touches[0];
      art.controls.show = true;
    },
    capture
  );

  art.proxy(
    bar,
    'touchmove',
    (event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
      if (!start) return;
      const { touches } = event as TouchEvent;
      const point = touches[0];
      if (
        touches.length !== 1 ||
        point.identifier !== start.identifier ||
        art.isLock
      )
        return cancel();

      const rotated = art.isRotate;
      if (preview === undefined) {
        const dx = Math.abs(point.clientX - start.clientX);
        const dy = Math.abs(point.clientY - start.clientY);
        if (Math.max(dx, dy) < dragThreshold) return;
        if (rotated ? dy <= dx : dx <= dy) return cancel();
      }

      // The rotated track starts below the iPhone safe area, not at screen Y=0.
      const rect = bar.getBoundingClientRect();
      const length = rotated ? rect.height : rect.width;
      if (!length) return cancel();
      const offset = rotated
        ? point.clientY - rect.top
        : point.clientX - rect.left;
      preview = Math.max(0, Math.min(1, offset / length));
      art.emit('setBar', 'played', preview, event);
    },
    capture
  );

  art.on('video:timeupdate', () => {
    // Playback continues during preview. Keep the thumb under the finger.
    if (preview !== undefined) {
      if (!art.controls.show) art.controls.show = true;
      art.emit('setBar', 'played', preview);
    }
  });
  art.proxy(bar, 'touchend', (event) => {
    if (
      preview !== undefined &&
      !(event as TouchEvent).touches.length &&
      !art.isLock &&
      Number.isFinite(art.duration) &&
      art.duration > 0
    ) {
      art.seek = preview * art.duration;
    }
    cancel();
  });
  art.proxy(bar, 'touchcancel', cancel);
  art.on('video:emptied', cancel);
  art.on('lock', cancel);
  art.on('resize', cancel);
}
