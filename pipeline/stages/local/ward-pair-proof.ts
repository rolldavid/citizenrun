// Page-proven dual-office ward pairing: fills the two single-seat offices of each ward on a
// two-per-ward city council ONLY when the official page itself proves the ward structure — every
// modeled ward appears on the page with exactly two distinct valid names, no extra ward appears,
// and no two structural readings of the page disagree.
import { load } from 'cheerio';
import { looksPersonal, nameKey } from '@citizenrun/shared';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { memberName } from '../../crawlers/parsers/bodies/index.ts';
import type { BodyMember } from '../../crawlers/parsers/bodies/index.ts';

type MemberName = BodyMember['name'];

export type DualWardOffice = {
  readonly slug: string;
  readonly seats: number;
  readonly label: string | null;
  readonly officeTypeId: string;
};

export type ProvenWardMember = {
  readonly ward: number;
  readonly name: MemberName;
  readonly nameKey: string;
  readonly termEnd: string | null;
  readonly termQuote: string | null;
  readonly expired: boolean;
  readonly quote: string;
};

export type WardPairProofResult =
  | {
      readonly kind: 'proven';
      readonly strategy: 'in_line' | 'before_ward' | 'after_ward' | 'under_heading';
      readonly wardCount: number;
      readonly members: readonly ProvenWardMember[];
    }
  | {
      readonly kind: 'ward_count_mismatch';
      readonly printedWardCount: number;
      readonly expectedWardCount: number;
    }
  | { readonly kind: 'conflict' }
  | { readonly kind: 'unproven' };

const ZERO_WIDTH_RE = /\u200B|\u200C|\u200D|\uFEFF|\u00AD/gu;

const PAST_OR_NON_GOVERNING_HEADING_RE =
  /\b(?:past|former|previous|prior|retired|archived?|historical|emerit(?:us|a)|library|planning|zoning|parks?\s+(?:and|&)\s+recreation|advisory|ethics|appeals?|adjustment|housing|museum)\b/iu;

const ORDINAL_WORD_TO_NUM: Readonly<Record<string, number>> = {
  first: 1,
  second: 2,
  third: 3,
  fourth: 4,
  fifth: 5,
  sixth: 6,
  seventh: 7,
  eighth: 8,
  ninth: 9,
  tenth: 10,
};

const CARDINAL_WORD_TO_NUM: Readonly<Record<string, number>> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

const ROMAN_TO_NUM: Readonly<Record<string, number>> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
  vii: 7,
  viii: 8,
  ix: 9,
  x: 10,
};

const WARD_AFTER_RE =
  /\bward\s*(?:#\s*)?(?:(\d{1,2})\b|(one|two|three|four|five|six|seven|eight|nine|ten)\b|(x|ix|viii|vii|vi|v|iv|iii|ii|i)\b)/iu;

const WARD_BEFORE_RE =
  /\b(?:(\d{1,2})(?:st|nd|rd|th)|(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth))\s+ward\b/iu;

const WARD_NOISE_RE =
  /\b(?:ward\s+map|map\s+of\s+wards?|ward\s+boundar(?:y|ies)|redistricting)\b/iu;

const LABEL_ONLY_LINE_RE = /^(?:title|position|office|role|name|member)\s*:?$/iu;

const SECTION_STOP_RE =
  /^(?:mayor|city\s+clerk|city\s+treasurer|clerk|treasurer|committee\s+assignments?|committees?|meetings?|ward\s+map|city\s+charter|previous\s+council|past\s+council|staff|administration|department|contact(?:\s+us)?|quick\s+links|our\s+community|city\s+hall)\b/iu;

const NON_NAME_WORDS_RE =
  /\b(?:mayor|clerk|treasurer|vacant|vacancy|unfilled|unknown|pending|interim|acting|appointed|former|previous|past|alderman|alderwoman|alderperson|aldermen|councilmember|councilman|councilwoman|council|ward|district|committee|committees|email|phone|call|fax|office|map|charter|meetings?|profile|view|click|about|contact|home|title|position|government|officials?|elected|current|city|village|town|hall|street|avenue|road|drive|lane|court|boulevard|illinois|term|expires?|expired|box|po\s+box|www|http|com|org|gov|net|community|links|adobe|reader)\b/iu;

const MONTH_NUM: Readonly<Record<string, string>> = {
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
};

const TERM_EXPLICIT_RE =
  /\bterm(?:\s+expires?|\s+ends?|\s+ending)?\s*:?\s*(?:(20\d{2})\s*[-–—]\s*(20\d{2})|(?:(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+)?(20\d{2}))\b/iu;

const TITLE_PREFIX_RE =
  /^(?:(?:city\s+)?(?:alder(?:man|woman|person|men)|council\s*(?:member|man|woman|person)|hon\.?)\s*[-–—:|]*\s*)+/iu;

const WARD_TOKEN_STRIP_RE =
  /(?:\(\s*(?:ward\s*(?:#\s*)?(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|x|ix|viii|vii|vi|v|iv|iii|ii|i)|(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+ward)\s*\)|\b(?:(?:city\s+)?(?:alder(?:man|woman|person|men)|council\s*(?:member|man|woman|person))\s*[-–—:,]*\s*)?(?:ward\s*(?:#\s*)?(?:\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|x|ix|viii|vii|vi|v|iv|iii|ii|i)|(?:\d{1,2}(?:st|nd|rd|th)|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth)\s+ward)\b)/giu;

function cleanLine(raw: string): string {
  return raw.replace(ZERO_WIDTH_RE, '').replace(/\s+/gu, ' ').trim();
}

function byString(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Extracts an integer ward number (1..20) from a text line, or null when absent/ambiguous. */
export function parseWardNumber(raw: string): number | null {
  const line = cleanLine(raw);
  if (line === '' || WARD_NOISE_RE.test(line)) return null;
  const found = new Set<number>();
  for (const m of line.matchAll(new RegExp(WARD_AFTER_RE.source, 'giu'))) {
    const n =
      m[1] !== undefined
        ? Number(m[1])
        : m[2] !== undefined
          ? CARDINAL_WORD_TO_NUM[m[2].toLowerCase()]
          : m[3] !== undefined
            ? ROMAN_TO_NUM[m[3].toLowerCase()]
            : undefined;
    if (n !== undefined && n >= 1 && n <= 20) found.add(n);
  }
  for (const m of line.matchAll(new RegExp(WARD_BEFORE_RE.source, 'giu'))) {
    const n =
      m[1] !== undefined
        ? Number(m[1])
        : m[2] !== undefined
          ? ORDINAL_WORD_TO_NUM[m[2].toLowerCase()]
          : undefined;
    if (n !== undefined && n >= 1 && n <= 20) found.add(n);
  }
  if (found.size !== 1) return null;
  return [...found][0] ?? null;
}

/**
 * Checks whether a body's modeled offices form a strict two-per-ward single-seat council
 * (`Ward 1`..`Ward N`, each with exactly 2 single-seat offices and no other offices).
 * Returns the map from ward number to its two sorted office slugs, or null otherwise.
 */
export function dualWardOfficeMap(
  bodyOffices: readonly DualWardOffice[],
): ReadonlyMap<number, readonly [string, string]> | null {
  if (bodyOffices.length < 4 || bodyOffices.length % 2 !== 0) return null;
  const byWard = new Map<number, string[]>();
  for (const office of bodyOffices) {
    if (office.seats !== 1 || office.label === null) return null;
    if (!/\bward\b/iu.test(office.label)) return null;
    const ward = parseWardNumber(office.label);
    if (ward === null) return null;
    const list = byWard.get(ward) ?? [];
    list.push(office.slug);
    byWard.set(ward, list);
  }
  const expectedCount = bodyOffices.length / 2;
  if (byWard.size !== expectedCount) return null;
  const result = new Map<number, readonly [string, string]>();
  for (let w = 1; w <= expectedCount; w += 1) {
    const slugs = byWard.get(w);
    if (slugs === undefined || slugs.length !== 2) return null;
    const sorted = [...slugs].sort(byString);
    const [a, b] = sorted;
    if (a === undefined || b === undefined) return null;
    result.set(w, [a, b]);
  }
  return result;
}

type ParsedTerm = {
  readonly termEnd: string;
  readonly termQuote: string;
  readonly expired: boolean;
};

function parseExplicitTerm(raw: string, today: string): ParsedTerm | null {
  const line = cleanLine(raw);
  const match = TERM_EXPLICIT_RE.exec(line);
  if (match === null) return null;
  const endYear = match[2] ?? match[4];
  if (endYear === undefined) return null;
  const monthToken = match[3]?.toLowerCase().replace(/\.$/u, '');
  const month = monthToken !== undefined ? MONTH_NUM[monthToken] : undefined;
  const termEnd = month !== undefined ? `${endYear}-${month}` : endYear;
  const todayYear = today.slice(0, 4);
  const todayYm = today.slice(0, 7);
  const expired = month !== undefined ? termEnd < todayYm : endYear < todayYear;
  const termQuote = cleanLine(match[0]);
  return { termEnd, termQuote, expired };
}

function parseCandidateName(raw: string): MemberName | null {
  const cleaned = cleanLine(raw)
    .replace(/\(\s*term[^)]*\)/giu, '')
    .replace(TITLE_PREFIX_RE, '')
    .replace(/^[-–—:|,\s]+|[-–—:|,\s]+$/gu, '')
    .trim();
  if (cleaned === '' || cleaned.length > 60) return null;
  if (/\d/u.test(cleaned) || looksPersonal(cleaned)) return null;
  if (NON_NAME_WORDS_RE.test(cleaned)) return null;
  const words = cleaned.split(/\s+/u);
  if (words.length < 2 || words.length > 4) return null;
  // Require capitalized name tokens (allow surname particles and initials).
  if (
    !words.every((w) =>
      /^(?:[A-Z][A-Za-z'’.-]*|(?:de|del|della|di|du|da|la|le|van|von|st\.?))$/u.test(
        w.replace(/,$/u, ''),
      ),
    )
  ) {
    return null;
  }
  // Reject "Last, First" order; only allow comma before generational suffix.
  if (cleaned.includes(',') && !/^[^,]+,\s*(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(cleaned)) {
    return null;
  }
  const parsed = memberName(cleaned);
  if (parsed === null || !parsed.name.first || !parsed.name.last) return null;
  if (nameKey(parsed.name.first, parsed.name.last) === null) return null;
  return parsed.name;
}

/** Extracts a leading person name from a cell that may be followed by an address/phone/term. */
function parseLeadingCellName(cell: string): MemberName | null {
  const cleaned = cleanLine(cell)
    .replace(/\(\s*term[^)]*\)/giu, '')
    .trim();
  if (cleaned === '') return null;
  const direct = parseCandidateName(cleaned);
  if (direct !== null) return direct;
  // Strip trailing street address / phone / email / term starting at the first digit or "Term".
  const prefix = cleaned
    .replace(/\b(?:term(?:\s+expires?)?|phone|email|tel)\b.*$/iu, '')
    .replace(/\s+\d.*$/u, '')
    .trim();
  if (prefix === '' || prefix === cleaned) return null;
  return parseCandidateName(prefix);
}

/** True when a line names a ward (optionally with alderman/council title) and contains no person name. */
function isWardMarkerOnlyLine(line: string): boolean {
  const stripped = cleanLine(line)
    .replace(/\|/gu, ' ')
    .replace(WARD_TOKEN_STRIP_RE, ' ')
    .replace(TITLE_PREFIX_RE, ' ')
    .replace(
      /\b(?:alder(?:man|woman|person|men)|council\s*(?:member|man|woman|person)|city|district|seat|office|of|the)\b/giu,
      ' ',
    )
    .replace(/[-–—:,()./\s]+/gu, ' ')
    .trim();
  return stripped === '';
}

/** True when a line is a pure ward heading (e.g. `1st Ward`, `Ward I | |`, `Ward 2`). */
function isPureWardHeading(line: string): boolean {
  const stripped = cleanLine(line)
    .replace(/\|/gu, ' ')
    .replace(WARD_TOKEN_STRIP_RE, ' ')
    .replace(/[-–—:,()./\s]+/gu, ' ')
    .trim();
  return stripped === '';
}

type RawSlot = {
  readonly ward: number;
  readonly name: MemberName;
  readonly key: string;
  readonly term: ParsedTerm | null;
};

type ReadingResult = {
  readonly strategy: 'in_line' | 'before_ward' | 'after_ward' | 'under_heading';
  readonly byWard: ReadonlyMap<number, readonly RawSlot[]>;
};

function addSlot(map: Map<number, RawSlot[]>, slot: RawSlot): void {
  const list = map.get(slot.ward) ?? [];
  if (list.some((existing) => existing.key === slot.key)) return;
  list.push(slot);
  map.set(slot.ward, list);
}

function readInLine(lines: readonly string[], today: string): ReadingResult {
  const byWard = new Map<number, RawSlot[]>();
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const ward = parseWardNumber(line);
    if (ward === null || isWardMarkerOnlyLine(line)) continue;
    const term = parseExplicitTerm(line, today);
    let candidate: MemberName | null = null;
    if (line.includes('|')) {
      const cells = line.split('|').map(cleanLine).filter(Boolean);
      for (const cell of cells) {
        if (parseWardNumber(cell) !== null && isWardMarkerOnlyLine(cell)) continue;
        const withoutWard = cleanLine(cell.replace(WARD_TOKEN_STRIP_RE, ' '));
        const parsed = parseLeadingCellName(withoutWard);
        if (parsed !== null) {
          candidate = parsed;
          break;
        }
      }
    } else {
      const withoutWard = cleanLine(line.replace(WARD_TOKEN_STRIP_RE, ' '));
      candidate = parseLeadingCellName(withoutWard);
    }
    if (candidate === null) continue;
    const key = nameKey(candidate.first, candidate.last);
    if (key === null) continue;
    const adjacentTerm =
      term ?? (i + 1 < lines.length ? parseExplicitTerm(lines[i + 1] ?? '', today) : null);
    addSlot(byWard, { ward, name: candidate, key, term: adjacentTerm });
  }
  return { strategy: 'in_line', byWard };
}

function readBeforeWard(lines: readonly string[], today: string): ReadingResult {
  const byWard = new Map<number, RawSlot[]>();
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const ward = parseWardNumber(line);
    if (ward === null || !isWardMarkerOnlyLine(line)) continue;
    let prevIdx = i - 1;
    if (prevIdx > 0 && LABEL_ONLY_LINE_RE.test(lines[prevIdx] ?? '')) {
      prevIdx -= 1;
    }
    const prevLine = lines[prevIdx] ?? '';
    const candidate = parseCandidateName(prevLine);
    if (candidate === null) continue;
    const key = nameKey(candidate.first, candidate.last);
    if (key === null) continue;
    const nextLine = lines[i + 1] ?? '';
    const term =
      parseExplicitTerm(prevLine, today) ??
      parseExplicitTerm(line, today) ??
      parseExplicitTerm(nextLine, today);
    addSlot(byWard, { ward, name: candidate, key, term });
  }
  return { strategy: 'before_ward', byWard };
}

function readAfterWard(lines: readonly string[], today: string): ReadingResult {
  const byWard = new Map<number, RawSlot[]>();
  for (let i = 0; i + 1 < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const ward = parseWardNumber(line);
    if (ward === null || !isWardMarkerOnlyLine(line)) continue;
    let nextIdx = i + 1;
    if (nextIdx + 1 < lines.length && LABEL_ONLY_LINE_RE.test(lines[nextIdx] ?? '')) {
      nextIdx += 1;
    }
    const nextLine = lines[nextIdx] ?? '';
    const candidate = parseCandidateName(nextLine);
    if (candidate === null) continue;
    const key = nameKey(candidate.first, candidate.last);
    if (key === null) continue;
    const afterNext = lines[nextIdx + 1] ?? '';
    const term =
      parseExplicitTerm(line, today) ??
      parseExplicitTerm(nextLine, today) ??
      parseExplicitTerm(afterNext, today);
    addSlot(byWard, { ward, name: candidate, key, term });
  }
  return { strategy: 'after_ward', byWard };
}

function readUnderHeading(lines: readonly string[], today: string): ReadingResult {
  const byWard = new Map<number, RawSlot[]>();
  const seenHeadings = new Set<number>();
  let currentWard: number | null = null;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const ward = parseWardNumber(line);
    if (ward !== null && isPureWardHeading(line)) {
      // A true section-heading layout lists each ward heading once before its pair; repeated
      // pure ward labels indicate per-card labels handled by readBeforeWard / readAfterWard.
      if (seenHeadings.has(ward)) {
        return { strategy: 'under_heading', byWard: new Map() };
      }
      seenHeadings.add(ward);
      currentWard = ward;
      continue;
    }
    if (currentWard === null) continue;
    if (SECTION_STOP_RE.test(line)) {
      currentWard = null;
      continue;
    }
    const firstCell = line.includes('|') ? cleanLine(line.split('|')[0] ?? '') : line;
    const candidate = parseCandidateName(firstCell);
    if (candidate === null) continue;
    const key = nameKey(candidate.first, candidate.last);
    if (key === null) continue;
    const nextLine = lines[i + 1] ?? '';
    const term =
      parseExplicitTerm(line, today) ??
      (parseCandidateName(nextLine) === null && parseWardNumber(nextLine) === null
        ? parseExplicitTerm(nextLine, today)
        : null);
    addSlot(byWard, { ward: currentWard, name: candidate, key, term });
  }
  return { strategy: 'under_heading', byWard };
}

function isSafeWardProofPage(html: string): boolean {
  const $ = load(html);
  const headings: string[] = [];
  const titleText = cleanLine($('title').first().text());
  if (titleText !== '') headings.push(titleText);
  $('h1, h2').each((_, el) => {
    const node = $(el);
    if (
      node.closest('nav,header,footer,aside,[role=navigation],[hidden],[aria-hidden="true"]')
        .length > 0
    ) {
      return;
    }
    const hText = cleanLine(node.text());
    if (hText !== '') headings.push(hText);
  });
  return !headings.some((h) => PAST_OR_NON_GOVERNING_HEADING_RE.test(h));
}

function isCompleteForWards(
  byWard: ReadonlyMap<number, readonly RawSlot[]>,
  expectedWardCount: number,
): boolean {
  if (byWard.size !== expectedWardCount) return false;
  const globalKeys = new Set<string>();
  for (let w = 1; w <= expectedWardCount; w += 1) {
    const slots = byWard.get(w);
    if (slots === undefined || slots.length !== 2) return false;
    for (const slot of slots) {
      if (globalKeys.has(slot.key)) return false;
      globalKeys.add(slot.key);
    }
  }
  return true;
}

function isCompleteAnyWardCount(byWard: ReadonlyMap<number, readonly RawSlot[]>): number | null {
  if (byWard.size < 2) return null;
  const globalKeys = new Set<string>();
  for (let w = 1; w <= byWard.size; w += 1) {
    const slots = byWard.get(w);
    if (slots === undefined || slots.length !== 2) return null;
    for (const slot of slots) {
      if (globalKeys.has(slot.key)) return null;
      globalKeys.add(slot.key);
    }
  }
  return byWard.size;
}

function signatureOf(byWard: ReadonlyMap<number, readonly RawSlot[]>): string {
  return [...byWard.entries()]
    .sort(([a], [b]) => a - b)
    .map(
      ([ward, slots]) =>
        `${String(ward)}:${slots
          .map((s) => s.key)
          .sort(byString)
          .join(',')}`,
    )
    .join(';');
}

/**
 * Attempts to prove a two-per-ward city council roster directly from an official page's HTML.
 * Runs four structural readings (in-line, name before ward, name after ward, under ward heading);
 * succeeds ONLY when every ward `1..expectedWardCount` has exactly two distinct valid names, no
 * extra ward appears, and all complete readings agree.
 */
export function proveDualWardRosterPage(input: {
  readonly html: string;
  readonly expectedWardCount: number;
  readonly today: string;
}): WardPairProofResult {
  if (input.expectedWardCount < 2 || !isSafeWardProofPage(input.html)) {
    return { kind: 'unproven' };
  }
  const rawLines = extractHtmlText(input.html)
    .split('\n')
    .map(cleanLine)
    .filter((l) => l !== '');
  if (rawLines.length === 0) return { kind: 'unproven' };

  const readings: readonly ReadingResult[] = [
    readInLine(rawLines, input.today),
    readBeforeWard(rawLines, input.today),
    readAfterWard(rawLines, input.today),
    readUnderHeading(rawLines, input.today),
  ];

  const complete = readings.filter((r) => isCompleteForWards(r.byWard, input.expectedWardCount));
  if (complete.length === 0) {
    const otherCounts = new Set<number>();
    for (const r of readings) {
      const count = isCompleteAnyWardCount(r.byWard);
      if (count !== null && count !== input.expectedWardCount) otherCounts.add(count);
    }
    if (otherCounts.size === 1) {
      const [printedWardCount] = [...otherCounts];
      if (printedWardCount !== undefined) {
        return {
          kind: 'ward_count_mismatch',
          printedWardCount,
          expectedWardCount: input.expectedWardCount,
        };
      }
    }
    return { kind: 'unproven' };
  }

  const signatures = new Set(complete.map((r) => signatureOf(r.byWard)));
  if (signatures.size > 1) {
    return { kind: 'conflict' };
  }

  const [chosen] = complete;
  if (chosen === undefined) return { kind: 'unproven' };
  const members: ProvenWardMember[] = [];
  for (let w = 1; w <= input.expectedWardCount; w += 1) {
    const slots = chosen.byWard.get(w) ?? [];
    for (const slot of slots) {
      const baseQuote = `Ward ${String(w)}: ${slot.name.full}`;
      const quote = slot.term !== null ? `${baseQuote} (${slot.term.termQuote})` : baseQuote;
      if (looksPersonal(quote)) return { kind: 'unproven' };
      members.push({
        ward: w,
        name: slot.name,
        nameKey: slot.key,
        termEnd: slot.term?.termEnd ?? null,
        termQuote: slot.term?.termQuote ?? null,
        expired: slot.term?.expired ?? false,
        quote,
      });
    }
  }

  return {
    kind: 'proven',
    strategy: chosen.strategy,
    wardCount: input.expectedWardCount,
    members,
  };
}

/**
 * Deterministically assigns the current proven members of one ward onto its two sorted office
 * slugs (`[slugA, slugB]`), keeping any already-sitting member on their existing office slug and
 * ordering any remaining members by canonical `nameKey`.
 */
export function assignDualWardPair(input: {
  readonly slugs: readonly [string, string];
  readonly members: readonly ProvenWardMember[];
  readonly existingHolderKeysByOffice?: ReadonlyMap<string, string>;
}): readonly { readonly slug: string; readonly member: ProvenWardMember }[] {
  const current = input.members.filter((m) => !m.expired);
  if (current.length === 0 || current.length > 2) return [];
  const [slugA, slugB] = input.slugs;
  const existingA = input.existingHolderKeysByOffice?.get(slugA);
  const existingB = input.existingHolderKeysByOffice?.get(slugB);

  const sorted = [...current].sort((a, b) => byString(a.nameKey, b.nameKey));
  if (sorted.length === 1) {
    const [only] = sorted;
    if (only === undefined) return [];
    if (existingB !== undefined && existingB === only.nameKey && existingA !== only.nameKey) {
      return [{ slug: slugB, member: only }];
    }
    return [{ slug: slugA, member: only }];
  }

  const [m0, m1] = sorted;
  if (m0 === undefined || m1 === undefined) return [];
  if (
    (existingA !== undefined && existingA === m1.nameKey && existingB !== m1.nameKey) ||
    (existingB !== undefined && existingB === m0.nameKey && existingA !== m0.nameKey)
  ) {
    return [
      { slug: slugA, member: m1 },
      { slug: slugB, member: m0 },
    ];
  }
  return [
    { slug: slugA, member: m0 },
    { slug: slugB, member: m1 },
  ];
}
