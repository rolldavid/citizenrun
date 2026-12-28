// PM-map: the keys the web canvas reports to its caller. Pure.

export type KeyCommand = 'select' | 'clear';

type Key = {
  key: string;
  isComposing?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
};

const isPlain = (event: Key): boolean =>
  event.isComposing !== true &&
  event.altKey !== true &&
  event.ctrlKey !== true &&
  event.metaKey !== true;

/** Enter selects and Escape clears; a composing event, a key with a modifier and any other key give null. */
export function keyCommandFor(event: Key): KeyCommand | null {
  if (!isPlain(event)) return null;
  if (event.key === 'Enter') return 'select';
  if (event.key === 'Escape') return 'clear';
  return null;
}

/** The keys the library zooms with: 1 is closer, -1 is further; null for any other key. */
export function zoomKeyFor(event: Key): 1 | -1 | null {
  if (!isPlain(event)) return null;
  if (event.key === '=' || event.key === '+') return 1;
  if (event.key === '-' || event.key === '_') return -1;
  return null;
}
