// Illinois State Board of Elections County Officers Book (`coofficers.pdf`) party-lookup extractor.
//
// Strictly feeds the shared official party table (`OfficialPartyRow[]`) ONLY and NEVER emits
// officeholder seating rows (`DirectoryRow[]`). Even after December 2026 turnover—when sitting
// clerks, treasurers, and sheriffs must not be seated from a pre-turnover edition—the printed
// party letter `(D)` or `(R)` remains a valid party statement for re-elected incumbents whenever
// name, office, and county agree on the shared party-table join.
//
// Always streams the PDF strictly in memory (`transientStream: true`), drops all street address,
// phone, and email lines, and includes the printed party letter verbatim in every `quote`.
import { createHash } from 'node:crypto';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import { OfficialPartyRowSchema, type OfficialPartyRow } from './party-table.ts';
import {
  byteOrder,
  groupPdfLines,
  parseRosterPerson,
  streamPdfPages,
  titleCasePlace,
} from './pdf-roster-helpers.ts';
import { words } from './types.ts';
import type { PdfItem } from './va.ts';

export const SOURCE_IDS = ['il-county-party-lookup'] as const;

export const IL_COUNTY_BOOK_PDF_URL =
  'https://www.elections.il.gov/Downloads/ElectionOperations/PDF/coofficers.pdf';

const MAX_PDF_BYTES = 12_000_000;

const MONTHS: Readonly<Record<string, string>> = Object.freeze({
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
});

type IlCountyPartyOffice = {
  readonly canonical: string;
  readonly pattern: RegExp;
  readonly turnoverDec2026: boolean;
};

const IL_COUNTY_PARTY_OFFICES: readonly IlCountyPartyOffice[] = [
  {
    canonical: 'County Clerk and Recorder',
    pattern: /^County\s+Clerk\s*(?:&|and)\s*Recorder\b/iu,
    turnoverDec2026: true,
  },
  { canonical: 'County Clerk', pattern: /^County\s+Clerk\b/iu, turnoverDec2026: true },
  {
    canonical: 'County Treasurer',
    pattern: /^(?:County\s+)?Treasurer\b/iu,
    turnoverDec2026: true,
  },
  { canonical: 'Sheriff', pattern: /^(?:County\s+)?Sheriff\b/iu, turnoverDec2026: true },
  {
    canonical: 'Circuit Clerk',
    pattern: /^(?:Circuit\s+Clerk|Clerk\s+of\s+the\s+Circuit\s+Court)\b/iu,
    turnoverDec2026: false,
  },
  {
    canonical: "State's Attorney",
    pattern: /^State['’]?s\s+Attorney\b/iu,
    turnoverDec2026: false,
  },
  { canonical: 'Coroner', pattern: /^(?:County\s+)?Coroner\b/iu, turnoverDec2026: false },
  { canonical: 'County Auditor', pattern: /^(?:County\s+)?Auditor\b/iu, turnoverDec2026: false },
  {
    canonical: 'Recorder of Deeds',
    pattern: /^(?:County\s+)?Recorder(?:\s+of\s+Deeds)?\b/iu,
    turnoverDec2026: false,
  },
  { canonical: 'County Assessor', pattern: /^(?:County\s+)?Assessor\b/iu, turnoverDec2026: true },
  {
    canonical: 'Regional Superintendent of Schools',
    pattern: /^Regional\s+Superintendent(?:\s+of\s+Schools)?\b/iu,
    turnoverDec2026: true,
  },
];

const COUNTY_HEADING_RE = /^([A-Z][A-Za-z.' -]{1,28})\s+County$/iu;
const VACANCY_RE = /^(?:vacant|no\s+information|none|unfilled|open)$/iu;

function parseWrittenDate(text: string): string | null {
  const named =
    /\b(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{1,2}),\s*(20\d\d)\b/iu.exec(
      text,
    );
  if (named?.[1] && named[2] && named[3]) {
    const month = MONTHS[named[1].toLowerCase()];
    if (month !== undefined) {
      const iso = `${named[3]}-${month}-${named[2].padStart(2, '0')}`;
      return IsoDateSchema.safeParse(iso).success ? iso : null;
    }
  }
  const slash = /\b(\d{1,2})\/(\d{1,2})\/(20\d\d)\b/u.exec(text);
  if (slash?.[1] && slash[2] && slash[3]) {
    const iso = `${slash[3]}-${slash[1].padStart(2, '0')}-${slash[2].padStart(2, '0')}`;
    return IsoDateSchema.safeParse(iso).success ? iso : null;
  }
  return null;
}

function isContactOrAddressLine(line: string): boolean {
  return (
    looksPersonal(line) ||
    /@/u.test(line) ||
    /\b\d{3}[-.)\s]+\d{3}[-\s]+\d{4}\b/u.test(line) ||
    /^\d{1,6}\s+[A-Z0-9]/u.test(line) ||
    /^P\.?\s*O\.?\s*Box\b/iu.test(line) ||
    /,\s*IL\s+\d{5}\b/iu.test(line) ||
    /^(?:Phone|Fax|Email|Website|https?:|www\.)/iu.test(line)
  );
}

function normalizePartyLetter(raw: string): {
  readonly partyKey: 'democratic' | 'republican';
  readonly partyPrinted: 'D' | 'R';
} | null {
  const token = raw.trim().toUpperCase();
  if (token === 'D' || token === 'DEM' || token === 'DEMOCRAT' || token === 'DEMOCRATIC') {
    return { partyKey: 'democratic', partyPrinted: 'D' };
  }
  if (token === 'R' || token === 'REP' || token === 'REPUBLICAN') {
    return { partyKey: 'republican', partyPrinted: 'R' };
  }
  return null;
}

function pageLinesText(page: readonly PdfItem[]): string[] {
  return groupPdfLines(page, 2.5)
    .map((line) => words(line.map((item) => item.str).join(' ')))
    .filter((line) => line !== '');
}

export type IlCountyPartyParseResult = {
  /** Party-table facts ONLY; this module never produces officeholder seating rows. */
  readonly partyRows: readonly OfficialPartyRow[];
  readonly asOf: string | null;
  readonly contentHash: string;
  readonly turnoverOfficeCount: number;
  readonly skippedWithoutParty: number;
  readonly skippedContact: number;
};

export type IlCountyPartyLoadResult =
  | {
      readonly kind: 'ok';
      readonly partyRows: readonly OfficialPartyRow[];
      readonly asOf: string | null;
      readonly contentHash: string;
      readonly changed: boolean;
      readonly preservedLastGood: false;
      readonly turnoverOfficeCount: number;
    }
  | {
      readonly kind: 'preserved_last_good';
      readonly partyRows: readonly OfficialPartyRow[];
      readonly asOf: string | null;
      readonly contentHash: string | null;
      readonly changed: false;
      readonly preservedLastGood: true;
      readonly reason: string;
    }
  | {
      readonly kind: 'failed';
      readonly partyRows: readonly [];
      readonly asOf: null;
      readonly contentHash: null;
      readonly changed: false;
      readonly preservedLastGood: false;
      readonly reason: string;
    };

/**
 * Extracts party-table-only `OfficialPartyRow` facts from ISBE `coofficers.pdf` pages.
 * Never seats an officeholder. Includes the printed `(D)` or `(R)` party letter in every quote.
 */
export function parseIlCountyBookPartyRows(
  pages: readonly (readonly PdfItem[])[],
  opts: {
    readonly sourceUrl?: string;
    readonly checkedAt: string;
    /** When true, limits extraction to December-2026 turnover offices (clerks, treasurers, sheriffs, assessors, regional superintendents). */
    readonly turnoverOfficesOnly?: boolean;
  },
): IlCountyPartyParseResult {
  const sourceUrl = opts.sourceUrl ?? IL_COUNTY_BOOK_PDF_URL;
  const turnoverOfficesOnly = opts.turnoverOfficesOnly ?? false;

  let asOf: string | null = null;
  for (const page of pages.slice(0, 3)) {
    for (const line of pageLinesText(page)) {
      const parsedDate = parseWrittenDate(line);
      if (parsedDate !== null) {
        asOf = parsedDate;
        break;
      }
    }
    if (asOf !== null) break;
  }

  const partyRows: OfficialPartyRow[] = [];
  const seen = new Set<string>();
  let county: string | null = null;
  let turnoverOfficeCount = 0;
  let skippedWithoutParty = 0;
  let skippedContact = 0;

  for (const page of pages) {
    for (const line of pageLinesText(page)) {
      if (isContactOrAddressLine(line)) {
        skippedContact += 1;
        continue;
      }

      const countyMatch = COUNTY_HEADING_RE.exec(line);
      if (
        countyMatch?.[1] &&
        !/\b(?:Clerk|Treasurer|Auditor|Assessor|Coroner|Recorder|Sheriff)\b/iu.test(countyMatch[1])
      ) {
        county = `${titleCasePlace(countyMatch[1])} County`;
        continue;
      }
      if (county === null) continue;

      const officeDef = IL_COUNTY_PARTY_OFFICES.find((def) => def.pattern.test(line));
      if (officeDef === undefined) continue;
      if (turnoverOfficesOnly && !officeDef.turnoverDec2026) continue;

      const rest = words(line.replace(officeDef.pattern, '').replace(/^[:–—\s-]+/u, ''));
      if (rest === '') continue;

      const partyMatch = /\(([DR]|DEM|REP|Democratic|Republican)\)\s*$/iu.exec(rest);
      const party = partyMatch?.[1] ? normalizePartyLetter(partyMatch[1]) : null;
      if (party === null) {
        skippedWithoutParty += 1;
        continue;
      }

      const rawName = words(rest.replace(/\s*\([A-Za-z]+\)\s*$/u, ''));
      if (VACANCY_RE.test(rawName)) continue;

      const holder = parseRosterPerson(rawName);
      if (holder === null) continue;

      const dedupeKey = `${county}|${officeDef.canonical}|${holder.full.toLowerCase()}|${party.partyKey}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const editionTag = asOf !== null ? ` [as of ${asOf}]` : '';
      // Always include the printed party letter verbatim in the quote.
      const quote = `${county} | ${officeDef.canonical} | ${holder.full} (${party.partyPrinted})${editionTag}`;
      if (looksPersonal(quote)) {
        skippedContact += 1;
        continue;
      }

      partyRows.push(
        OfficialPartyRowSchema.parse({
          state: 'IL',
          county,
          place: null,
          office: officeDef.canonical,
          seat: null,
          fullName: holder.full,
          partyPrinted: party.partyPrinted,
          partyKey: party.partyKey,
          statementKind: 'official_directory',
          electionDate: null,
          sourceUrl,
          quote,
          checkedAt: opts.checkedAt,
        }),
      );
      if (officeDef.turnoverDec2026) turnoverOfficeCount += 1;
    }
  }

  partyRows.sort((a, b) =>
    byteOrder(
      `${a.county ?? ''}|${a.office}|${a.fullName}|${a.partyKey}`,
      `${b.county ?? ''}|${b.office}|${b.fullName}|${b.partyKey}`,
    ),
  );

  const contentHash = createHash('sha256')
    .update(
      JSON.stringify({
        asOf,
        rows: partyRows.map((r) => [r.county, r.office, r.fullName, r.partyPrinted]),
      }),
    )
    .digest('hex');

  return {
    partyRows,
    asOf,
    contentHash,
    turnoverOfficeCount,
    skippedWithoutParty,
    skippedContact,
  };
}

/**
 * Streams ISBE `coofficers.pdf` in memory (`transientStream: true`), extracts party-lookup rows
 * ONLY (never seating holders), checks SHA-256 change state, and preserves last-good party rows on
 * failure.
 */
export async function readIlCountyBookPartyLookup(
  ctx: RunContext,
  opts: {
    readonly url?: string;
    readonly turnoverOfficesOnly?: boolean;
    readonly previousRows?: readonly OfficialPartyRow[];
    readonly previousAsOf?: string | null;
    readonly previousHash?: string | null;
  } = {},
): Promise<IlCountyPartyLoadResult> {
  const url = opts.url ?? IL_COUNTY_BOOK_PDF_URL;
  const previousRows = opts.previousRows ?? [];
  const previousAsOf = opts.previousAsOf ?? null;
  const previousHash = opts.previousHash ?? null;

  const preserve = (reason: string): IlCountyPartyLoadResult =>
    previousRows.length > 0
      ? {
          kind: 'preserved_last_good',
          partyRows: previousRows,
          asOf: previousAsOf,
          contentHash: previousHash,
          changed: false,
          preservedLastGood: true,
          reason,
        }
      : {
          kind: 'failed',
          partyRows: [],
          asOf: null,
          contentHash: null,
          changed: false,
          preservedLastGood: false,
          reason,
        };

  const streamed = await streamPdfPages(ctx, {
    url,
    state: 'IL',
    maxBytes: MAX_PDF_BYTES,
  });
  if (streamed.kind !== 'ok') {
    return preserve(`stream_${streamed.failure.kind}`);
  }

  const parsed = parseIlCountyBookPartyRows(streamed.pages, {
    sourceUrl: streamed.finalUrl,
    checkedAt: ctx.now.toISOString(),
    ...(opts.turnoverOfficesOnly === undefined
      ? {}
      : { turnoverOfficesOnly: opts.turnoverOfficesOnly }),
  });

  if (parsed.partyRows.length === 0) {
    return preserve('no_party_rows_extracted');
  }

  return {
    kind: 'ok',
    partyRows: parsed.partyRows,
    asOf: parsed.asOf,
    contentHash: parsed.contentHash,
    changed: previousHash === null || previousHash !== parsed.contentHash,
    preservedLastGood: false,
    turnoverOfficeCount: parsed.turnoverOfficeCount,
  };
}
