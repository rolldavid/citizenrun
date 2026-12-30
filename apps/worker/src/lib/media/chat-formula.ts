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
/** The value of another program: a bar, and a sign of its own before what is asked for. */
const ASKS_PROGRAM = /\|[^{}|]*!/u;
const calls = (names: string, flags: string): RegExp =>
  new RegExp(`(?<![\\p{L}\\p{N}_])(?:${names})\\s*\\(`, flags);
const CALLS_PROGRAM = calls(PROGRAM_CALLS, 'iu');
const CALLS_ADDRESS = calls(ADDRESS_CALLS, 'iu');

/** Null for a formula that only counts. `program|topic!item` asks another program. */
export function refusalOfFormula(formula: string): FormulaRefusal | null {
  const text = bare(formula);
  if (ASKS_PROGRAM.test(text) || CALLS_PROGRAM.test(text)) {
    return 'macros';
  }
  return CALLS_ADDRESS.test(text) ? 'outside_link' : null;
}

/** What a program that opens lines as a table takes for the beginning of a formula. */
const SIGNS = /[=+\-@\uFF1D\uFF0B\uFF0D\uFF20]/gu;
/** The one with which no line of a list begins. */
const FORMULA_SIGN = new Set(['=', '\uFF1D']);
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

const PROGRAM_END = '[\\p{L}\\p{N}_.\'")\\]]';
/** The first quote of a topic, behind the bar, and the last, with something asked for after it. */
const QUOTED_TOPIC = new RegExp(`(?<=${PROGRAM_END}\\s*\\|\\s*)'`, 'gu');
const TOPIC_END = /'\s*![^\s",;]/gu;
/** The same without quotes: in a cell that begins with `=`, and in one that may be a line of a list. */
const TOPIC = new RegExp(`${PROGRAM_END}\\s*\\|\\s*[^\\s'!|]+\\s*![^\\s",;]`, 'gu');
const CLOSE_TOPIC = new RegExp(`${PROGRAM_END}\\|[^\\s'!|]+![^\\s",;]`, 'gu');

/** Two of the calls are words of a list too, "- image (1)": such a call follows a sign, or holds a text. */
const listed = (name: string): RegExp =>
  new RegExp(
    `(?<=[=+\\-@\\uFF1D\\uFF0B\\uFF0D\\uFF20*/^&(,;<>])${name}\\(|(?<![\\p{L}\\p{N}_])${name}\\s*\\(\\s*"`,
    'giu',
  );

/**
 * Whether a cell of a file of lines begins a formula that asks a program or an address. Which sign
 * parts its cells is not known, so a formula reaches to the end of its line, and in quotes to the end of
 * them if that comes later.
 */
export function refusalOfLines(text: string): FormulaRefusal | null {
  const quotedTopic = nextOf(text, QUOTED_TOPIC);
  const topic = nextOf(text, TOPIC);
  const programCall = nextOf(text, calls(PROGRAM_CALLS, 'giu'));
  const addressCall = nextOf(text, calls(ADDRESS_CALLS, 'giu'));
  if ([quotedTopic, topic, programCall, addressCall].every((next) => next(0) === text.length)) {
    return null;
  }
  const closeTopic = nextOf(text, CLOSE_TOPIC);
  const listedProgram = nextOf(text, calls('RTD|REGISTER\\.ID', 'giu'));
  const listedCall = nextOf(text, listed('CALL'));
  const listedAddress = nextOf(text, calls('WEBSERVICE', 'giu'));
  const listedImage = nextOf(text, listed('IMAGE'));
  const topicEnd = nextOf(text, TOPIC_END);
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
    const asked = topicEnd(Math.min(text.length, quotedTopic(index) + 1));
    const isFormula = FORMULA_SIGN.has(text[index] ?? '');
    const program = isFormula
      ? Math.min(topic(index), programCall(index))
      : Math.min(closeTopic(index), listedProgram(index), listedCall(index));
    if (asked < end || program < end) {
      return 'macros';
    }
    const address = isFormula
      ? addressCall(index)
      : Math.min(listedAddress(index), listedImage(index));
    if (address < end) {
      return 'outside_link';
    }
  }
  return null;
}
