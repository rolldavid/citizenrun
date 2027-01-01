// Indiana town council ENR reconciliation and direct town-roster parsers.
//
// Enforces critical data-integrity guards for Indiana municipalities:
// 1. Strict `Certified === 'T'` gate for Indiana ENR `AllOfficeResults.csv` municipal winners:
//    uncertified editions (`Certified=F`, e.g. preliminary December returns) are held for
//    county certification and oath rather than promoted as certified officeholders.
// 2. Category collision quarantine: holds rows whose office title says "Town Council" while
//    `OfficeCategory` is not "Town Council Member" (e.g. Borden town council paired with Wood
//    Township / Township Board).
// 3. Multi-county town deduplication: deduplicates identical candidates reported across
//    participating counties (e.g. Edinburgh across Bartholomew, Johnson, and Shelby counties;
//    Wolcottville; Markle) while holding contested cross-county disagreements (e.g. Albany).
// 4. County-scoped abbreviated prefix flagging: flags abbreviated ENR municipality titles
//    (`Fairview` -> `Fairview Park` in Vermillion; `State Line` -> `State Line City` in Warren)
//    and `Town Board` wording (Farmersburg) for clerk verification.
// 5. Direct town roster guards:
//    - Never infers a missing councilor's name from an email address or attendance roll call
//      by elimination (e.g. Cicero District 3).
//    - Never infers ward/district seat numbers from internal officer roles (e.g. North Judson).
//    - Preserves Dec 31 staggered cohorts (e.g. Edinburgh 5 at-large: 2 ending 2026-12-31,
//      3 ending 2027-12-31) and enforces `isTermEndBeyondReaderFloor`.
import { parse as parseCsv } from 'csv-parse/sync';
import { IsoDateSchema, looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  IN_COUNTY_DECLARED_NOTE,
  isAfterInCountyCanvass,
  parseInElectionDate,
} from '../state-results/in.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  isTermEndBeyondReaderFloor,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['in-town-councils'] as const;

export const IN_ENR_SETTINGS_URL = 'https://enr.indianavoters.in.gov/site/data/settings.json';
export const IN_ENR_ALL_OFFICE_RESULTS_URL =
  'https://enr.indianavoters.in.gov/site/download/AllOfficeResults.csv';

export const IN_TOWN_COUNCIL_STATE_FILE_OPEN_MARK = 'state file not closed' as const;

export const IN_TOWN_COUNCILS: DirectorySource = {
  key: 'in-town-councils',
  state: 'IN',
  name: 'Indiana Town Council Certified ENR Winners',
  publisher: 'Indiana Election Division',
  url: 'https://enr.indianavoters.in.gov/site/index.html',
  hosts: ['enr.indianavoters.in.gov'],
  form: 'csv',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.in.gov/core/terms_of_use.html',
    sentence:
      'Official public Indiana Election Division election returns export gated strictly on Certified=T for town council winners.',
    readOn: '2026-12-29',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder', 'role'],
  notes:
    'Reconciles Indiana town council winners from enr.indianavoters.in.gov AllOfficeResults.csv with strict Certified=T, category-conflict, abbreviated-prefix, and multi-county corroboration guards.',
};

export type InEnrTownWinnerRow = {
  readonly electionDate: string;
  readonly certifiedFlag: 'T' | 'F';
  readonly writeTime?: string | null;
  readonly county: string;
  readonly jurisdictionUnit: string;
  readonly officeTitle: string;
  readonly officeCategory: string;
  readonly printedSeats: number;
  readonly candidateName: string;
  readonly won: boolean;
  readonly sourceUrl: string;
};

export type InTownCouncilWinnerAudit = {
  readonly normalizedTown: string;
  readonly electionDate: string;
  readonly candidateName: string;
  readonly counties: readonly string[];
  readonly officeTitle: string;
  readonly status:
    | 'certified_winner'
    | 'county_declared_winner'
    | 'hold_uncertified'
    | 'hold_category_conflict'
    | 'hold_cross_county_mismatch'
    | 'hold_abbreviated_prefix'
    | 'hold_seat_count_overflow';
  readonly reason: string;
};

const IN_ABBREVIATED_TOWN_PREFIXES: Readonly<
  Record<string, { readonly canonical: string; readonly county: string }>
> = Object.freeze({
  fairview: { canonical: 'fairview park', county: 'vermillion' },
  'state line': { canonical: 'state line city', county: 'warren' },
});

const IN_MULTI_COUNTY_TOWNS: ReadonlySet<string> = new Set([
  'edinburgh',
  'wolcottville',
  'markle',
  'albany',
]);

function foldName(raw: string): string {
  return words(raw)
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
}

function extractTownSlugFromOffice(officeTitle: string): {
  readonly town: string;
  readonly isAbbreviatedPrefix: boolean;
} | null {
  const clean = words(officeTitle).toLowerCase();
  const match = /^([a-z .'-]+?)\s+(?:town\s+council|town\s+board|ward\s+\d+)\b/u.exec(clean);
  if (!match?.[1]) return null;
  const rawTown = words(match[1]).replace(/^(?:town\s+of\s+)/u, '');
  const abbrev = IN_ABBREVIATED_TOWN_PREFIXES[rawTown];
  if (abbrev !== undefined) {
    return { town: abbrev.canonical, isAbbreviatedPrefix: true };
  }
  return { town: rawTown, isAbbreviatedPrefix: false };
}

/**
 * Reconciles Indiana ENR `AllOfficeResults.csv` town-council winner rows with strict
 * certification, category-collision, abbreviated-prefix, and multi-county deduplication guards.
 */
export function reconcileInTownCouncilWinners(
  rows: readonly InEnrTownWinnerRow[],
  options?: { readonly allowCountyDeclaredLocal?: boolean },
): readonly InTownCouncilWinnerAudit[] {
  const grouped = new Map<
    string,
    {
      town: string;
      isAbbreviatedPrefix: boolean;
      electionDate: string;
      certifiedFlag: 'T' | 'F';
      writeTime: string | null;
      officeTitle: string;
      officeCategory: string;
      jurisdictionUnit: string;
      printedSeats: number;
      candidateName: string;
      counties: Set<string>;
    }
  >();

  const countiesPerContest = new Map<string, Set<string>>();
  const candidatesPerTitle = new Map<string, Set<string>>();

  for (const row of rows) {
    if (!row.won) continue;
    const candidateName = words(row.candidateName);
    if (
      candidateName === '' ||
      looksPersonal(candidateName) ||
      /\b(?:write[- ]?in|vacant|withdrawn|unknown|tbd|placeholder)\b/iu.test(candidateName)
    ) {
      continue;
    }
    const parsedTown = extractTownSlugFromOffice(row.officeTitle);
    if (parsedTown === null) continue;

    const contestKey = `${parsedTown.town}|${row.electionDate}`;
    const cSet = countiesPerContest.get(contestKey) ?? new Set<string>();
    cSet.add(words(row.county));
    countiesPerContest.set(contestKey, cSet);

    const titleKey = `${parsedTown.town}|${row.electionDate}|${words(row.officeTitle).toLowerCase()}`;
    const candSet = candidatesPerTitle.get(titleKey) ?? new Set<string>();
    candSet.add(foldName(candidateName));
    candidatesPerTitle.set(titleKey, candSet);

    const groupKey = `${parsedTown.town}|${row.electionDate}|${foldName(candidateName)}`;
    const existing = grouped.get(groupKey);
    if (existing === undefined) {
      grouped.set(groupKey, {
        town: parsedTown.town,
        isAbbreviatedPrefix: parsedTown.isAbbreviatedPrefix,
        electionDate: row.electionDate,
        certifiedFlag: row.certifiedFlag,
        writeTime: row.writeTime ?? null,
        officeTitle: words(row.officeTitle),
        officeCategory: words(row.officeCategory),
        jurisdictionUnit: words(row.jurisdictionUnit),
        printedSeats: row.printedSeats,
        candidateName,
        counties: new Set([words(row.county)]),
      });
    } else {
      existing.counties.add(words(row.county));
      if (row.certifiedFlag === 'F') existing.certifiedFlag = 'F';
      if (existing.writeTime === null && row.writeTime != null) {
        existing.writeTime = row.writeTime;
      }
    }
  }

  const out: InTownCouncilWinnerAudit[] = [];
  for (const entry of grouped.values()) {
    const counties = [...entry.counties].sort();
    const contestCounties = countiesPerContest.get(`${entry.town}|${entry.electionDate}`);
    const titleKey = `${entry.town}|${entry.electionDate}|${entry.officeTitle.toLowerCase()}`;
    const totalCandidatesAtTitle = candidatesPerTitle.get(titleKey)?.size ?? 1;

    if (entry.officeCategory.toLowerCase() !== 'town council member') {
      out.push({
        normalizedTown: entry.town,
        electionDate: entry.electionDate,
        candidateName: entry.candidateName,
        counties,
        officeTitle: entry.officeTitle,
        status: 'hold_category_conflict',
        reason: `category conflict: ${entry.officeCategory} with unit ${entry.jurisdictionUnit}`,
      });
      continue;
    }

    if (
      IN_MULTI_COUNTY_TOWNS.has(entry.town) &&
      contestCounties !== undefined &&
      contestCounties.size > 1 &&
      counties.length < contestCounties.size
    ) {
      out.push({
        normalizedTown: entry.town,
        electionDate: entry.electionDate,
        candidateName: entry.candidateName,
        counties,
        officeTitle: entry.officeTitle,
        status: 'hold_cross_county_mismatch',
        reason: `candidate appears in ${String(counties.length)} of ${String(contestCounties.size)} reporting counties`,
      });
      continue;
    }

    if (entry.isAbbreviatedPrefix) {
      out.push({
        normalizedTown: entry.town,
        electionDate: entry.electionDate,
        candidateName: entry.candidateName,
        counties,
        officeTitle: entry.officeTitle,
        status: 'hold_abbreviated_prefix',
        reason: 'abbreviated municipality prefix requires county-clerk confirmation',
      });
      continue;
    }

    if (entry.printedSeats > 0 && totalCandidatesAtTitle > entry.printedSeats) {
      out.push({
        normalizedTown: entry.town,
        electionDate: entry.electionDate,
        candidateName: entry.candidateName,
        counties,
        officeTitle: entry.officeTitle,
        status: 'hold_seat_count_overflow',
        reason: `more reported winners (${String(totalCandidatesAtTitle)}) than printed seats (${String(entry.printedSeats)})`,
      });
      continue;
    }

    if (entry.certifiedFlag !== 'T') {
      const canUseCountyCertificate =
        options?.allowCountyDeclaredLocal === true &&
        isAfterInCountyCanvass(entry.electionDate, entry.writeTime);
      if (canUseCountyCertificate) {
        out.push({
          normalizedTown: entry.town,
          electionDate: entry.electionDate,
          candidateName: entry.candidateName,
          counties,
          officeTitle: entry.officeTitle,
          status: 'county_declared_winner',
          reason:
            counties.length > 1
              ? `county-declared town council winner corroborated across ${String(counties.length)} counties (${IN_TOWN_COUNCIL_STATE_FILE_OPEN_MARK}; ${IN_COUNTY_DECLARED_NOTE})`
              : `county-declared town council winner (${IN_TOWN_COUNCIL_STATE_FILE_OPEN_MARK}; ${IN_COUNTY_DECLARED_NOTE})`,
        });
        continue;
      }
      out.push({
        normalizedTown: entry.town,
        electionDate: entry.electionDate,
        candidateName: entry.candidateName,
        counties,
        officeTitle: entry.officeTitle,
        status: 'hold_uncertified',
        reason: 'ENR edition carries Certified=F; hold for county certification and oath',
      });
      continue;
    }

    out.push({
      normalizedTown: entry.town,
      electionDate: entry.electionDate,
      candidateName: entry.candidateName,
      counties,
      officeTitle: entry.officeTitle,
      status: 'certified_winner',
      reason:
        counties.length > 1
          ? `certified winner corroborated across ${String(counties.length)} reporting counties`
          : 'certified town council winner',
    });
  }

  return out;
}

// ---------------------------------------------------------------------------------------------
// Direct Indiana town council roster parser (no email inference, no ward inference from role)

export type InTownRosterMemberInput = {
  readonly rawName: string;
  readonly seatLabel?: string | null;
  readonly termRangeText?: string | null; // e.g. '1/1/2024 - 12/31/2027'
};

export type ParsedInTownRosterResult = {
  readonly rows: readonly DirectoryRow[];
  readonly skippedUnreadableOrContact: number;
};

function parseUsSlashEndDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const rangeMatch =
    /-\s*(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(words(raw)) ??
    /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/u.exec(words(raw));
  if (!rangeMatch?.[1] || !rangeMatch[2] || !rangeMatch[3]) return null;
  return `${rangeMatch[3]}-${rangeMatch[1].padStart(2, '0')}-${rangeMatch[2].padStart(2, '0')}`;
}

/**
 * Parses direct Indiana town council listings (e.g. Edinburgh 5 at-large, North Liberty,
 * North Judson, Cicero) while strictly refusing to infer missing member names from email
 * addresses or attendance roll calls and refusing to invent district numbers from officer titles.
 */
export function parseInTownCouncilRosterEntries(
  entries: readonly InTownRosterMemberInput[],
  meta: {
    readonly townName: string;
    readonly county: string;
    readonly sourceUrl: string;
    readonly readOn: string;
  },
): ParsedInTownRosterResult {
  const rawRows: DirectoryRow[] = [];
  let skippedUnreadableOrContact = 0;

  for (const entry of entries) {
    const raw = words(entry.rawName);
    if (raw === '' || raw.includes('@') || looksPersonal(raw) || /\d{3}[-.\s]\d{4}/u.test(raw)) {
      skippedUnreadableOrContact++;
      continue;
    }
    // Strip trailing internal board title after comma or dash without assigning a ward from it.
    const stripped = words(raw.split(/\s*(?:,| - | – )\s*/u)[0] ?? '');
    const parsed = holderName(stripped);
    if (parsed === null) {
      skippedUnreadableOrContact++;
      continue;
    }

    const termEnd = parseUsSlashEndDate(entry.termRangeText);
    if (isTermEndBeyondReaderFloor(termEnd, meta.readOn)) continue;

    const seatLabel = entry.seatLabel ? words(entry.seatLabel) : null;
    rawRows.push(
      directoryRow({
        directory: 'in-town-councils',
        unit: {
          state: 'IN',
          name: meta.townName,
          kind: 'town',
          county: meta.county,
        },
        officeTitle: 'Town Council Member',
        bodyName: 'Town Council',
        role: 'Town Council Member',
        holder: parsed,
        seat: seatLabel,
        termEnd,
        sourceUrl: meta.sourceUrl,
        quote: `${meta.townName} Town Council${seatLabel ? ` (${seatLabel})` : ''}: ${parsed.full}${termEnd ? ` (ends ${termEnd})` : ''}`,
        readOn: meta.readOn,
      }),
    );
  }

  return {
    rows: cleanRows(rawRows).rows,
    skippedUnreadableOrContact,
  };
}

/** Indiana 2027 municipal filing-window calendar rules for missing-route town councils. */
export const IN_TOWN_COUNCIL_2027_FILING_CHECKS = Object.freeze({
  filingOpens: '2027-01-06',
  primaryCloses: '2027-02-05',
  smallTownConventionOrPetitionChecks: ['2027-07-06', '2027-07-15', '2027-08-02'] as const,
  primaryTrackedTowns: ['bargersville', 'cicero', 'edinburgh'] as const,
});

function titleCaseTown(raw: string): string {
  return raw
    .split(/\s+/u)
    .filter(Boolean)
    .map((part) => (part[0] !== undefined ? part[0].toUpperCase() + part.slice(1) : part))
    .join(' ');
}

/**
 * Fetches Indiana Election Division `/site/data/settings.json` and `AllOfficeResults.csv`:
 * - accepts `Certified === 'T'` directly, or `Certified === 'F'` after county canvass
 *   (`WriteTime` >= 13 days after election day under IC 3-12-4-9) for local town council winners
 *   with an explicit `"state file not closed"` mark while keeping state contests strictly behind
 *   `Certified === 'T'`;
 * - reads real ENR columns `ReportingCountyName`, `NumberofOfficeSeats`, and `Winner = Yes`
 *   alongside legacy fallback headers;
 * - reconciles multi-county towns and category collisions via `reconcileInTownCouncilWinners`.
 */
export async function readInTownCouncils(ctx: RunContext): Promise<DirectoryRead> {
  const settingsRes = await fetchBody(ctx, IN_ENR_SETTINGS_URL, {
    class: 'adapter',
    maxBytes: 2_000_000,
    state: 'IN',
  });
  if (settingsRes.kind !== 'ok') {
    return readFailure(IN_TOWN_COUNCILS.key, settingsRes);
  }

  let certifiedFlag: 'T' | 'F' = 'F';
  let electionDate = ctx.today;
  let writeTime: string | null = null;
  try {
    const parsed = JSON.parse(Buffer.from(settingsRes.bytes).toString('utf8')) as {
      Root?: {
        Certified?: unknown;
        ElectionDate?: unknown;
        CurrentElection?: unknown;
        WriteTime?: unknown;
      };
    };
    if (typeof parsed.Root?.Certified === 'string' && parsed.Root.Certified.trim() === 'T') {
      certifiedFlag = 'T';
    }
    if (typeof parsed.Root?.WriteTime === 'string' && parsed.Root.WriteTime.trim() !== '') {
      writeTime = parsed.Root.WriteTime.trim();
    }
    const fromCurrent =
      typeof parsed.Root?.CurrentElection === 'string'
        ? parseInElectionDate(parsed.Root.CurrentElection)
        : null;
    if (fromCurrent !== null) {
      electionDate = fromCurrent;
    } else if (
      typeof parsed.Root?.ElectionDate === 'string' &&
      IsoDateSchema.safeParse(parsed.Root.ElectionDate.trim()).success
    ) {
      electionDate = parsed.Root.ElectionDate.trim();
    }
  } catch {
    return { kind: 'format', directory: IN_TOWN_COUNCILS.key, url: settingsRes.finalUrl };
  }

  const countyCanvassComplete =
    certifiedFlag === 'F' && isAfterInCountyCanvass(electionDate, writeTime);

  // Hold pre-canvass uncertified ENR files (election night / missing WriteTime); accept
  // post-canvass county-declared town council contests (IC 3-12-4-9) with explicit mark.
  if (certifiedFlag !== 'T' && !countyCanvassComplete) {
    return {
      kind: 'ok',
      directory: IN_TOWN_COUNCILS.key,
      rows: [],
      counts: countsOf([], 1, 0, 0),
      refused: [],
      failed: [],
      unreadLines: [],
      fetchedBytes: settingsRes.bytes.byteLength,
    };
  }

  const csvRes = await fetchBody(ctx, IN_ENR_ALL_OFFICE_RESULTS_URL, {
    class: 'adapter',
    maxBytes: 25_000_000,
    state: 'IN',
  });
  if (csvRes.kind !== 'ok') {
    return readFailure(IN_TOWN_COUNCILS.key, csvRes);
  }

  let csvRows: Record<string, string>[];
  try {
    csvRows = parseCsv(Buffer.from(csvRes.bytes).toString('utf8'), {
      bom: true,
      columns: true,
      skip_empty_lines: true,
      relax_column_count: true,
    });
  } catch {
    return { kind: 'format', directory: IN_TOWN_COUNCILS.key, url: csvRes.finalUrl };
  }

  const enrRows: InEnrTownWinnerRow[] = [];
  for (const r of csvRows) {
    const officeTitle = words(r['Office'] ?? r['OfficeTitle'] ?? '');
    const officeCategory = words(r['OfficeCategory'] ?? '');
    const candidateName = words(r['NameonBallot'] ?? r['CandidateName'] ?? '');
    if (officeTitle === '' || candidateName === '') continue;
    const wonRaw = words(r['Winner'] ?? r['Won'] ?? '').toUpperCase();
    const won =
      wonRaw === 'YES' || wonRaw === 'Y' || wonRaw === 'T' || wonRaw === 'TRUE' || wonRaw === '1';
    if (!won) continue;
    const seatsRaw = Number(words(r['NumberofOfficeSeats'] ?? r['VoteFor'] ?? r['Seats'] ?? '0'));
    enrRows.push({
      electionDate,
      certifiedFlag,
      writeTime,
      county: words(r['ReportingCountyName'] ?? r['County'] ?? r['Jurisdiction'] ?? ''),
      jurisdictionUnit: words(
        r['JurisdictionName'] ?? r['JurisdictionUnit'] ?? r['Jurisdiction'] ?? '',
      ),
      officeTitle,
      officeCategory,
      printedSeats: Number.isFinite(seatsRaw) && seatsRaw > 0 ? seatsRaw : 0,
      candidateName,
      won,
      sourceUrl: csvRes.finalUrl,
    });
  }

  const audited = reconcileInTownCouncilWinners(enrRows, {
    allowCountyDeclaredLocal: countyCanvassComplete,
  }).filter(
    (item) => item.status === 'certified_winner' || item.status === 'county_declared_winner',
  );

  const byTownCounty = new Map<
    string,
    { town: string; county: string; items: { name: string; countyDeclared: boolean }[] }
  >();
  for (const item of audited) {
    const county = item.counties[0] ?? '';
    const key = `${item.normalizedTown}|${county.toLowerCase()}`;
    const bucket = byTownCounty.get(key) ?? {
      town: titleCaseTown(item.normalizedTown),
      county,
      items: [],
    };
    bucket.items.push({
      name: item.candidateName,
      countyDeclared: item.status === 'county_declared_winner',
    });
    byTownCounty.set(key, bucket);
  }

  const allRows: DirectoryRow[] = [];
  for (const bucket of byTownCounty.values()) {
    const countyDeclaredNames = new Set(
      bucket.items.filter((i) => i.countyDeclared).map((i) => i.name.toLowerCase()),
    );
    const parsed = parseInTownCouncilRosterEntries(
      bucket.items.map((item) => ({ rawName: item.name })),
      {
        townName: bucket.town,
        county: bucket.county,
        sourceUrl: csvRes.finalUrl,
        readOn: ctx.today,
      },
    );
    for (const row of parsed.rows) {
      if (row.holder !== null && countyDeclaredNames.has(row.holder.full.toLowerCase())) {
        allRows.push({
          ...row,
          quote: `${row.quote} (${IN_TOWN_COUNCIL_STATE_FILE_OPEN_MARK})`,
        });
      } else {
        allRows.push(row);
      }
    }
  }

  const clean = cleanRows(allRows);
  return {
    kind: 'ok',
    directory: IN_TOWN_COUNCILS.key,
    rows: clean.rows,
    counts: countsOf(clean.rows, 2, clean.droppedContact, 0),
    refused: [],
    failed: [],
    unreadLines: [],
    fetchedBytes: settingsRes.bytes.byteLength + csvRes.bytes.byteLength,
  };
}
