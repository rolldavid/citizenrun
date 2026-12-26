// A current holder's seat and term end on a roster page (`holder_seat`, `holder_term_end`): each
// value is tied to the one holder name of the same office ref that its quote names, and compared
// with the second passes' value for that holder (PIPE-second-pass). A value whose quote names no
// holder, or more than one, is counted and never placed by guess.
import { HOLDER_DETAIL_FIELDS } from '@citizenrun/ai';
import type { ExtractionField } from '@citizenrun/ai';
import { looksPersonal, nameKey, pageAddressLooksPersonal, parseName } from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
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

/** A run of letters, with the signs a name is written with. */
const NAME_WORD = /[\p{L}\p{M}'’.-]+/gu;
/** More words than a name has. */
const NAME_WORDS_MAX = 12;

/**
 * A quote naming the holder `name`, with no contact value in it (D-084): the quote as it is when it
 * holds no street address, post office box, phone number or email; otherwise the holder's name alone,
 * as the page writes it, since what stands beside a contact value may be a home that matches no
 * pattern. Null when the quote does not write the name as a whole.
 */
export function contactFreeQuote(quote: string, name: string): string | null {
  if (!looksPersonal(quote)) return quote;
  const words = [...quote.matchAll(NAME_WORD)];
  for (let size = 1; size <= Math.min(words.length, NAME_WORDS_MAX); size += 1) {
    for (let at = 0; at + size <= words.length; at += 1) {
      const last = words[at + size - 1];
      const part = quote.slice(words[at]?.index, (last?.index ?? 0) + (last?.[0].length ?? 0));
      if (!/\d/u.test(part) && namedHolder([name], part) !== null && !looksPersonal(part)) {
        return part;
      }
    }
  }
  return null;
}

/**
 * The proof of a holder's date with no contact value in it (D-084): without its quote when that holds
 * one, for the name alone states no date. The date, its page and its day stay; a proof without a quote
 * is `low` by its schema. Null when the page's address holds a contact value.
 */
export function contactFreeDateProof(proof: FieldMetaRow): FieldMetaRow | null {
  if (proof.source_url !== null && pageAddressLooksPersonal(proof.source_url)) return null;
  if (proof.quote === null || !looksPersonal(proof.quote)) return proof;
  return { ...proof, quote: null, confidence: 'low' };
}

// ---------------------------------------------------------------------------------------------
// Holder name cleaning and quote qualification for stage 6 extraction (`findings.ts`, `s06-extract.ts`).

const INVALID_HOLDER_WORD =
  /\b(?:vacant|vacancy|unfilled|open\s+(?:seat|position)|position\s+open|tbd|none|unknown|pending|n\/a|not\s+(?:applicable|available|listed|filled)|to\s+be\s+(?:determined|announced|filled)|former|past|previous|retired|resigned|deceased|candidate|nominee|elect|acting|interim|deputy|assistant|undersheriff|staff|student|ex[- ]?officio|non[- ]?voting)\b/iu;

const NOT_A_PERSON_PHRASE =
  /\b(?:city\s+council|town\s+council|village\s+board|town\s+board|township\s+board|county\s+board|school\s+board|board\s+of\s+(?:trustees|supervisors|commissioners|education|directors|alder(?:men|persons)|selectmen)|office\s+of|department\s+of|county\s+commission|planning\s+commission|city\s+clerk|township\s+clerk|village\s+clerk|county\s+clerk|township\s+supervisor|county\s+treasurer|city\s+treasurer|county\s+sheriff|county\s+executive|village\s+president|city\s+mayor|park\s+district|library\s+district|fire\s+district|water\s+district|prosecuting\s+attorney|district\s+attorney|public\s+works|no\s+candidate|seat\s+vacant)\b/iu;

const LEADING_HONORIFIC =
  /^(?:the\s+)?(?:hon(?:orable)?\.?|dr\.?|mr\.?|mrs\.?|ms\.?|mx\.?|miss|rev\.?|prof\.?)\s+/iu;

const LEADING_OFFICE_TITLE =
  /^(?:(?:(?:city|town|village|borough|township|county|parish|common|municipal|school|governing|board|council)\s+){0,2}(?:mayor(?:\s+pro[- ]?tem(?:pore)?)?|vice[- ]mayor|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)|commissioner|supervisor|trustee|director|board\s+member|select(?:man|woman|person)|clerk|treasurer|assessor|sheriff|auditor|coroner|recorder|controller|comptroller|(?:vice[- ])?president|(?:vice[- ]|co[- ])?chair(?:man|woman|person)?|judge|justice|magistrate|district\s+attorney|prosecuting\s+attorney|state'?s\s+attorney|executive))(?:\s*[:,-]\s*|\s+)/iu;

const TRAILING_ROLE_OR_SEAT =
  /^(?:(?:city|town|village|borough|township|county|parish|board|council|school\s+board)\s+)?(?:mayor(?:\s+pro[- ]?tem(?:pore)?)?|vice[- ]mayor|council[- ]?(?:member|man|woman|person|lor|or)|councilmember|alder(?:man|woman|person)|commissioner|supervisor|trustee|director|board\s+member|member|select(?:man|woman|person)|clerk|treasurer|assessor|sheriff|auditor|coroner|recorder|controller|comptroller|(?:vice[- ])?president|(?:vice[- ]|co[- ])?chair(?:man|woman|person)?|judge|justice|magistrate|executive|incumbent|at[- ]large|(?:district|dist\.?|ward|position|pos\.?|seat|place|precinct|pct\.?|zone|area|division|subdistrict|post|region|group)\s*(?:no\.?|#)?\s*[0-9a-z]{1,6}|(?:1st|2nd|3rd|4th|5th|6th|7th|8th|9th|10th)\s+(?:ward|district|precinct)|term\b.*|d|r|i|np|dem|rep|ind)$/iu;

const SAFE_SUFFIX_ONLY = /^(?:jr\.?|sr\.?|ii|iii|iv|v|vi)$/iu;
const LAST_FIRST_SAFE =
  /^([\p{Lu}][\p{L}'’.-]+(?:\s+[\p{L}'’.-]+)?),\s+([\p{Lu}][\p{L}'’.-]+(?:\s+[\p{L}'’.-]+)*)$/u;

function stripTrailingAnnotation(text: string): string {
  let out = text.trim();
  for (let i = 0; i < 3; i += 1) {
    const paren = /\s*\(([^()]+)\)\s*$/u.exec(out);
    if (paren?.[1] !== undefined && TRAILING_ROLE_OR_SEAT.test(paren[1].trim())) {
      out = out.slice(0, paren.index).trim();
      continue;
    }
    const sep = /\s*(?:,|[-–—]|[:|])\s+([^,|]+)$/u.exec(out);
    if (
      sep?.[1] !== undefined &&
      !SAFE_SUFFIX_ONLY.test(sep[1].trim()) &&
      TRAILING_ROLE_OR_SEAT.test(sep[1].trim())
    ) {
      out = out.slice(0, sep.index).trim();
      continue;
    }
    break;
  }
  return out;
}

/**
 * Normalises a stage 6 `holder_name` finding into a clean person name by stripping unambiguous
 * leading/trailing office titles and seat labels, or returns null when the text is a vacancy,
 * placeholder, staff/former label, personal data, single word or non-person phrase.
 */
export function cleanHolderName(raw: string): string | null {
  let text = raw.normalize('NFC').replace(/\s+/gu, ' ').trim();
  if (
    text === '' ||
    text.length > 120 ||
    looksPersonal(text) ||
    /^open$/iu.test(text) ||
    INVALID_HOLDER_WORD.test(text)
  ) {
    return null;
  }
  text = stripTrailingAnnotation(text);
  for (let i = 0; i < 3; i += 1) {
    const hon = LEADING_HONORIFIC.exec(text);
    if (hon !== null) {
      text = text.slice(hon[0].length).trim();
      continue;
    }
    const title = LEADING_OFFICE_TITLE.exec(text);
    if (title !== null) {
      const rest = text.slice(title[0].length).trim();
      if (rest !== '') {
        text = rest;
        continue;
      }
    }
    break;
  }
  text = stripTrailingAnnotation(text);
  if (text.includes(',')) {
    const commaIdx = text.indexOf(',');
    const after = text.slice(commaIdx + 1).trim();
    if (!SAFE_SUFFIX_ONLY.test(after)) {
      const lf = LAST_FIRST_SAFE.exec(text);
      if (lf?.[1] !== undefined && lf[2] !== undefined) {
        text = `${lf[2]} ${lf[1]}`.replace(/\s+/gu, ' ').trim();
      } else {
        return null;
      }
    }
  }
  if (
    text === '' ||
    text.length > 100 ||
    /\d/u.test(text) ||
    looksPersonal(text) ||
    /^open$/iu.test(text) ||
    INVALID_HOLDER_WORD.test(text) ||
    NOT_A_PERSON_PHRASE.test(text)
  ) {
    return null;
  }
  const wordTokens = text.split(' ').filter((w) => /\p{L}/u.test(w));
  if (wordTokens.length < 2 || wordTokens.length > 6) return null;
  const parsed = parseName(text, 'first_last');
  if (
    parsed.first === null ||
    parsed.last === null ||
    parsed.last.replace(/[^\p{L}]/gu, '').length < 2 ||
    nameKey(parsed.first, parsed.last) === null
  ) {
    return null;
  }
  return text;
}

const DISQUALIFIED_QUOTE_NON_CURRENT =
  /\b(?:former|past|previous|retired|resigned|deceased|candidate\s+for|running\s+for|nominee|outgoing)\b/iu;

const DISQUALIFIED_QUOTE_STAFF =
  /\b(?:deputy\s+(?:clerk|treasurer|supervisor|assessor|auditor|sheriff|mayor|director)|assistant\s+(?:clerk|treasurer|supervisor|city|county|township)|undersheriff|chief\s+deputy|city\s+manager|township\s+manager|village\s+manager|county\s+administrator|city\s+administrator|city\s+attorney|village\s+attorney|township\s+attorney|superintendent|administrative\s+assistant|executive\s+assistant|executive\s+director|recording\s+secretary|secretary\s+to\s+the\s+board|clerk\s+to\s+the\s+board|student\s+(?:member|representative|trustee)|non[- ]?voting|ex[- ]?officio)\b/iu;

const DISQUALIFIED_SINGLE_SEAT_PRO_TEM =
  /\b(?:mayor\s+pro[- ]?tem(?:pore)?|vice[- ]mayor|deputy[- ]mayor|acting\s+mayor|interim\s+mayor)\b/iu;

/**
 * True when the focused clause naming `name` in `quote` explicitly labels them as former/retired,
 * staff/subordinate/non-voting, or (on a mayor office) Mayor Pro Tem / Vice Mayor / Deputy Mayor.
 * Multi-member councils with an unsized placeholder (`seats: 1`, `officeTypeId: 'city-council'`)
 * keep Vice Mayors and Mayors Pro Tem because they hold a sitting council seat.
 */
export function isDisqualifiedHolderQuote(
  quote: string,
  name: string,
  seats: number | null,
  officeTypeId?: string | null,
): boolean {
  const needle = tightKey(name);
  if (needle === '') return false;
  const segments = quote
    .split(/[\n;|]+/u)
    .map((s) => s.trim())
    .filter(Boolean);
  const matching = segments.filter((seg) => hasWhole(tightKey(seg), needle));
  const focused =
    matching.length === 1 && (matching[0]?.length ?? 0) <= 160
      ? (matching[0] ?? '')
      : quote.length <= 160
        ? quote
        : '';
  if (focused === '') return false;
  if (DISQUALIFIED_QUOTE_NON_CURRENT.test(focused) || DISQUALIFIED_QUOTE_STAFF.test(focused)) {
    return true;
  }
  const mayorOffice =
    officeTypeId === undefined || officeTypeId === null || officeTypeId === 'mayor';
  if (seats === 1 && mayorOffice && DISQUALIFIED_SINGLE_SEAT_PRO_TEM.test(focused)) {
    return true;
  }
  return false;
}
