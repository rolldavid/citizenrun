// Missouri special-district board roster parser & numbered subdistrict reconciliation
// (`mo-special-districts`): covers resident-voter Missouri Public Water Supply Districts (RSMo
// ch. 247, 5 numbered subdistricts), Fire Protection Districts (RSMo ch. 321), and Ambulance
// Districts (RSMo ch. 190).
//
// Correctness guards:
// - Preserves cell boundaries so left-hand staff columns (Callaway PWSD #1), placeholder rows
//   (Franklin / Ste. Genevieve / McDonald #2), clerks, treasurers, advisory/engineering directors,
//   and biography predecessors (Boone Consolidated) are never promoted as current directors.
// - Never clocks a role from a site banner year or WordPress upload folder path (`2022/09/...`).
// - Supports signatory-motion capacity override (Central Taney Fire 5 directors overriding 3-seat
//   boilerplate) and month-specific staggered terms (St. Charles Ambulance Districts 1-6).
// - Enforces merger identity guards (Audrain consolidated PWSD never inherits predecessor holders;
//   rejects first-name-only rows), cross-county host conflict blocks (Vernon #2 census:202084
//   blocked from St. Charles #2 host waterdistrict2.com), and owner-only holds (Camden #5).
// - Distinguishes subdistrict filing dispositions: 1 valid filer (unopposed under §247.180),
//   0 valid filers (vacancy under §247.060), 2+ filers (ballot contest), and missing list
//   (`unknown`, NEVER inferred as zero).
// - Separates RSMo 247.180 election day (first Tuesday after first Monday in April) from
//   RSMo 247.060.4 term start (first Tuesday in April): April 1 vs April 8 in 2025 & 2031,
//   April 6 & April 6 in 2027.
import { load } from 'cheerio';
import { looksPersonal } from '@citizenrun/shared';
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  isExplicitVacancyText,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['mo-special-districts'] as const;

export const MO_SPECIAL_DISTRICTS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'MO',
  name: 'Missouri Special District Direct Board Rosters',
  publisher: 'Missouri Public Water Supply, Fire Protection, and Ambulance Districts',
  url: 'https://www.sccad.com/about/command-structure/board-of-directors/',
  hosts: [
    'www.sccad.com',
    'centraltaneycountyfire.org',
    'krakowwater.com',
    'ccwd1.com',
    'consolidatedwater.com',
    'www.waterdistrict2.com',
    'www.daviess2.com',
    'www.pwsd5water.com',
  ],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'no_terms_found',
    url: null,
    sentence: null,
    readOn: '2026-12-30',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'seat',
    'holder',
    'role',
    'termEnd',
    'bodySize',
    'selection',
    'asOf',
  ],
  notes:
    'Resident-voter Missouri PWSD (5 numbered subdistricts under RSMo 247.040), Fire Protection, and Ambulance District board roster parser with cell-boundary preservation, merger guards, cross-county host conflict blocking, and subdistrict disposition rules.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();

const MO_NON_DIRECTOR_ROLE_RE =
  /\b(?:executive\s+director|engineering\s+director|advisory\s+director|advisory\s+member|non[- ]?elected\s+secretary|district\s+clerk|water\s+district\s+clerk|office\s+manager|general\s+manager|system\s+operator|operator|attorney|legal\s+counsel|bookkeeper|billing|customer\s+service|staff|superintendent|fire\s+chief|chief|administrator)\b/iu;

const MO_PLACEHOLDER_ROW_RE =
  /^(?:tbd|tba|coming\s+soon|placeholder|sample\s+director|board\s+member\s+\d+|director\s+name|name\s+here)$/iu;

const SUBDISTRICT_NUM_RE =
  /\b(?:sub-?district|district|dist\.?|zone|division|position|seat)\s*(?:#|no\.?\s*)?(0*[1-6]|i{1,3}|iv|vi?)\b/iu;

const ROMAN_TO_INT: Readonly<Record<string, number>> = {
  i: 1,
  ii: 2,
  iii: 3,
  iv: 4,
  v: 5,
  vi: 6,
};

/** Known cross-county host conflict blocks: `censusUnitKey -> blockedHost` (Vernon #2 vs St. Charles #2). */
export const MO_BLOCKED_UNIT_HOST_JOINS: Readonly<Record<string, readonly string[]>> =
  Object.freeze({
    'census:202084': ['waterdistrict2.com', 'www.waterdistrict2.com'],
  });

/** Missouri PWSDs held under landowner/developer electorate rules (never admitted while on hold). */
export const MO_HELD_OWNER_DISTRICT_HOSTS: ReadonlySet<string> = new Set([
  'pwsd5camdencountymo.com',
]);

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True when `unitKey` is blocked from joining `sourceUrl`'s host due to a cross-county host conflict. */
export function isMoBlockedHostJoin(
  unitKey: string | null | undefined,
  sourceUrl: string,
): boolean {
  if (!URL.canParse(sourceUrl)) return false;
  const host = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./u, '');
  if (MO_HELD_OWNER_DISTRICT_HOSTS.has(host)) return true;
  if (unitKey === null || unitKey === undefined) return false;
  const blocked = MO_BLOCKED_UNIT_HOST_JOINS[unitKey];
  if (blocked === undefined) return false;
  return blocked.some((h) => h.replace(/^www\./u, '') === host);
}

/**
 * Extracts a Missouri PWSD/Ambulance subdistrict number (`Subdistrict 1`..`Subdistrict 6`,
 * handling Arabic numerals and Roman numerals I..VI).
 */
export function parseMoSubdistrictLabel(raw: string): string | null {
  const m = SUBDISTRICT_NUM_RE.exec(words(raw));
  if (m?.[1] === undefined) return null;
  const token = m[1].toLowerCase();
  const num = ROMAN_TO_INT[token] ?? Number(token);
  if (!Number.isInteger(num) || num < 1 || num > 6) return null;
  return `Subdistrict ${String(num)}`;
}

/**
 * Rejects date arithmetic on WordPress upload path segments (`/wp-content/uploads/YYYY/MM/...`):
 * returns null for folder dates so callers only accept printed dates inside the document.
 */
export function extractPrintedMoDocumentDate(
  printedText: string,
  sourceUrl?: string,
): string | null {
  // Explicitly ignore WordPress upload folder path dates (`/wp-content/uploads/YYYY/MM/`);
  // only verify `sourceUrl` is parseable if supplied and read dates strictly from `printedText`.
  if (sourceUrl !== undefined && !URL.canParse(sourceUrl)) return null;
  const iso = /\b(20\d{2}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01]))\b/u.exec(printedText);
  if (iso?.[1] !== undefined) return iso[1];
  const monthNames: Readonly<Record<string, string>> = {
    january: '01',
    february: '02',
    march: '03',
    april: '04',
    may: '05',
    june: '06',
    july: '07',
    august: '08',
    september: '09',
    october: '10',
    november: '11',
    december: '12',
  };
  const named =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december)\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      printedText,
    );
  if (named?.[1] && named[2] && named[3]) {
    const mm = monthNames[named[1].toLowerCase()];
    if (mm !== undefined) {
      return `${named[3]}-${mm}-${named[2].padStart(2, '0')}`;
    }
  }
  return null;
}

/**
 * Computes both RSMo 247.180 election day (first Tuesday after the first Monday in April) and
 * RSMo 247.060.4 term start (first Tuesday in April) for `year`.
 * Regression check:
 * - 2025: term start `2025-04-01`, election day `2025-04-08` (distinct!)
 * - 2027: term start `2027-04-06`, election day `2027-04-06` (same day)
 * - 2031: term start `2031-04-01`, election day `2031-04-08` (distinct!)
 */
export function moPwsdAprilElectionAndTermStart(year: number): {
  readonly electionDay: string;
  readonly statutoryTermStart: string;
  readonly datesDiffer: boolean;
} {
  const apr1Dow = new Date(Date.UTC(year, 3, 1)).getUTCDay();
  const firstMonday = apr1Dow === 1 ? 1 : 1 + ((8 - apr1Dow) % 7);
  const electionTuesday = firstMonday + 1;
  const firstTuesday = 1 + ((2 - apr1Dow + 7) % 7);
  const electionDay = `${String(year)}-04-${String(electionTuesday).padStart(2, '0')}`;
  const statutoryTermStart = `${String(year)}-04-${String(firstTuesday).padStart(2, '0')}`;
  return {
    electionDay,
    statutoryTermStart,
    datesDiffer: electionDay !== statutoryTermStart,
  };
}

export type MoSubdistrictDispositionInput = {
  readonly subdistrict: number;
  /** True ONLY when an authoritative complete filing list or clerk disposition was directly read. */
  readonly authoritativeListRead: boolean;
  /** Count of valid filers after final disposition (null when no authoritative list was read). */
  readonly validFilerCount: number | null;
};

export type MoSubdistrictDisposition = {
  readonly subdistrict: number;
  readonly outcome:
    | 'unopposed_assumed_elected'
    | 'vacant_appointment_required'
    | 'contested_ballot'
    | 'unknown_missing_list';
  readonly statute: 'RSMo 247.180' | 'RSMo 247.060' | null;
};

/**
 * Evaluates a Missouri PWSD subdistrict's candidate filing disposition under RSMo 247.180 & 247.060:
 * - Missing/silent list -> `'unknown_missing_list'` (NEVER inferred as zero candidates!).
 * - Authoritative 1 valid filer -> `'unopposed_assumed_elected'` (RSMo 247.180).
 * - Authoritative 0 valid filers -> `'vacant_appointment_required'` (RSMo 247.060).
 * - Authoritative 2+ valid filers -> `'contested_ballot'` (RSMo 247.180).
 */
export function classifyMoSubdistrictDisposition(
  input: MoSubdistrictDispositionInput,
): MoSubdistrictDisposition {
  if (!input.authoritativeListRead || input.validFilerCount === null) {
    return {
      subdistrict: input.subdistrict,
      outcome: 'unknown_missing_list',
      statute: null,
    };
  }
  if (input.validFilerCount === 0) {
    return {
      subdistrict: input.subdistrict,
      outcome: 'vacant_appointment_required',
      statute: 'RSMo 247.060',
    };
  }
  if (input.validFilerCount === 1) {
    return {
      subdistrict: input.subdistrict,
      outcome: 'unopposed_assumed_elected',
      statute: 'RSMo 247.180',
    };
  }
  return {
    subdistrict: input.subdistrict,
    outcome: 'contested_ballot',
    statute: 'RSMo 247.180',
  };
}

export type MoMergerGuardResult = {
  readonly successorName: string;
  readonly predecessorKeys: readonly string[];
  readonly mergerEffectiveDate: string | null;
  /** Never backfill a successor board roster from predecessor names by title/name alone. */
  readonly inheritPredecessorHolders: false;
  readonly holdMergerDateUntilFinalOrder: boolean;
};

/** Enforces legal-entity merger guard (e.g. Audrain Consolidated PWSD #1 from census:186278 & 129700). */
export function buildMoMergerGuard(input: {
  readonly successorName: string;
  readonly predecessorKeys: readonly string[];
  readonly finalOrderEffectiveDate: string | null;
}): MoMergerGuardResult {
  return {
    successorName: words(input.successorName),
    predecessorKeys: [...input.predecessorKeys].sort(byteOrder),
    mergerEffectiveDate: input.finalOrderEffectiveDate,
    inheritPredecessorHolders: false,
    holdMergerDateUntilFinalOrder: input.finalOrderEffectiveDate === null,
  };
}

export type MoSignatoryCapacityProof = {
  readonly boilerplateSeatCount: number | null;
  readonly signatoryDirectorCount: number;
  readonly minutesDate: string;
};

/**
 * Resolves verified board capacity when an organizational signatory motion (e.g. Central Taney
 * County Fire April 14, 2025 minutes authorizing 5 directors) overrides generic 3-member copy.
 */
export function resolveMoCapacityWithSignatoryProof(proof: MoSignatoryCapacityProof): {
  readonly verifiedSeats: number;
  readonly overridesBoilerplate: boolean;
} {
  return {
    verifiedSeats: proof.signatoryDirectorCount,
    overridesBoilerplate:
      proof.boilerplateSeatCount !== null &&
      proof.signatoryDirectorCount !== proof.boilerplateSeatCount,
  };
}

const MONTH_YEAR_TERM_RE =
  /\b(?:term\s+(?:ends?|expires?)[:\s]*|through\s+)?(january|february|march|april|may|june|july|august|september|october|november|december)\s+(20\d{2})\b/iu;
const YEAR_RANGE_END_RE = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u;
const TERM_EXPIRES_YEAR_RE = /\b(?:term\s+(?:ends?|expires?)|expires?)\s*[:\s]*\s*(20\d{2})\b/iu;
const SERVICE_SINCE_RE = /\b(?:serving\s+since|member\s+since|since)\s+(?:[A-Za-z]+\s+)?\d{4}\b/giu;

const MONTH_NUM: Readonly<Record<string, string>> = {
  january: '01',
  february: '02',
  march: '03',
  april: '04',
  may: '05',
  june: '06',
  july: '07',
  august: '08',
  september: '09',
  october: '10',
  november: '11',
  december: '12',
};

function parseMoTermEnd(raw: string): string | null {
  // Strip "serving since YYYY" so first-service year is never mistaken for a term end or start.
  const withoutSince = raw.replace(SERVICE_SINCE_RE, ' ');
  const my = MONTH_YEAR_TERM_RE.exec(withoutSince);
  if (my?.[1] && my[2]) {
    const mm = MONTH_NUM[my[1].toLowerCase()];
    if (mm !== undefined) return `${my[2]}-${mm}`;
  }
  const range = YEAR_RANGE_END_RE.exec(withoutSince);
  if (range?.[1] !== undefined) return range[1];
  const exp = TERM_EXPIRES_YEAR_RE.exec(withoutSince);
  if (exp?.[1] !== undefined) return exp[1];
  return null;
}

/**
 * Parses a Missouri special-district direct roster HTML page while enforcing cell boundaries,
 * non-director/staff filtering, heading-over-photo-alias priority, placeholder rejection,
 * first-name-only rejection, cross-county host conflict blocking, and explicit vacancy preservation.
 */
export function parseMoSpecialDistrictHtml(
  html: string,
  opts: {
    readonly districtName: string;
    readonly county: string | null;
    readonly unitKey?: string | null;
    readonly sourceUrl: string;
    readonly readOn: string;
    /** Explicit roster publication date from the board section itself (NEVER a site banner year). */
    readonly rosterAsOf?: string | null;
    readonly bodySize?: number | null;
    readonly officeTitle?: string;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly blockedByHostConflict: boolean;
  readonly unread: readonly string[];
} {
  if (!IsoDateSchema.safeParse(opts.readOn).success) {
    return { rows: [], blockedByHostConflict: false, unread: [] };
  }
  if (isMoBlockedHostJoin(opts.unitKey, opts.sourceUrl)) {
    return { rows: [], blockedByHostConflict: true, unread: ['blocked host or owner-only hold'] };
  }

  const $ = load(html);
  $('script, style, noscript, nav, footer, a[href^="mailto:"], a[href^="tel:"]').remove();
  // Remove explicitly marked staff-only left columns or biography predecessor blocks.
  $('.staff-column, .employees-column, .former-members, .biography-predecessor').remove();

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const defaultTitle = opts.officeTitle ?? 'Director';

  const items = $('.director-card, .board-member, table.board-directors tbody tr, table tbody tr')
    .toArray()
    .filter((el) => {
      if (el.tagName.toLowerCase() === 'tr') {
        return $(el).find('td').length >= 2;
      }
      return true;
    });

  for (const el of items) {
    const node = $(el);
    let rawHeadingName = '';
    let rawRoleText = '';
    let rawTermText = '';

    if (el.tagName.toLowerCase() === 'tr') {
      const cells = node.find('td').toArray();
      rawRoleText = words($(cells[0]).text());
      rawHeadingName = words($(cells[1]).text());
      rawTermText = cells
        .slice(2)
        .map((c) => words($(c).text()))
        .join(' ');
    } else {
      // Heading names take precedence over photo alt/caption aliases (St. Charles Ambulance rule).
      rawHeadingName = words(node.find('h2, h3, h4, .director-name, .member-name').first().text());
      rawRoleText = words(
        node.find('.subdistrict, .district, .seat, .title, .role').first().text(),
      );
      rawTermText = words(node.find('.term, .term-end, .expires, p').text());
    }

    if (rawHeadingName === '' && rawRoleText === '') continue;
    if (MO_NON_DIRECTOR_ROLE_RE.test(rawRoleText) || MO_NON_DIRECTOR_ROLE_RE.test(rawHeadingName)) {
      continue;
    }
    if (MO_PLACEHOLDER_ROW_RE.test(rawHeadingName)) {
      continue;
    }

    const seat = parseMoSubdistrictLabel(`${rawRoleText} ${rawTermText}`);
    const termEnd = parseMoTermEnd(`${rawRoleText} ${rawTermText}`);
    const officerRole = /\bvice\s+president\b/iu.test(rawRoleText)
      ? 'Vice President'
      : /\bpresident\b/iu.test(rawRoleText)
        ? 'President'
        : /\bsecretary\b/iu.test(rawRoleText) &&
            /\bdirector|subdistrict|district\b/iu.test(rawRoleText)
          ? 'Secretary'
          : /\btreasurer\b/iu.test(rawRoleText) &&
              /\bdirector|subdistrict|district\b/iu.test(rawRoleText)
            ? 'Treasurer'
            : null;

    if (isExplicitVacancyText(rawHeadingName)) {
      const vacKey = `${seat ?? rawRoleText.toLowerCase()}|vacant`;
      if (seen.has(vacKey)) continue;
      seen.add(vacKey);
      rows.push(
        directoryRow({
          directory: MO_SPECIAL_DISTRICTS.key,
          unit: {
            state: 'MO',
            name: opts.districtName,
            kind: 'special_district',
            county: opts.county,
          },
          officeTitle: defaultTitle,
          bodyName: 'Board of Directors',
          seat,
          holder: null,
          role: officerRole,
          termEnd,
          bodySize: opts.bodySize ?? null,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: words(`${opts.districtName} | ${seat ?? defaultTitle} | Vacant`),
          readOn: opts.readOn,
          asOf: opts.rosterAsOf ?? null,
          vacant: true,
        }),
      );
      continue;
    }

    if (looksPersonal(rawHeadingName)) {
      unread.push(`${opts.districtName}: dropped contact-like text`);
      continue;
    }

    const holder = holderName(rawHeadingName);
    // Reject first-name-only rows (Audrain rule) and malformed names.
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(rawHeadingName, holder)
    ) {
      unread.push(`${opts.districtName}: skipped incomplete name`);
      continue;
    }

    const dedupKey = `${seat ?? ''}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rows.push(
      directoryRow({
        directory: MO_SPECIAL_DISTRICTS.key,
        unit: {
          state: 'MO',
          name: opts.districtName,
          kind: 'special_district',
          county: opts.county,
        },
        officeTitle: defaultTitle,
        bodyName: 'Board of Directors',
        seat,
        holder,
        role: officerRole,
        termEnd,
        bodySize: opts.bodySize ?? null,
        selection: 'elected',
        sourceUrl: opts.sourceUrl,
        quote: words(`${opts.districtName} | ${seat ?? defaultTitle} | ${holder.full}`),
        readOn: opts.readOn,
        asOf: opts.rosterAsOf ?? null,
      }),
    );
  }

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rows);
  return { rows: cleaned.rows, blockedByHostConflict: false, unread };
}

/** Fetches and parses a verified Missouri special-district roster page (defaults to St. Charles Ambulance). */
export async function readMoSpecialDistricts(
  ctx: RunContext,
  target: {
    readonly url: string;
    readonly districtName: string;
    readonly county: string | null;
    readonly unitKey?: string | null;
    readonly bodySize?: number | null;
  } = {
    url: MO_SPECIAL_DISTRICTS.url,
    districtName: 'St. Charles County Ambulance District',
    county: 'St. Charles',
    unitKey: 'census:186315',
    bodySize: 6,
  },
): Promise<DirectoryRead> {
  const directory = MO_SPECIAL_DISTRICTS.key;
  if (isMoBlockedHostJoin(target.unitKey, target.url)) {
    return { kind: 'refused', directory, url: target.url, status: 403 };
  }
  const page = await fetchBody(ctx, target.url, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'MO',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);
  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseMoSpecialDistrictHtml(html, {
    districtName: target.districtName,
    county: target.county,
    unitKey: target.unitKey ?? null,
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
    bodySize: target.bodySize ?? null,
  });
  if (parsed.rows.length === 0) {
    return { kind: 'format', directory, url: page.finalUrl };
  }
  const clean = cleanRows(parsed.rows);
  return {
    kind: 'ok',
    directory,
    rows: clean.rows,
    counts: countsOf(clean.rows, 1, clean.droppedContact, parsed.unread.length),
    refused: [],
    failed: [],
    unreadLines: [...parsed.unread],
  };
}
