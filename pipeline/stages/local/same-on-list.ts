// Whether a list that is read again names somebody new, or a person it named before in another
// way: with a title, a typing error or a married name. Only for the names of one office. Pure.
import { nameKey } from '@citizenrun/shared';
import type { NameParts } from '@citizenrun/shared';
import { compatibleGivenName } from '../../sources/state-local-rosters/party-table.ts';
import { namedAmong, nameParts } from '../derive/moved-seats.ts';

const TITLES =
  /^(?:(?:the\s+)?(?:hon(?:orable)?|col(?:onel)?|dr|rev|prof|mr|mrs|ms|miss|(?:deputy\s+|vice\s+)?mayor|(?:deputy\s+|vice\s+)?reeve|(?:vice[\s-]+)?president|(?:vice[\s-]+)?chair(?:man|woman|person)?|council\s*(?:member|man|woman|person)|(?:county\s+)?commissioner|trustee|supervisor|alder(?:man|woman|person)|select(?:man|woman|person)|judge|justice|sheriff|clerk|treasurer|secretary|director|board\s+member|member)\b[.:,]?\s+)+/iu;

/** A name as a list writes it, without the title before it. */
export function listedNameParts(written: string): NameParts {
  const bare = written.replace(TITLES, '').trim();
  // "Mayor" and "Judge" are surnames too: what is left must still be a whole name.
  return nameParts(bare.includes(' ') ? bare : written);
}

/** The letters to add, drop, change or swap to make one word of the other. */
function edits(a: string, b: string): number {
  let before: number[] = [];
  let above = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1] ? 0 : 1;
      let least = Math.min((above[j] ?? 0) + 1, (row[j - 1] ?? 0) + 1, (above[j - 1] ?? 0) + same);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        least = Math.min(least, (before[j - 2] ?? 0) + 1);
      }
      row.push(least);
    }
    before = above;
    above = row;
  }
  return above[b.length] ?? 0;
}

const surnames = (name: NameParts): string[] =>
  (name.last ?? '').split(/[\s-]+/u).flatMap((word) => nameKey(null, word) ?? []);

const letters = (word: string): string => Array.from(word).sort().join('');

/** Whether two names of one office are one person's, written another way. */
function rewritten(a: NameParts, b: NameParts): boolean {
  const [firstA, firstB] = [nameKey(a.first, null), nameKey(b.first, null)];
  const [lastA, lastB] = [nameKey(null, a.last), nameKey(null, b.last)];
  if (firstA === null || firstB === null || lastA === null || lastB === null) return false;
  if (a.suffix !== null && b.suffix !== null && a.suffix !== b.suffix) return false;
  if (lastA === lastB) {
    // "Jonh" for "John": two letters changed places.
    return edits(firstA, firstB) === 1 && letters(firstA) === letters(firstB);
  }
  // The given names decide, compared under one surname.
  if (!compatibleGivenName(a, { ...b, last: a.last })) return false;
  const [middleA, middleB] = [nameKey(a.middle, null), nameKey(b.middle, null)];
  if (middleA !== null && middleB !== null) {
    if (middleA.charAt(0) !== middleB.charAt(0)) return false;
    if (middleA === middleB) return true;
  }
  // A double surname with the one before in it.
  const [wordsA, wordsB] = [surnames(a), surnames(b)];
  if (wordsA.length > 1 && wordsB.length === 1 && wordsA.includes(lastB)) return true;
  if (wordsB.length > 1 && wordsA.length === 1 && wordsB.includes(lastA)) return true;
  const distance = edits(lastA, lastB);
  return distance <= 2 && distance < Math.min(lastA.length, lastB.length);
}

/** Whether one of `before` is the person of `name`; `tonight` is everybody the list names now. */
export function namedBefore(
  name: NameParts,
  tonight: readonly NameParts[],
  before: readonly NameParts[],
): boolean {
  if (namedAmong(name, tonight, before)) return true;
  // A person the list still names under the old name is somebody else.
  return before.some(
    (old) =>
      rewritten(name, old) &&
      !tonight.some((other) => other !== name && namedAmong(other, [other], [old])),
  );
}
