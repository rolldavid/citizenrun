// Redacted copies of FEC records that name individual contributors, for the money fixtures only
// (D-592). Test and capture code only; no command imports it. Unredacted bytes are
// only ever held in memory.
import { isEarmarkText } from '@citizenrun/shared/funding';
import {
  EARMARK_FORM,
  FIXTURE_CITY,
  FIXTURE_STATE,
  FIXTURE_WORK,
  FIXTURE_ZIP,
  RedactionRefusedError,
  redactFiling,
} from '../sources/fec-raw/redact.ts';
import { FIELD_SEPARATOR } from '../sources/fec-raw/lines.ts';
import { fieldsFor } from '../sources/fec-raw/mapping.ts';
import type { FecMapping } from '../sources/fec-raw/mapping.ts';

export { RedactionRefusedError };

const TRANSFORMATION_MAX = 200;
const FIXTURE_NAME = 'Fixture, Person';
const NAME_TOKEN = /[A-Za-z][A-Za-z'-]{2,}/g;
const FIXTURE_TOKENS: ReadonlySet<string> = new Set(['FIXTURE', 'PERSON', 'TESTVILLE', 'EARMARK']);
/** The words of an earmark memo that name no one. */
const MEMO_WORDS: ReadonlySet<string> = new Set([
  'EARMARK',
  'EARMARKED',
  'EARMK',
  'ERMK',
  'CONDUIT',
  'CONTRIBUTION',
  'THE',
  'AND',
  'FOR',
  'VIA',
  'FROM',
  'THROUGH',
]);

function tokensOf(value: string): string[] {
  return (value.match(NAME_TOKEN) ?? []).map((token) => token.toUpperCase());
}

function count(n: number): string {
  return n.toLocaleString('en-US');
}

const decoder = new TextDecoder('utf-8', { fatal: false });
const encoder = new TextEncoder();

/** The record type of a `.fec` line: its first field, upper case. */
function recordTypeOf(line: string): string {
  return (line.split(FIELD_SEPARATOR)[0] ?? '').trim().toUpperCase();
}

type Cut = { text: string; kept: number; recipients: ReadonlyMap<string, string> };

/**
 * The recipient committees named by the filing's Schedule B rows (id to name as filed), and, with
 * `cutTo`, the filing cut to its header, its summary lines and the Schedule B rows to those ids.
 */
function cutFiling(text: string, mapping: FecMapping, cutTo: ReadonlySet<string> | null): Cut {
  const lines = text.split('\n');
  const recipients = new Map<string, string>();
  let version: string | null = null;
  let kept = 0;
  const out: string[] = [];
  for (const line of lines) {
    const content = line.endsWith('\r') ? line.slice(0, -1) : line;
    if (content === '') {
      out.push(line);
      continue;
    }
    const type = recordTypeOf(content);
    const fields = content.split(FIELD_SEPARATOR);
    if (version === null) {
      if (type !== 'HDR') {
        throw new RedactionRefusedError('the first line is not the HDR line');
      }
      version = (fields[2] ?? '').trim();
      out.push(line);
      continue;
    }
    if (type.startsWith('F3X')) {
      out.push(line);
      continue;
    }
    if (type.startsWith('SB')) {
      const names = fieldsFor(mapping, type, version);
      const idAt = names?.indexOf('beneficiary_committee_fec_id') ?? -1;
      const nameAt = names?.indexOf('beneficiary_committee_name') ?? -1;
      const id = idAt < 0 ? '' : (fields[idAt] ?? '').trim();
      const name = nameAt < 0 ? '' : (fields[nameAt] ?? '').trim();
      if (id !== '' && name !== '' && !recipients.has(id)) {
        recipients.set(id, name);
      }
      if (cutTo === null || cutTo.has(id)) {
        kept += cutTo === null ? 0 : 1;
        out.push(line);
      }
      continue;
    }
    if (cutTo === null) {
      out.push(line);
    }
  }
  return { text: out.join('\n'), kept, recipients };
}

function cutSentence(ids: readonly string[], kept: number): string {
  const listed = `cut to the header, the summary lines and the ${count(kept)} Schedule B rows to ${ids.join(', ')}`;
  return listed.length <= TRANSFORMATION_MAX
    ? listed
    : `cut to the header, the summary lines and the ${count(kept)} Schedule B rows to ${count(ids.length)} recipient committees`;
}

/**
 * A redacted copy of a raw `.fec` filing, worked line by line on `\n` (D-592). Every
 * individual's name, street, city, address state, ZIP, employer and occupation becomes a fixture
 * value; memo and purpose texts are rebuilt (`EARMARK OF FIXTURE PERSON`, followed on an SA11AI
 * row by ` FOR <recipient committee name as filed>` when the memo named one); transaction ids and
 * back references become `FIXTURE-<n>`. Amounts, dates, ids, line numbers and the summary lines
 * are kept. `cutToRecipients` keeps the header, the summary lines and only the Schedule B rows to
 * those committees. Throws RedactionRefusedError when an original name token of an individual's
 * fields would remain.
 */
export function redactFecFiling(
  bytes: Uint8Array,
  mapping: FecMapping,
  opts: { cutToRecipients?: string[] } = {},
): { bytes: Uint8Array; transformations: string[] } {
  const cutTo = opts.cutToRecipients === undefined ? null : new Set(opts.cutToRecipients);
  const cut = cutFiling(decoder.decode(bytes), mapping, cutTo);
  const redacted = redactFiling(encoder.encode(cut.text), mapping, cut.recipients);
  const [first, ...rest] = redacted.transformations;
  const transformations = [`redacted: ${first ?? 'no individual field was present'}`, ...rest];
  if (cutTo !== null) {
    transformations.push(cutSentence([...cutTo].sort(), cut.kept));
  }
  for (const sentence of transformations) {
    if (sentence.length > TRANSFORMATION_MAX) {
      throw new RedactionRefusedError('a transformation sentence is longer than 200 characters');
    }
  }
  return { bytes: redacted.bytes, transformations };
}

/**
 * A redacted pipe-delimited bulk or `indiv` excerpt. On every row whose `ENTITY_TP` is `IND` or
 * `CAN`, or whose original `MEMO_TEXT` passes the earmark test, NAME, CITY, STATE, ZIP_CODE,
 * EMPLOYER and OCCUPATION become fixture values, MEMO_TEXT is rebuilt, and TRAN_ID, SUB_ID and
 * IMAGE_NUM become `FIXTURE-<n>` (the same original always the same n); other rows are kept
 * unchanged. Throws RedactionRefusedError on a line of another field count, or when an original
 * name token of a replaced row would remain.
 */
export function redactFecLines(
  lines: readonly string[],
  fields: readonly string[],
): { lines: string[]; transformations: string[] } {
  const at = (name: string): number => fields.indexOf(name);
  const memoAt = at('MEMO_TEXT');
  const entityAt = at('ENTITY_TP');
  const nameAt = at('NAME');
  if (memoAt < 0 || entityAt < 0) {
    throw new RedactionRefusedError('the field list lacks MEMO_TEXT or ENTITY_TP');
  }
  const replacements: readonly [string, string][] = [
    ['NAME', FIXTURE_NAME],
    ['CITY', FIXTURE_CITY],
    ['STATE', FIXTURE_STATE],
    ['ZIP_CODE', FIXTURE_ZIP],
    ['EMPLOYER', FIXTURE_WORK],
    ['OCCUPATION', FIXTURE_WORK],
  ];
  const idColumns = ['TRAN_ID', 'SUB_ID', 'IMAGE_NUM'].map(at).filter((index) => index >= 0);
  const ids = new Map<string, number>();
  const nameTokens = new Set<string>();
  let rows = 0;
  let earmarks = 0;
  let emptied = 0;
  let idsReplaced = 0;
  const replaced = new Set<number>();
  const out = lines.map((line, lineAt) => {
    if (line === '') {
      return line;
    }
    const values = line.split('|');
    if (values.length !== fields.length) {
      throw new RedactionRefusedError('an excerpt line has another field count');
    }
    const entity = (values[entityAt] ?? '').trim();
    const earmark = isEarmarkText(values[memoAt] ?? null, null);
    if (entity !== 'IND' && entity !== 'CAN' && !earmark) {
      return line;
    }
    rows += 1;
    replaced.add(lineAt);
    // An individual's or candidate's NAME, and the words of an earmark memo, which can name the person.
    const named = [
      entity === 'IND' || entity === 'CAN' ? (values[nameAt] ?? '') : '',
      earmark ? (values[memoAt] ?? '') : '',
    ];
    for (const token of named.flatMap(tokensOf)) {
      if (!MEMO_WORDS.has(token)) {
        nameTokens.add(token);
      }
    }
    for (const [column, value] of replacements) {
      const index = at(column);
      if (index >= 0 && (values[index] ?? '') !== '') {
        values[index] = value;
      }
    }
    if (earmark) {
      earmarks += 1;
      values[memoAt] = EARMARK_FORM;
    } else if ((values[memoAt] ?? '') !== '') {
      emptied += 1;
      values[memoAt] = '';
    }
    for (const index of idColumns) {
      const value = values[index] ?? '';
      if (value === '') {
        continue;
      }
      let n = ids.get(value);
      if (n === undefined) {
        n = ids.size + 1;
        ids.set(value, n);
      }
      values[index] = `FIXTURE-${String(n)}`;
      idsReplaced += 1;
    }
    return values.join('|');
  });
  for (const token of FIXTURE_TOKENS) {
    nameTokens.delete(token);
  }
  out.forEach((line, lineAt) => {
    const values = line.split('|');
    values.forEach((value, index) => {
      // A kept committee row's NAME is a committee's name, a public fact.
      if (index === nameAt && !replaced.has(lineAt)) {
        return;
      }
      if (tokensOf(value).some((token) => nameTokens.has(token))) {
        throw new RedactionRefusedError('an individual name token is left in a kept field');
      }
    });
  });
  return {
    lines: out,
    transformations: [
      `redacted: replaced NAME, CITY, STATE, ZIP_CODE, EMPLOYER and OCCUPATION with fixture values on ${count(rows)} rows of individuals, candidates or earmarks`,
      `rebuilt MEMO_TEXT on those rows: ${count(earmarks)} as the earmark form, ${count(emptied)} emptied`,
      `replaced ${count(idsReplaced)} TRAN_ID, SUB_ID and IMAGE_NUM values on those rows with FIXTURE-<n>, numbered by first appearance`,
    ],
  };
}
