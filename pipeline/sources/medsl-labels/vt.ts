// Vermont's MEDSL district strings. Districts are named for counties: the 2024 file writes them in
// full (`ADDISON-RUTLAND`, `WINDSOR-ORANGE 1`, `CHITTENDEN SOUTHEAST`), the 2022 file abbreviates
// each county (`ADD RUT`, `WDR ORA 1`, `CHI SE 1`) and writes every Senate district with a closing
// `1`. TIGER names them `Addison-Rutland State House District` and `Chittenden South East Senate
// District`. A string is placed on the one past district whose name it spells or abbreviates, word
// by word in order: a number equals the district's number, and a word is the start of one or more
// of the name's words run together (`ADD`, `SOUTHEAST`) or, failing that, their letters in order
// from the first (`WDR` for Windsor, `GI` for Grand Isle, `CT` for Central). A district every word
// starts is taken before one that needs an abbreviation; two of the same kind leave the string
// unplaced. The state has no label table of its own.
import { labelKey } from './names.ts';
import type { MedslDistrictRule } from './names.ts';

type Fit = 'start' | 'letters';

const NUMBER = /^\d+$/;

/** True when `token`'s letters appear in `word` in order, the first at the start. */
function lettersInOrder(token: string, word: string): boolean {
  if (token === '' || word[0] !== token[0]) {
    return false;
  }
  let at = 0;
  for (const letter of token) {
    at = word.indexOf(letter, at);
    if (at === -1) {
      return false;
    }
    at += 1;
  }
  return true;
}

/** True when `token` is the words run together and the start of the last (each word adds letters). */
function startsWords(token: string, words: readonly string[]): boolean {
  const [first, ...rest] = words;
  if (first === undefined || token === '') {
    return false;
  }
  if (rest.length === 0) {
    return first.startsWith(token);
  }
  return token.startsWith(first) && startsWords(token.slice(first.length), rest);
}

/** True when `token` splits into one abbreviation (lettersInOrder) of each word, in order. */
function abbreviatesWords(token: string, words: readonly string[]): boolean {
  const [first, ...rest] = words;
  if (first === undefined) {
    return false;
  }
  if (rest.length === 0) {
    return lettersInOrder(token, first);
  }
  for (let cut = 1; cut < token.length; cut += 1) {
    if (lettersInOrder(token.slice(0, cut), first) && abbreviatesWords(token.slice(cut), rest)) {
      return true;
    }
  }
  return false;
}

/** The best fit of the tokens from `i` on to the words from `j` on, or null when they do not fit. */
function fit(
  tokens: readonly string[],
  words: readonly string[],
  i: number,
  j: number,
): Fit | null {
  const token = tokens[i];
  if (token === undefined) {
    return j === words.length ? 'start' : null;
  }
  if (NUMBER.test(token)) {
    return words[j] === token ? fit(tokens, words, i + 1, j + 1) : null;
  }
  let best: Fit | null = null;
  for (let k = j + 1; k <= words.length; k += 1) {
    const taken = words.slice(j, k);
    if (taken.some((word) => NUMBER.test(word))) {
      break;
    }
    const kind: Fit | null = startsWords(token, taken)
      ? 'start'
      : abbreviatesWords(token, taken)
        ? 'letters'
        : null;
    const rest = kind === null ? null : fit(tokens, words, i + 1, k);
    if (rest === null) {
      continue;
    }
    if (kind === 'start' && rest === 'start') {
      return 'start';
    }
    best = 'letters';
  }
  return best;
}

export const medslDistrict: MedslDistrictRule = (districtText, _year, chamber, past) => {
  const tokens = labelKey(districtText)
    .split(' ')
    .filter((token) => token !== '');
  if (chamber === 'sldu' && tokens.length > 1 && tokens[tokens.length - 1] === '1') {
    tokens.pop();
  }
  if (tokens.length === 0) {
    return null;
  }
  const byFit: Record<Fit, string[]> = { start: [], letters: [] };
  for (const feature of past) {
    const kind = fit(tokens, labelKey(feature.name).split(' '), 0, 0);
    if (kind !== null) {
      byFit[kind].push(feature.geoid);
    }
  }
  const chosen = byFit.start.length > 0 ? byFit.start : byFit.letters;
  const [only] = chosen;
  return only !== undefined && chosen.length === 1 ? { geoid: only, position: null } : null;
};
