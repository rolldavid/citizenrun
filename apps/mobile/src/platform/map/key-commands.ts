// PM-map: the keys the web canvas reports to its caller. Pure.

export type KeyCommand = 'select' | 'clear';

/** Enter selects and Escape clears; a composing event, a key with a modifier and any other key give null. */
export function keyCommandFor(event: {
  key: string;
  isComposing?: boolean;
  altKey?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
}): KeyCommand | null {
  if (event.isComposing === true) return null;
  if (event.altKey === true || event.ctrlKey === true || event.metaKey === true) return null;
  if (event.key === 'Enter') return 'select';
  if (event.key === 'Escape') return 'clear';
  return null;
}
