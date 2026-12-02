/**
 * Reading pass B's answer (PIPE-ai-label, `label_b`): the label lines of LABEL_B_INSTRUCTION, and the
 * forms the model has written in their place: a markdown table row, bold or labelled fields, a
 * bullet, a comma, pipe or slash separator, a run of one labelled field per line, and the cited
 * sentence running on after the fifth field. The form is forgiven; the values are not. Every value
 * must name an id of the rubric, a country code of the rubric or `none`, a pass B direction and
 * `clean` or `mixed`, and a line whose values are unknown, missing or ambiguous is rejected with
 * its reason, never guessed.
 */

export type LabelBVocabulary = {
  readonly issues: readonly string[];
  readonly families: readonly string[];
  readonly countries: readonly string[];
};

/** Why a line in the form of a label was not read. A rejection never carries the line's text. */
export const LABEL_B_REJECTIONS = [
  // Fewer than five fields, or a run of labelled lines that stops before the fifth.
  'field_count',
  // A labelled field in the wrong place.
  'field_label',
  // The issue field names more than one issue id.
  'issue',
  // The family field names no family of the rubric (a family without its issue prefix is read
  // only beside an issue id).
  'family',
  // The family field names more than one family of the rubric.
  'family_ambiguous',
  // The issue id is not the family's issue.
  'issue_mismatch',
  // Not one country code of the rubric, nor `none`.
  'country',
  // Not exactly `advances`, `reverses` or `none`.
  'direction',
  // Not exactly `clean` or `mixed`.
  'clean',
] as const;
export type LabelBRejection = (typeof LABEL_B_REJECTIONS)[number];

export type LabelBValues = {
  issue: string;
  family: string;
  country: string | null;
  direction: 'advances' | 'reverses' | 'none';
  clean: 'clean' | 'mixed';
};

type FieldName = 'issue' | 'family' | 'country' | 'direction' | 'clean';
const FIELD_ORDER: readonly FieldName[] = ['issue', 'family', 'country', 'direction', 'clean'];

const FIELD_LABEL =
  /^(issue|family|country|direction|clean(?:\s+or\s+|-or-|\s*\/\s*)mixed)\s*:\s*/i;
const BULLET = /^\s*(?:[-*+•]|\d{1,2}[.)])\s+/;
const TABLE_RULE = /^[\s|:-]*$/;
const DIRECTIONS: ReadonlySet<string> = new Set(['advances', 'reverses', 'none']);
const DIRECTION_WORDS: ReadonlySet<string> = new Set(['advances', 'reverses', 'none', 'unclear']);
const CLEAN = /^(clean|mixed)(?=$|[\s.:;,)])/i;
const CLEAN_AMBIGUOUS = /^\s*(?:or|and)\b|^\s*\//i;
const ID = /^[a-z0-9-]+(?:\.[a-z0-9-]+)?$/;

/** A line without its markdown: bold, italics and code marks, a bullet or number, a table's outer pipes. */
function plainLabelLine(line: string): string {
  let s = line.replace(/\*\*|__/g, '');
  s = s.replace(BULLET, '');
  s = s.replace(/[*`]/g, '').trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.trim();
}

function labelOf(field: string): { name: FieldName | null; value: string } {
  const match = FIELD_LABEL.exec(field.trim());
  if (match === null) return { name: null, value: field.trim() };
  const word = (match[1] ?? '').toLowerCase();
  const name: FieldName = word.startsWith('clean') ? 'clean' : (word as FieldName);
  return { name, value: field.trim().slice(match[0].length).trim() };
}

/** The first four fields and the rest (the fifth and any run-on text), by the earliest separator. */
function splitRecord(s: string): string[] {
  let separator: string | null = null;
  let at = Number.POSITIVE_INFINITY;
  for (const candidate of ['|', ',', '/']) {
    const index = s.indexOf(candidate);
    if (index !== -1 && index < at) {
      at = index;
      separator = candidate;
    }
  }
  if (separator === null) return [s];
  const fields: string[] = [];
  let rest = s;
  while (fields.length < 4) {
    const index = rest.indexOf(separator);
    if (index === -1) break;
    fields.push(rest.slice(0, index));
    rest = rest.slice(index + separator.length);
  }
  fields.push(rest);
  return fields.map((field) => field.trim());
}

function bareWord(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[.:;,]+$/, '');
}

/**
 * True when a line has the shape of a label: four or more table cells, or separated fields of
 * which the third or a later one is a direction word and a later one starts with clean or mixed.
 * Prose is not.
 */
function isRecordShaped(fields: readonly string[], s: string): boolean {
  if (fields.length < 4) return false;
  if ((s.match(/\|/g) ?? []).length >= 3) return true;
  const words = fields.map((field) => bareWord(labelOf(field).value));
  const direction = words.findIndex((word) => DIRECTION_WORDS.has(word));
  return direction >= 2 && words.slice(direction + 1).some((word) => CLEAN.test(word));
}

/** Lower-case id candidates of a field: the whole value, the part before a parenthesis, each parenthesis. */
function idCandidates(value: string): string[] {
  const out = [value];
  const open = value.indexOf('(');
  if (open !== -1) out.push(value.slice(0, open));
  for (const match of value.matchAll(/\(([^()]*)\)/g)) out.push(match[1] ?? '');
  return out.map(bareWord).filter((candidate) => candidate.length > 0);
}

function only<T>(values: Iterable<T>): { one: T } | { count: number } {
  const set = new Set(values);
  if (set.size === 1) return { one: [...set][0] as T };
  return { count: set.size };
}

/** The five values of a record, each checked against the rubric; a rejection names the first bad one. */
function readLabelBRecord(
  fields: readonly string[],
  v: LabelBVocabulary,
): LabelBValues | LabelBRejection {
  if (fields.length < 5) return 'field_count';
  const values: string[] = [];
  for (const [index, field] of fields.slice(0, 5).entries()) {
    const { name, value } = labelOf(field);
    if (name !== null && name !== FIELD_ORDER[index]) return 'field_label';
    values.push(value);
  }
  const [
    issueField = '',
    familyField = '',
    countryField = '',
    directionField = '',
    cleanField = '',
  ] = values;

  const issues = new Map(v.issues.map((issue) => [issue.toLowerCase(), issue]));
  const families = new Map(v.families.map((family) => [family.toLowerCase(), family]));
  const countries = new Map(v.countries.map((country) => [country.toLowerCase(), country]));

  const namedIssues = only(
    idCandidates(issueField).flatMap((candidate) => issues.get(candidate) ?? []),
  );
  if ('count' in namedIssues && namedIssues.count > 1) return 'issue';
  const namedIssue = 'one' in namedIssues ? namedIssues.one : null;

  const namedFamilies = only(
    idCandidates(familyField)
      .filter((candidate) => ID.test(candidate))
      .flatMap((candidate) => {
        const full = families.get(candidate);
        if (full !== undefined) return [full];
        // A family written without its issue prefix, read only beside a named issue id.
        const prefixed =
          namedIssue === null
            ? undefined
            : families.get(`${namedIssue.toLowerCase()}.${candidate}`);
        return prefixed === undefined ? [] : [prefixed];
      }),
  );
  if ('count' in namedFamilies) return namedFamilies.count === 0 ? 'family' : 'family_ambiguous';
  const family = namedFamilies.one;
  const familyIssue = family.slice(
    0,
    family.indexOf('.') === -1 ? family.length : family.indexOf('.'),
  );
  if (namedIssue !== null && namedIssue !== familyIssue) return 'issue_mismatch';
  // A full family id names its issue; an issue field that names no issue id (its display name)
  // adds nothing, and the issue is the family's.
  const issue = issues.get(familyIssue.toLowerCase());
  if (issue === undefined) return 'issue';

  const namedCountries = only(
    idCandidates(countryField).flatMap((candidate): (string | null)[] => {
      if (candidate === 'none') return [null];
      const code = countries.get(candidate);
      return code === undefined ? [] : [code];
    }),
  );
  if (!('one' in namedCountries)) return 'country';

  const direction = bareWord(directionField);
  if (!DIRECTIONS.has(direction)) return 'direction';

  const clean = CLEAN.exec(cleanField.trim());
  if (clean === null) return 'clean';
  if (CLEAN_AMBIGUOUS.test(cleanField.trim().slice(clean[0].length))) return 'clean';

  return {
    issue,
    family,
    country: namedCountries.one,
    direction: direction as LabelBValues['direction'],
    clean: (clean[1] ?? '').toLowerCase() as LabelBValues['clean'],
  };
}

export type LabelBUnit = {
  /** Offsets into the answer's running text: the record's first character and the end of its last line. */
  readonly start: number;
  readonly end: number;
  readonly read: LabelBValues | LabelBRejection;
};

/**
 * The label records of an answer's running text, in order: one per record-shaped line, or one per
 * run of labelled lines that starts with `Issue:` and has no separators. Header rows and table
 * rules are skipped; every other line is prose.
 */
export function labelBUnits(text: string, v: LabelBVocabulary): LabelBUnit[] {
  const lines: { start: number; end: number; plain: string }[] = [];
  let start = 0;
  for (const line of text.split('\n')) {
    lines.push({ start, end: start + line.length, plain: plainLabelLine(line) });
    start += line.length + 1;
  }
  const units: LabelBUnit[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line === undefined || line.plain.length === 0 || TABLE_RULE.test(line.plain)) continue;
    const fields = splitRecord(line.plain);
    if (isRecordShaped(fields, line.plain)) {
      const names = fields.slice(0, 2).map((field) => bareWord(field));
      if (names[0] === 'issue' && names[1] === 'family') continue;
      units.push({ start: line.start, end: line.end, read: readLabelBRecord(fields, v) });
      continue;
    }
    if (labelOf(line.plain).name !== 'issue') continue;
    // One labelled field per line: Issue, Family, Country, Direction, Clean or mixed, in order.
    const run: string[] = [line.plain];
    let last = line;
    while (run.length < 5) {
      const next = lines[i + run.length];
      if (next === undefined) break;
      const { name } = labelOf(next.plain);
      if (name === null) break;
      run.push(next.plain);
      last = next;
    }
    units.push({ start: line.start, end: last.end, read: readLabelBRecord(run, v) });
    i += run.length - 1;
  }
  return units;
}
