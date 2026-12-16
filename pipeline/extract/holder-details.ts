// A current holder's seat and term end on a roster page (`holder_seat`, `holder_term_end`): each
// value is tied to the one holder name of the same office ref that its quote names, and compared
// with the second passes' value for that holder (PIPE-second-pass). A value whose quote names no
// holder, or more than one, is counted and never placed by guess.
import { HOLDER_DETAIL_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { EMAIL, PHONE, PO_BOX, STREET_ADDRESS, looksPersonal } from '@citizenrun/shared';
import type { FindingsFile } from './findings-file.ts';
import { tightKey } from './grounding.ts';
import type { LocalFindingsFile } from './local-findings-file.ts';
import type { HolderRow } from './stage6-files.ts';

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

/** True when `needle` occurs in `haystack` with no letter or digit right before or after it. */
function hasWhole(haystack: string, needle: string): boolean {
  let from = haystack.indexOf(needle);
  while (from !== -1) {
    const before = from === 0 ? '' : haystack.charAt(from - 1);
    const after = haystack.charAt(from + needle.length);
    if (!LETTER_OR_DIGIT.test(before) && !LETTER_OR_DIGIT.test(after)) {
      return true;
    }
    from = haystack.indexOf(needle, from + 1);
  }
  return false;
}

/** The key a holder is known by on one page: the tight key of the name. */
export function holderKey(name: string): string {
  return tightKey(name);
}

/**
 * The key of the one holder among `names` whose name the quote states as a whole (names with the
 * same key count once); null when it states none of them or more than one.
 */
export function namedHolder(names: Iterable<string>, quote: string): string | null {
  const text = tightKey(quote);
  let found: string | null = null;
  for (const key of new Set([...names].map(holderKey))) {
    if (key === '' || !hasWhole(text, key)) continue;
    if (found !== null) return null;
    found = key;
  }
  return found;
}

export type HolderDetail = { readonly value: string; readonly quote: string };
export type HolderDetails = {
  readonly seat: HolderDetail | null;
  readonly termEnd: HolderDetail | null;
};

/** By ref id, then by holder key. */
export type HolderDetailsByRef = ReadonlyMap<string, ReadonlyMap<string, HolderDetails>>;

function bump(counts: Record<string, number>, name: string): void {
  counts[name] = (counts[name] ?? 0) + 1;
}

/** The holder names of each ref id of a pass A file. */
function namesByRef(a: FindingsFile): ReadonlyMap<string, readonly string[]> {
  const names = new Map<string, string[]>();
  for (const finding of a.findings) {
    if (finding.field !== 'holder_name' || typeof finding.value !== 'string') continue;
    const list = names.get(finding.ref);
    if (list === undefined) names.set(finding.ref, [finding.value]);
    else list.push(finding.value);
  }
  return names;
}

function slot(ref: string, holder: string, field: ExtractionField): string {
  return JSON.stringify([ref, holder, field]);
}

type Slot = {
  readonly ref: string;
  readonly holder: string;
  readonly field: ExtractionField;
  readonly items: HolderDetail[];
};

/**
 * The seat and term end of each holder of one unit, from its pass A file and its second passes
 * (pass B and the local model). A value is kept when its quote names exactly one of the ref's
 * holder names, the page gives that holder one value for the field, and no second pass gives that
 * holder a different one; anything else is counted (`holder_detail_unlinked`,
 * `holder_detail_ambiguous`, `holder_detail_pass_disagree`) and dropped.
 */
export function holderDetails(
  a: FindingsFile,
  seconds: readonly (FindingsFile | LocalFindingsFile | undefined)[],
  counts: Record<string, number>,
): HolderDetailsByRef {
  const names = namesByRef(a);
  const refIdByKey = new Map(a.refs.map((ref) => [ref.key, ref.ref]));
  const first = new Map<string, Slot>();
  for (const finding of a.findings) {
    if (!HOLDER_DETAIL_FIELDS.has(finding.field) || typeof finding.value !== 'string') continue;
    const holder = namedHolder(names.get(finding.ref) ?? [], finding.quote);
    if (holder === null) {
      bump(counts, 'holder_detail_unlinked');
      continue;
    }
    const key = slot(finding.ref, holder, finding.field);
    const item = { value: finding.value, quote: finding.quote };
    const known = first.get(key);
    if (known === undefined) {
      first.set(key, { ref: finding.ref, holder, field: finding.field, items: [item] });
    } else {
      known.items.push(item);
    }
  }

  // The second passes' values per slot, tied to pass A's names through the ref's key.
  const second = new Map<string, Set<string>>();
  for (const file of seconds) {
    if (file?.status !== 'ok') continue;
    const keyOf = new Map(file.refs.map((ref) => [ref.ref, ref.key]));
    for (const finding of file.findings) {
      if (!HOLDER_DETAIL_FIELDS.has(finding.field) || typeof finding.value !== 'string') continue;
      const refId = refIdByKey.get(keyOf.get(finding.ref) ?? '');
      if (refId === undefined) continue;
      const holder = namedHolder(names.get(refId) ?? [], finding.quote);
      if (holder === null) continue;
      const key = slot(refId, holder, finding.field);
      const set = second.get(key) ?? new Set<string>();
      set.add(finding.value);
      second.set(key, set);
    }
  }

  type Found = { seat: HolderDetail | null; termEnd: HolderDetail | null };
  const byRef = new Map<string, Map<string, Found>>();
  for (const [key, { ref, holder, field, items }] of first) {
    const values = new Set(items.map((item) => item.value));
    const item = items[0];
    if (values.size > 1 || item === undefined) {
      bump(counts, 'holder_detail_ambiguous');
      continue;
    }
    const others = second.get(key);
    if (others !== undefined && (others.size > 1 || !others.has(item.value))) {
      bump(counts, 'holder_detail_pass_disagree');
      continue;
    }
    const holders = byRef.get(ref) ?? new Map<string, Found>();
    byRef.set(ref, holders);
    const details = holders.get(holder) ?? { seat: null, termEnd: null };
    holders.set(holder, details);
    if (field === 'holder_seat') details.seat = item;
    else details.termEnd = item;
  }
  return byRef;
}

/** A holder row's seat and term end columns: only those the page states, with their quotes. */
export type HolderDetailColumns = Pick<
  HolderRow,
  'seat_label' | 'seat_quote' | 'term_end' | 'term_end_quote'
>;

/** The columns of the holder `name` of ref `refId`; empty when the page states neither. */
export function holderDetailColumns(
  details: HolderDetailsByRef,
  refId: string,
  name: string,
): HolderDetailColumns {
  const found = details.get(refId)?.get(holderKey(name));
  return {
    ...(found?.seat ? { seat_label: found.seat.value, seat_quote: found.seat.quote } : {}),
    ...(found?.termEnd
      ? { term_end: found.termEnd.value, term_end_quote: found.termEnd.quote }
      : {}),
  };
}

/**
 * The `officeholders.term_end` value of a holder row's term end: a whole date as it is; a year and
 * month leaves the column null, since its day is not stated (its year still anchors the seat's
 * cycle).
 */
export function termEndDate(termEnd: string): string | null {
  return termEnd.length === 10 ? termEnd : null;
}

const CONTACT_PATTERNS = [STREET_ADDRESS, PO_BOX, PHONE, EMAIL] as const;
/** Separators and spaces left at the end of a quote cut before a contact value. */
const TRAILING_SEPARATORS = /[\s,;:|/()[\]–—•·-]+$/u;

/**
 * A quote naming the holder `name`, with no contact value in it (D-084): the quote as it is when it
 * holds no street address, post office box, phone number or email; otherwise its part before the
 * first one, when that part still names the holder as a whole. Null when no such part is left. The
 * part is cut from the quote, so it is still the page's own words.
 */
export function contactFreeQuote(quote: string, name: string): string | null {
  if (!looksPersonal(quote)) return quote;
  const first = Math.min(
    ...CONTACT_PATTERNS.map((pattern) => pattern.exec(quote)?.index ?? quote.length),
  );
  const head = quote.slice(0, first).replace(TRAILING_SEPARATORS, '');
  return head !== '' && !looksPersonal(head) && namedHolder([name], head) !== null ? head : null;
}
