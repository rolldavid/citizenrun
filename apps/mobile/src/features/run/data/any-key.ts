import { links } from '@/platform/links';

/** The keys that only change another key: none of them is a press of its own. */
const QUIET_KEYS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock']);

/**
 * Calls back at any key, or at Back on a phone that has one, until the function it answers is called.
 * The key is used up, so the button that holds the focus does not hear it too, and Back leaves the
 * page where it is. Tab still moves on, and a key held with Control, Alt or Command stays the
 * browser's.
 */
export function onAnyKey(onKey: () => void): () => void {
  if (!links.keysSupported) return links.holdBack(onKey);
  return links.subscribeKeyDown((event) => {
    if (QUIET_KEYS.has(event.key) || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key !== 'Tab') event.preventDefault();
    onKey();
  });
}
