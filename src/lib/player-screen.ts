import type Artplayer from 'artplayer';

function themeMeta() {
  const current = document.head.querySelector<HTMLMetaElement>(
    'meta[name="theme-color"]'
  );
  if (current) return current;
  const meta = document.createElement('meta');
  meta.name = 'theme-color';
  document.head.appendChild(meta);
  return meta;
}

// Keep the user's current preference even if the system theme changes mid-video.
export function setThemeColor(theme?: string) {
  // Keep the Home Screen status bar consistent with the launch metadata.
  const standalone = (navigator as Navigator & { standalone?: boolean })
    .standalone;
  const color = standalone
    ? '#000000'
    : theme === 'dark'
    ? '#0c111c'
    : '#f9fbfe';
  const meta = themeMeta();
  if (document.documentElement.classList.contains('player-fullscreen')) {
    meta.dataset.pageColor = color;
  } else {
    meta.content = color;
  }
}

function setFullscreenColor(active: boolean) {
  const root = document.documentElement;
  if (root.classList.contains('player-fullscreen') === active) return;
  const meta = themeMeta();
  root.classList.toggle('player-fullscreen', active);
  if (active) {
    // Safari may keep using the first theme-color when a second tag is appended.
    meta.dataset.pageColor = meta.content;
    meta.content = '#000000';
  } else {
    if (meta.dataset.pageColor) meta.content = meta.dataset.pageColor;
    else meta.remove();
    delete meta.dataset.pageColor;
  }
}

export function shouldIgnorePlayerShortcut(event: KeyboardEvent) {
  const target = event.target instanceof Element ? event.target : null;
  return Boolean(
    event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      target?.closest('input, textarea, select, [contenteditable="true"]') ||
      (event.key === ' ' && target?.closest('button, [role="button"], a[href]'))
  );
}

export function bindPlayerScreen(art: Artplayer, container: HTMLElement) {
  let manual = false;
  let native = false;
  let web = false;
  let hideTimer: ReturnType<typeof setTimeout>;
  const viewport = window.visualViewport;
  const button = art.controls?.['ios-manual-landscape'];
  // A real, non-rotated edge also works in standalone mode where iOS can
  // report a zero safe-area inset and ignore the full-viewport backdrop.
  const edge = document.createElement('div');
  edge.className = 'player-top-edge';
  edge.setAttribute('aria-hidden', 'true');
  const syncColor = () => {
    const active = manual || native || web;
    setFullscreenColor(active);
    if (active && !edge.isConnected) document.body.appendChild(edge);
    if (!active) edge.remove();
  };

  function resize() {
    const width = viewport?.width ?? window.innerWidth;
    const height = viewport?.height ?? window.innerHeight;
    const inset = edge.offsetHeight;
    // Reserve the top edge before rotating so it never covers controls.
    container.style.left = `${(viewport?.offsetLeft ?? 0) + width / 2}px`;
    container.style.top = `${
      (viewport?.offsetTop ?? 0) + (height + inset) / 2
    }px`;
    container.style.width = `${height - inset}px`;
    container.style.height = `${width}px`;
    art.emit('resize');
  }

  function setLandscape(enabled: boolean) {
    if (manual === enabled) return;
    manual = enabled;
    if (enabled && art.fullscreenWeb) art.fullscreenWeb = false;
    document.documentElement.classList.toggle(
      'ios-manual-landscape-page',
      enabled
    );
    document.body.classList.toggle('ios-manual-landscape-page', enabled);
    container.classList.toggle('ios-manual-landscape-player', enabled);
    button?.setAttribute('aria-pressed', String(enabled));
    button?.setAttribute('aria-label', enabled ? '退出横屏' : '手动横屏');
    // Artplayer uses this flag to read progress gestures along the rotated axis.
    (art as { isRotate: boolean }).isRotate = enabled;
    syncColor();

    if (enabled) {
      resize();
      viewport?.addEventListener('resize', resize);
      viewport?.addEventListener('scroll', resize);
      window.addEventListener('resize', resize);
      hideTimer = setTimeout(() => {
        if (!art.video.paused) art.controls.show = false;
      }, 1400);
    } else {
      clearTimeout(hideTimer);
      viewport?.removeEventListener('resize', resize);
      viewport?.removeEventListener('scroll', resize);
      window.removeEventListener('resize', resize);
      for (const property of ['top', 'left', 'width', 'height']) {
        container.style.removeProperty(property);
      }
      art.emit('resize');
    }
  }

  function onNative(active: boolean) {
    native = active;
    if (active) setLandscape(false);
    syncColor();
  }
  function onWeb(active: boolean) {
    web = active;
    if (active) setLandscape(false);
    syncColor();
  }
  function onEscape(event: KeyboardEvent) {
    if (event.defaultPrevented || event.key !== 'Escape') return;
    if (manual) setLandscape(false);
    else if (web) art.fullscreenWeb = false;
    else return;
    event.preventDefault();
  }

  const begin = () => onNative(true);
  const end = () => onNative(false);
  button?.setAttribute('aria-label', '手动横屏');
  button?.setAttribute('aria-pressed', 'false');
  art.on('fullscreen', onNative);
  art.on('fullscreenWeb', onWeb);
  art.video.addEventListener('webkitbeginfullscreen', begin);
  art.video.addEventListener('webkitendfullscreen', end);
  document.addEventListener('keydown', onEscape);

  return {
    get landscape() {
      return manual;
    },
    toggleLandscape: () => setLandscape(!manual),
    destroy() {
      // Artplayer moves the web fullscreen node into body, outside React's tree.
      if (art.fullscreenWeb) art.fullscreenWeb = false;
      setLandscape(false);
      art.off?.('fullscreen', onNative);
      art.off?.('fullscreenWeb', onWeb);
      art.video.removeEventListener('webkitbeginfullscreen', begin);
      art.video.removeEventListener('webkitendfullscreen', end);
      document.removeEventListener('keydown', onEscape);
      edge.remove();
      setFullscreenColor(false);
    },
  };
}
