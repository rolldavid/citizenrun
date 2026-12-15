// The name check of a discovered website (D-320): a candidate a registry names for a unit is kept
// only when its home page's title or first heading names the unit.
import { load } from 'cheerio';

/** The words a name key drops: the kind words of a unit's name, `of` and `the`. */
const DROPPED_WORDS: ReadonlySet<string> = new Set([
  'city',
  'town',
  'village',
  'township',
  'county',
  'borough',
  'of',
  'the',
]);

/**
 * A unit's or an organization's name as a key: lower case, `&` as `and`, every character outside
 * `a-z`, `0-9` and space removed, the words `city`, `town`, `village`, `township`, `county`,
 * `borough`, `of` and `the` removed, spaces collapsed. "City of Fixtureville", "Fixtureville city"
 * and "FIXTUREVILLE" give one key.
 */
export function unitNameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]/g, '')
    .split(' ')
    .filter((word) => word !== '' && !DROPPED_WORDS.has(word))
    .join(' ');
}

/** True when `text`, keyed, holds every word of `key` in order as whole words. */
function containsKey(text: string, key: string): boolean {
  return ` ${unitNameKey(text)} `.includes(` ${key} `);
}

/**
 * True when the home page's `<title>` or first `<h1>`, keyed by `unitNameKey`, contains the unit's
 * name key. A unit whose name keys to nothing is never named.
 */
export function namesUnit(html: string, unitName: string): boolean {
  const key = unitNameKey(unitName);
  if (key === '') return false;
  const $ = load(html);
  const texts = [$('title').first().text(), $('h1').first().text()];
  return texts.some((text) => text.trim() !== '' && containsKey(text, key));
}
