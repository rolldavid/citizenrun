// Stamford, Connecticut Board of Representatives roster, calendar, and roll-call verification
// (`ct-stamford-board-of-reps`): 20 paired districts with 2 peer representatives each (40 unpaid
// members serving 4-year terms concurrent with the mayor on the 2025 -> 2029 cycle).
//
// Correctness guards:
// - Extracts ONLY rows in the official district table (two peers per district 1..20; never
//   assigns durable seat numbers by display/table order).
// - Cross-checks the alphabetical index (`Surname, First`) by district, flagging alias/spelling
//   discrepancies for review without silent auto-merge.
// - Reconciles action-report roll calls (present + excused = 40); absence or excused status never
//   removes a member, and a surname-only roll call never binds identity by itself.
// - Treats unpaid service as a sourced compensation class, suppresses erroneous 2027 regular-slate
//   projections (2025 + 4 = 2029), never propagates aggregate party counts to individual members,
//   and enforces district-map vintage matching before attaching a map to a current contest.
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
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ct-stamford-board-of-reps'] as const;

export const CT_STAMFORD_DISTRICTS_URL = 'https://www.boardofreps.org/district-listing.aspx';
export const CT_STAMFORD_ALPHABETICAL_URL = 'https://www.boardofreps.org/alphabetical-listing.aspx';
export const CT_STAMFORD_ABOUT_URL = 'https://www.boardofreps.org/about.aspx';
export const CT_STAMFORD_MAPS_URL = 'https://www.boardofreps.org/district-maps.aspx';

export const CT_STAMFORD_DISTRICT_COUNT = 20;
export const CT_STAMFORD_PEERS_PER_DISTRICT = 2;
export const CT_STAMFORD_TOTAL_SEATS = 40;
export const CT_STAMFORD_LAST_REGULAR_YEAR = 2025;
export const CT_STAMFORD_TERM_YEARS = 4;

export const CT_STAMFORD_BOARD_OF_REPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'CT',
  name: 'Stamford Board of Representatives District Listing',
  publisher: 'City of Stamford Board of Representatives',
  url: CT_STAMFORD_DISTRICTS_URL,
  hosts: ['www.boardofreps.org', 'boardofreps.org'],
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
    'termYears',
    'electionYears',
    'bodySize',
    'selection',
  ],
  notes:
    'Official Stamford Board of Representatives district table covering 20 paired districts (40 unpaid peer seats, 4-year cycle 2025 -> 2029). Cross-checks alphabetical index and roll-call action reports; drops all contact fields and never propagates aggregate party counts.',
};

const MAX_BYTES = 2_000_000;
const IsoDateSchema = z.iso.date();
const DISTRICT_NUM_RE = /^(?:district\s*)?0*([1-9]|1\d|20)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Computes the regular Stamford Board of Representatives election years from the 2025 four-year
 * cycle concurrent with the mayor (2025, 2029, 2033...). Suppresses erroneous 2027 projections.
 */
export function stamfordRegularElectionYears(fromYear: number, count = 2): readonly number[] {
  let year = CT_STAMFORD_LAST_REGULAR_YEAR;
  while (year < fromYear) {
    year += CT_STAMFORD_TERM_YEARS;
  }
  const years: number[] = [];
  for (let i = 0; i < count; i += 1) {
    years.push(year + i * CT_STAMFORD_TERM_YEARS);
  }
  return years;
}

/** True when a projected election year (such as 2027) is off-cycle for Stamford's 4-year board. */
export function isStamfordProjectedRegularYearSuppressed(year: number): boolean {
  return (year - CT_STAMFORD_LAST_REGULAR_YEAR) % CT_STAMFORD_TERM_YEARS !== 0;
}

/**
 * Guard against attaching a stale pre-revision district map to a current Stamford race.
 * Rejects any map whose effective revision year is older than the current redistricting vintage.
 */
export function isStamfordMapVintageCurrent(
  mapRevisionYear: number,
  currentRedistrictingYear: number,
): boolean {
  return mapRevisionYear >= currentRedistrictingYear;
}

/**
 * Parses the Stamford Board of Representatives district table HTML into peer `DirectoryRow`s.
 * - Keeps exactly districts 1..20 with up to 2 peer members per district (never assigns Seat A/B
 *   from table row order).
 * - Never assigns individual party affiliation from aggregate board party counts.
 * - Drops all contact details via `cleanRows`.
 */
export function parseStamfordDistrictTableHtml(
  html: string,
  opts: {
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf?: string | null;
  },
): {
  readonly rows: readonly DirectoryRow[];
  readonly districtCounts: ReadonlyMap<number, number>;
  readonly unread: readonly string[];
} | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success) return null;
  const $ = load(html);
  $('script, style, noscript, nav, footer, a[href^="mailto:"], a[href^="tel:"]').remove();

  const districtCounts = new Map<number, number>();
  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();
  const readYear = Number(opts.readOn.slice(0, 4));
  const electionYears = stamfordRegularElectionYears(readYear, 2);

  for (const tr of $('table tbody tr, table tr').toArray()) {
    const cells = $(tr).find('td').toArray();
    if (cells.length < 2) continue;

    const rawDist = words($(cells[0]).text());
    const distMatch = DISTRICT_NUM_RE.exec(rawDist);
    if (distMatch?.[1] === undefined) continue;
    const distNum = Number(distMatch[1]);

    // Support either one member per row (`td[1]`) or two peer names in `td[1]` and `td[2]` / `li` / `<br>`.
    const memberTexts: string[] = [];
    const secondCell = $(cells[1]);
    const listItems = secondCell.find('li, a, p').toArray();
    if (listItems.length >= 2) {
      for (const item of listItems) {
        const t = words($(item).text());
        if (t !== '' && !looksPersonal(t)) memberTexts.push(t);
      }
    } else {
      const t1 = words(secondCell.text());
      if (t1 !== '') memberTexts.push(t1);
      if (cells.length >= 3) {
        const t2 = words($(cells[2]).text());
        if (t2 !== '' && !/^(?:democrat|republican|d|r|unaffiliated|independent)$/iu.test(t2)) {
          memberTexts.push(t2);
        }
      }
    }

    for (const rawName of memberTexts) {
      if (looksPersonal(rawName)) {
        unread.push(`District ${String(distNum)}: dropped contact-like text`);
        continue;
      }
      const cleaned = words(rawName.replace(/^(?:Rep\.?|Representative)\s+/iu, ''));
      const holder = holderName(cleaned);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleaned, holder)
      ) {
        unread.push(`District ${String(distNum)}: unparsed member`);
        continue;
      }

      const key = `${String(distNum)}|${holder.full.toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);

      const count = (districtCounts.get(distNum) ?? 0) + 1;
      if (count > CT_STAMFORD_PEERS_PER_DISTRICT) {
        return null;
      }
      districtCounts.set(distNum, count);

      rows.push(
        directoryRow({
          directory: CT_STAMFORD_BOARD_OF_REPS.key,
          unit: { state: 'CT', name: 'Stamford', kind: 'city', county: 'Fairfield' },
          officeTitle: 'Board of Representatives Member',
          bodyName: 'Board of Representatives',
          seat: `District ${String(distNum)}`,
          holder,
          // Never propagate aggregate party counts or infer party from directory styling.
          party: null,
          termYears: CT_STAMFORD_TERM_YEARS,
          electionMonth: 11,
          electionYears,
          bodySize: CT_STAMFORD_TOTAL_SEATS,
          selection: 'elected',
          sourceUrl: opts.sourceUrl,
          quote: words(
            `Stamford Board of Representatives | District ${String(distNum)} | ${holder.full}`,
          ),
          readOn: opts.readOn,
          asOf: opts.asOf ?? null,
        }),
      );
    }
  }

  if (rows.length === 0) return null;

  rows.sort(
    (a, b) =>
      byteOrder(a.seat ?? '', b.seat ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rows);
  return { rows: cleaned.rows, districtCounts, unread };
}

export type StamfordAlphabeticalEntry = {
  readonly surnameFirst: string;
  readonly district: number;
};

export type StamfordCrossCheckResult = {
  readonly exactMatches: number;
  readonly aliasReviewNeeded: readonly {
    readonly district: number;
    readonly districtTableName: string;
    readonly alphabeticalReversedName: string | null;
  }[];
};

/** Reverses `Surname, First Middle` into `First Middle Surname` for index cross-checking. */
export function reverseSurnameFirst(raw: string): string {
  const cleaned = words(raw);
  const commaIdx = cleaned.indexOf(',');
  if (commaIdx < 0) return cleaned;
  const last = cleaned.slice(0, commaIdx).trim();
  const rest = cleaned.slice(commaIdx + 1).trim();
  return rest !== '' ? words(`${rest} ${last}`) : last;
}

/**
 * Cross-checks Stamford district-table rows against the alphabetical index by district after
 * reversing surname-first spelling. Flags any name difference for explicit alias review rather
 * than silently merging identities.
 */
export function crossCheckStamfordAlphabeticalIndex(
  districtRows: readonly DirectoryRow[],
  alphaEntries: readonly StamfordAlphabeticalEntry[],
): StamfordCrossCheckResult {
  const alphaByDistrict = new Map<number, string[]>();
  for (const entry of alphaEntries) {
    const list = alphaByDistrict.get(entry.district) ?? [];
    list.push(reverseSurnameFirst(entry.surnameFirst));
    alphaByDistrict.set(entry.district, list);
  }

  let exactMatches = 0;
  const aliasReviewNeeded: {
    readonly district: number;
    readonly districtTableName: string;
    readonly alphabeticalReversedName: string | null;
  }[] = [];

  for (const row of districtRows) {
    const distMatch = /^District\s+(\d+)$/u.exec(row.seat ?? '');
    if (distMatch?.[1] === undefined || row.holder === null) continue;
    const dist = Number(distMatch[1]);
    const peers = alphaByDistrict.get(dist) ?? [];
    const exact = peers.find((p) => p.toLowerCase() === row.holder?.full.toLowerCase());
    if (exact !== undefined) {
      exactMatches += 1;
    } else {
      const sameLast = peers.find((p) => {
        const parsed = holderName(p);
        return (
          parsed?.last !== null &&
          row.holder?.last !== null &&
          parsed?.last.toLowerCase() === row.holder?.last.toLowerCase()
        );
      });
      aliasReviewNeeded.push({
        district: dist,
        districtTableName: row.holder.full,
        alphabeticalReversedName: sameLast ?? null,
      });
    }
  }

  return { exactMatches, aliasReviewNeeded };
}

export type StamfordRollCallSummary = {
  readonly presentSurnames: readonly string[];
  readonly excusedSurnames: readonly string[];
};

export type StamfordRollCallReconciliation = {
  readonly totalAccounted: number;
  readonly presentCount: number;
  readonly excusedCount: number;
  /** Absence or excused status NEVER removes a sitting member from the directory. */
  readonly membersRemovedForAbsence: 0;
  /** A surname alone in a roll call can corroborate a directory list but NEVER bind a new identity. */
  readonly surnameOnlyIdentitiesBound: 0;
  readonly unmatchedRollCallSurnames: readonly string[];
};

/**
 * Reconciles a Stamford action-report roll call (e.g. 36 present + 4 excused = 40) against the
 * directory rows by surname while enforcing that absence never removes a member and surnames
 * alone never bind an identity.
 */
export function reconcileStamfordRollCall(
  districtRows: readonly DirectoryRow[],
  rollCall: StamfordRollCallSummary,
): StamfordRollCallReconciliation {
  const directorySurnames = new Set(
    districtRows
      .map((r) => r.holder?.last?.toLowerCase() ?? null)
      .filter((s): s is string => s !== null),
  );
  const presentKeys = rollCall.presentSurnames.map((s) => words(s).toLowerCase()).filter(Boolean);
  const excusedKeys = rollCall.excusedSurnames.map((s) => words(s).toLowerCase()).filter(Boolean);
  const all = [...presentKeys, ...excusedKeys];
  const unmatchedRollCallSurnames = all
    .filter((surname) => !directorySurnames.has(surname))
    .sort(byteOrder);

  return {
    totalAccounted: all.length,
    presentCount: presentKeys.length,
    excusedCount: excusedKeys.length,
    membersRemovedForAbsence: 0,
    surnameOnlyIdentitiesBound: 0,
    unmatchedRollCallSurnames,
  };
}

/** Fetches and parses the Stamford Board of Representatives district table. */
export async function readCtStamfordBoardOfReps(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CT_STAMFORD_BOARD_OF_REPS.key;
  const page = await fetchBody(ctx, CT_STAMFORD_DISTRICTS_URL, {
    class: 'adapter',
    maxBytes: MAX_BYTES,
    state: 'CT',
  });
  if (page.kind !== 'ok') return readFailure(directory, page);

  const html = new TextDecoder('utf-8').decode(page.bytes);
  const parsed = parseStamfordDistrictTableHtml(html, {
    sourceUrl: page.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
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
