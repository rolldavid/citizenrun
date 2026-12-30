import { typeRoles } from '@citizenrun/shared';
import type { TypeRole } from '@citizenrun/shared';

/** About how wide a letter of the bold face is, as a share of its size, a little over the widest of its kind. */
const WIDE = 0.92;
const CAPITAL = 0.72;
const NARROW = 0.36;
const LETTER = 0.61;
const SPACE = 0.28;

function letterWidth(letter: string): number {
  if (/[MWmw@]/u.test(letter)) return WIDE;
  if (/[Iijlft.,'\u2019\-r]/u.test(letter)) return NARROW;
  return /\p{Lu}/u.test(letter) ? CAPITAL : LETTER;
}

/**
 * About how many lines a title takes in a column so many points wide; null where a word of it is
 * wider than the column and would break inside. An estimate on the safe side, for a layout that must
 * choose its room before it is drawn.
 */
export function linesIn(text: string, width: number, role: TypeRole, scale: number): number | null {
  const size = typeRoles[role].size * scale;
  let lines = 1;
  let used = 0;
  // A name may break after its hyphen, so each half is a word of its own there.
  for (const word of text.split(/\s+|(?<=-)/u).filter((each) => each !== '')) {
    const wide = Array.from(word).reduce((sum, letter) => sum + letterWidth(letter), 0) * size;
    if (wide > width) return null;
    const room = used === 0 ? wide : used + SPACE * size + wide;
    if (room > width) {
      lines += 1;
      used = wide;
    } else {
      used = room;
    }
  }
  return lines;
}
