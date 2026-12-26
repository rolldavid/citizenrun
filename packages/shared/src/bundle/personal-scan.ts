import { SOURCE_URL_MAX, parseSafeUrl } from '../policy/links.ts';
import { EMAIL, looksPersonal } from './personal-data.ts';

// The personal-data scan of a full bundle's rows (D-084): the loader's gate and the bundle writer run
// this one function, so a row the writer sends is a row the gate passes. Every string is judged by
// `looksPersonal`, but for the address of an official page, which is judged for an email address and
// for a phone number written as one: a bare run of digits is the page's number. A field this file does
// not name is never judged loosely.

/** One string of a row that holds personal data: the field the gate names it by, and where it stands. */
export type PersonalHit = {
  readonly field: string;
  readonly path: readonly (string | number)[];
};

/** The files whose every string, nested ones included, is scanned (D-084, D-945). */
const WHOLE_FILES: ReadonlySet<string> = new Set([
  'finance_report_deadlines',
  'campaign_links',
  'legislative_committees',
  'committee_memberships',
  'office_pay_years', // a register's quote is scanned whole (D-084)
]);

/** The scanned name fields of the files of people (PIPE-loader-gates `personal_data`). */
const NAME_FIELDS: Readonly<Record<string, readonly string[]>> = {
  people: ['name', 'first_name', 'middle_name', 'last_name', 'suffix'],
  person_aliases: ['alias'],
  officeholders: ['seat_label'],
};

/** The files of which the names of the candidates are scanned, and nothing else. */
const CANDIDATE_FILES: ReadonlySet<string> = new Set(['results', 'elector_contests']);

/** The keys that hold the address of the page a value was read on. */
const PAGE_KEYS: ReadonlySet<string | number | undefined> = new Set([
  'source_url',
  'second_source_url',
  'calendar_source_url',
  'cash_source_url',
]);

/**
 * True for the address of an official page. Never one of a filing, of a photo, of a person's own site
 * or of a campaign's: those are judged as strictly as a name.
 */
function isOfficialPage(
  file: string,
  row: Readonly<Record<string, unknown>>,
  path: readonly (string | number)[],
): boolean {
  if (!WHOLE_FILES.has(file) && NAME_FIELDS[file] === undefined) {
    return false;
  }
  if (path.includes('photo') || row.source_kind === 'campaign_site') {
    return false;
  }
  return (
    PAGE_KEYS.has(path.at(-1)) ||
    (file === 'legislative_committees' && path.length === 1 && path[0] === 'website')
  );
}

/** The id of a document (a UUID): its digits are no phone number. */
const DOCUMENT_ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;

/** A dash other than the hyphen, escaped once or more. */
const ESCAPED_DASH = /%(?:25)*e2%(?:25)*80%(?:25)*9[0-5]/gi;
/** A no-break space, escaped once or more. */
const ESCAPED_SPACE = /%(?:25)*c2%(?:25)*a0/gi;
/** Any other sign, escaped once or more (`%40`, `%2540`). */
const ESCAPED_SIGN = /%(?:25)*([0-7][0-9a-f])/gi;

/** What may stand between the groups of a written phone number. */
const GAP = String.raw`[\s._~+(),:/\u2010-\u2015-]{1,3}`;
const NARROW_GAP = String.raw`[\s+()\u2010-\u2015-]{1,3}`;

/**
 * A phone number written as one in the address of a page: with a sign after its first three digits, or
 * after +1, or six digits and four in a field named for a phone. It stands apart from other digits, so a
 * date or a longer number is none (`2026-12-2512`, `123-456-78901`), and neither are two years or a
 * number and a year (`2022-2026`, `202022-2026`).
 */
const WRITTEN_PHONE = new RegExp(
  [
    String.raw`(?:(?<!\d)|\+1)[2-9]\d{2}${GAP}\d{3}${GAP}\d{4}(?!\d)`,
    String.raw`(?:(?<!\d)|\+1)[2-9]\d{2}${NARROW_GAP}\d{7}(?!\d)`,
    String.raw`(?:\+1|\b(?:tel|phone|fax|call|cell|mobile)[=:/]\(?)[2-9]\d{5}${NARROW_GAP}\d{4}(?!\d)`,
    String.raw`(?:\+1|(?<!\d)1${NARROW_GAP})[2-9]\d{9}(?!\d)`,
  ].join('|'),
  'i',
);

/**
 * True when the address of an official page holds an email address or a written phone number, read as a
 * browser shows it: what is escaped is unescaped first.
 */
export function pageAddressLooksPersonal(url: string): boolean {
  const read = url
    .replace(ESCAPED_DASH, '-')
    .replace(ESCAPED_SPACE, ' ')
    .replace(ESCAPED_SIGN, (_, code: string) => String.fromCharCode(Number.parseInt(code, 16)))
    .replace(DOCUMENT_ID, 'id');
  return EMAIL.test(read) || WRITTEN_PHONE.test(read);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Every string of `row`, a row of `file`, that holds a street address, a post office box, a phone
 * number or an email address, among those the file's scan reads; none for a file without one. Keys
 * are not scanned. `everyString` reads the files of people whole too, as the writer does.
 */
export function personalHits(
  file: string,
  row: Readonly<Record<string, unknown>>,
  { everyString = false }: { readonly everyString?: boolean } = {},
): PersonalHit[] {
  const hits: PersonalHit[] = [];
  const judge = (field: string, path: readonly (string | number)[], value: unknown): void => {
    if (typeof value === 'string') {
      const isPage =
        isOfficialPage(file, row, path) && parseSafeUrl(value, SOURCE_URL_MAX) !== null;
      if (isPage ? pageAddressLooksPersonal(value) : looksPersonal(value)) {
        hits.push({ field, path });
      }
    } else if (Array.isArray(value)) {
      (value as unknown[]).forEach((item, at) => {
        judge(field, [...path, at], item);
      });
    } else if (isRecord(value)) {
      for (const [key, inner] of Object.entries(value)) {
        judge(field, [...path, key], inner);
      }
    }
  };
  const names = NAME_FIELDS[file];
  if (file === 'filings') {
    for (const [field, value] of Object.entries(row)) {
      if (field === 'raw' && isRecord(value)) {
        for (const [inner, innerValue] of Object.entries(value)) {
          judge(`raw.${inner}`, [field, inner], innerValue);
        }
      } else {
        judge(field, [field], value);
      }
    }
  } else if (WHOLE_FILES.has(file) || (everyString && names !== undefined)) {
    for (const [field, value] of Object.entries(row)) {
      judge(field, [field], value);
    }
  } else if (names !== undefined) {
    for (const field of names) {
      judge(field, [field], row[field]);
    }
  } else if (CANDIDATE_FILES.has(file) && Array.isArray(row.candidates)) {
    (row.candidates as unknown[]).forEach((candidate, at) => {
      if (isRecord(candidate)) {
        judge('candidates.name', ['candidates', at, 'name'], candidate.name);
      }
    });
  }
  return hits;
}

/** The fields the loader's gate names for `row`: each once, and `candidates.name` once a candidate. */
export function personalFields(file: string, row: Readonly<Record<string, unknown>>): string[] {
  const found = new Map<string, string>();
  for (const { field, path } of personalHits(file, row)) {
    found.set(CANDIDATE_FILES.has(file) ? path.join('.') : field, field);
  }
  return [...found.values()];
}
