import type { SettingsAboutViewModel } from './settings-about.types';

type AboutLink = SettingsAboutViewModel['links'][number];

/** The method pages' rows, internal paths drawn as internal rows. */
const METHOD_LINKS: readonly AboutLink[] = [
  { id: 'howWeCount', url: '/how-we-count' },
  { id: 'corrections', url: '/corrections' },
];

/**
 * The about screen's links: the method pages' two rows follow the others only while E-REC-06 with
 * limit=1 has answered 200. Loading, a 404 (both switches off) and any other failure add neither.
 */
export function aboutLinks(
  base: readonly AboutLink[],
  probe: 'pending' | 'error' | 'success',
): readonly AboutLink[] {
  return probe === 'success' ? [...base, ...METHOD_LINKS] : base;
}
