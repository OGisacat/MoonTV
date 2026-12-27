import type { PlayRecord } from '@/lib/db.client';

const RETENTION_MS = 180 * 24 * 60 * 60 * 1000;
const REFRESH_MS = 24 * 60 * 60 * 1000;
type Watched = Record<string, number>;
type Position = Pick<PlayRecord, 'index' | 'play_time' | 'total_time'>;

function seconds(value: number) {
  return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
}

// Storage uses one-based episode numbers. Never transfer a seek time to a
// different episode if the destination has a shorter or changed catalog.
export function resolvePosition(
  position: Position | undefined,
  episodeCount: number
): Position {
  if (
    !position ||
    !Number.isInteger(position.index) ||
    position.index < 1 ||
    position.index > episodeCount
  ) {
    return { index: 1, play_time: 0, total_time: 0 };
  }

  const duration = seconds(position.total_time);
  const time = seconds(position.play_time);
  return {
    index: position.index,
    play_time: duration ? Math.min(time, duration) : time,
    total_time: duration,
  };
}

function qualifies(time: number, duration: number) {
  return (
    Number.isFinite(time) &&
    Number.isFinite(duration) &&
    duration > 0 &&
    time >= Math.min(60, Math.max(5, duration * 0.1))
  );
}

function isRecent(timestamp: number, now: number) {
  return (
    Number.isFinite(timestamp) &&
    timestamp > 0 &&
    now - timestamp <= RETENTION_MS
  );
}

export function updatedWatched(
  watched: Watched,
  episode: number,
  time: number,
  duration: number,
  now: number
): Watched {
  let next = watched;
  for (const [key, stamp] of Object.entries(watched)) {
    if (!isRecent(stamp, now)) {
      if (next === watched) next = { ...watched };
      delete next[key];
    }
  }
  if (qualifies(time, duration) && now - (next[episode] || 0) >= REFRESH_MS) {
    return { ...next, [episode]: now };
  }
  return next;
}

export function normalizeTitle(title: string) {
  return title.replace(/\s+/g, '').toLowerCase();
}

// Search terms are not identities. Only use search_title for legacy records
// without a title. A series can keep badges across sources of different lengths.
export function collectWatched(
  records: Record<string, PlayRecord>,
  title: string,
  year: string,
  now = Date.now()
): Watched {
  const watched: Watched = {};
  const name = normalizeTitle(title);
  if (!name) return watched;

  const add = (episode: number, stamp: number) => {
    if (Number.isInteger(episode) && episode > 0 && isRecent(stamp, now)) {
      watched[episode] = Math.max(watched[episode] || 0, stamp);
    }
  };
  for (const record of Object.values(records)) {
    if (
      !record ||
      normalizeTitle(record.title || record.search_title || '') !== name
    )
      continue;
    if (year && record.year && String(record.year).trim() !== year.trim())
      continue;

    for (const [key, stamp] of Object.entries(record.watched_episodes || {})) {
      add(Number(key), stamp);
    }
    if (qualifies(record.play_time, record.total_time)) {
      add(record.index, record.save_time);
    }
  }
  return watched;
}
