// What a formula of a table does besides counting: it can ask another program for a value, which starts
// that program, or fetch one from an address. Each reading passes over the text a fixed number of times.

export type FormulaRefusal = 'macros' | 'outside_link';

const CLOSED_BY: Readonly<Record<string, string>> = { '"': '"', "'": "'", '[': ']' };

/** A formula without its texts, the quoted names of its sheets and those of its columns. */
function bare(formula: string): string {
  const unclosed = new Set<string>();
  let kept = '';
  let from = 0;
  for (let at = 0; at < formula.length; at += 1) {
    const close = CLOSED_BY[formula[at] ?? ''];
    if (close === undefined || unclosed.has(close)) {
      continue;
    }
    const end = formula.indexOf(close, at + 1);
    if (end < 0) {
      unclosed.add(close);
      continue;
    }
    kept += `${formula.slice(from, at)} `;
    from = end + 1;
    at = end;
  }
  return kept + formula.slice(from);
}

const PROGRAM_CALLS = 'RTD|CALL|REGISTER\\.ID';
const ADDRESS_CALLS = 'WEBSERVICE|IMAGE';
const calls = (names: string, flags: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names})\\s*\\(`, flags);
const CALLS_PROGRAM = calls(PROGRAM_CALLS, 'iu');
const CALLS_ADDRESS = calls(ADDRESS_CALLS, 'iu');

/** Null for a formula that only counts. `program|topic!item` asks another program. */
export function refusalOfFormula(formula: string): FormulaRefusal | null {
  const text = bare(formula);
  if (text.includes('|') || CALLS_PROGRAM.test(text)) {
    return 'macros';
  }
  return CALLS_ADDRESS.test(text) ? 'outside_link' : null;
}

/** What a program that opens lines as a table takes for the beginning of a formula. */
const SIGNS = /[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/gu;
/** What may stand between the beginning of a cell and its sign. */
const PASSED = new Set([' ', '"', '\uFEFF', '\u00A0']);
/** What a cell begins after, whichever of them parts the cells of this file. */
const BEFORE_CELL = new Set([',', ';', '|', ':', '\t', '\n', '\r']);

/** The next place of `pattern` at or after a place. Asked for in order, all of them cost one reading. */
function nextOf(text: string, pattern: RegExp): (at: number) => number {
  let [from, found] = [0, -1];
  return (at) => {
    if (at < from || at > found) {
      from = at;
      pattern.lastIndex = at;
      found = pattern.exec(text)?.index ?? text.length;
    }
    return found;
  };
}

/**
 * Whether a cell of a file of lines begins a formula that asks a program or an address. Which sign
 * parts its cells is not known, so a formula reaches to the end of its line, and in quotes to the end of
 * them if that comes later.
 */
export function refusalOfLines(text: string): FormulaRefusal | null {
  const bar = nextOf(text, /[\p{L}\p{N}_.'")\]]\s*\|/gu);
  const programCall = nextOf(text, calls(PROGRAM_CALLS, 'giu'));
  const addressCall = nextOf(text, calls(ADDRESS_CALLS, 'giu'));
  if ([bar, programCall, addressCall].every((next) => next(0) === text.length)) {
    return null;
  }
  const item = nextOf(text, /!/gu);
  const lineEnd = nextOf(text, /[\r\n]/gu);
  const quotesEnd = nextOf(text, /(?<!")"(?:"")*(?!")/gu);
  for (const { index } of text.matchAll(SIGNS)) {
    let before = index - 1;
    while (PASSED.has(text[before] ?? '')) {
      before -= 1;
    }
    if (before >= 0 && !BEFORE_CELL.has(text[before] ?? '')) {
      continue;
    }
    const quoted = text.slice(before + 1, index).includes('"');
    const end = Math.max(lineEnd(index), quoted ? quotesEnd(index) : 0);
    // The bar comes after the program, and what is asked for after a sign of its own.
    if (item(bar(index)) < end || programCall(index) < end) {
      return 'macros';
    }
    if (addressCall(index) < end) {
      return 'outside_link';
    }
  }
  return null;
}
