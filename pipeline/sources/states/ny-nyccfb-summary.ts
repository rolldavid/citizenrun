// New York City Campaign Finance Board open summary table reader (`data.cityofnewyork.us`):
// - Regular elections: `https://data.cityofnewyork.us/resource/m3tj-a2pb.json?el_cycle=2025`
// - Special elections: `https://data.cityofnewyork.us/resource/ups9-zwkm.json`
//
// Rules enforced:
// - Reads `cand_id`, `cand_name`, `office` (1 Mayor, 2 Public Advocate, 3 Comptroller,
//   4 Borough President, 5 City Council), `boro_dist`, `net_cntns`, `pubfnd_pmt`, `net_expnd`,
//   `outstanding_bills`, and `to_stmt`.
// - `raisedCents` is strictly `net_cntns` (private net gifts); `publicFundsCents` (`pubfnd_pmt`)
//   is kept SEPARATE and NEVER folded into private raised.
// - The table carries NO cash balance: `openingCashCents` and `closingCashCents` are ALWAYS
//   `null` — NEVER computed by subtracting spending from raised!
// - Matches candidates by full name + office + district/borough.
import { looksPersonal, nameKey, nameKeyReadings } from '@citizenrun/shared';
import { nameParts } from '../../filings/name-parts.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { StateFiledReport } from '../../money/state/types.ts';
import { byteOrder, oneSpace, parseMoneyCents, streamRequestBuffer } from '../finance/common.ts';
import { NYC_JURISDICTION_NAME, nycDistrict, nycFilerId, nycOfficeType } from './ny-nyccfb.ts';

export const NYC_OPEN_SUMMARY_URL = 'https://data.cityofnewyork.us/resource/m3tj-a2pb.json';
export const NYC_OPEN_SPECIAL_SUMMARY_URL = 'https://data.cityofnewyork.us/resource/ups9-zwkm.json';

/** Specific NYC office metadata keyed by CFB office code (including 2021 Program A codes 11–55). */
export const NYC_OFFICE_DETAILS: Readonly<
  Record<
    string,
    { readonly officeTypeId: string; readonly officeKey: string; readonly label: string }
  >
> = Object.freeze({
  '1': { officeTypeId: 'mayor', officeKey: 'mayor', label: 'Mayor' },
  '11': { officeTypeId: 'mayor', officeKey: 'mayor', label: 'Mayor' },
  '2': { officeTypeId: 'city-officer', officeKey: 'public-advocate', label: 'Public Advocate' },
  '22': { officeTypeId: 'city-officer', officeKey: 'public-advocate', label: 'Public Advocate' },
  '3': { officeTypeId: 'city-officer', officeKey: 'comptroller', label: 'Comptroller' },
  '33': { officeTypeId: 'city-officer', officeKey: 'comptroller', label: 'Comptroller' },
  '4': {
    officeTypeId: 'county-executive',
    officeKey: 'borough-president',
    label: 'Borough President',
  },
  '44': {
    officeTypeId: 'county-executive',
    officeKey: 'borough-president',
    label: 'Borough President',
  },
  '5': { officeTypeId: 'city-council', officeKey: 'city-council', label: 'City Council' },
  '55': { officeTypeId: 'city-council', officeKey: 'city-council', label: 'City Council' },
});

const ID_SUFFIX_RE = /\s*\(ID:[^)]*\)\s*$/u;

export type NycOpenCandidateSummary = {
  readonly filerId: string;
  readonly candId: string;
  readonly candidateName: string;
  readonly electionCycle: string;
  readonly electionYear: number;
  readonly isSpecial: boolean;
  readonly officeCode: string;
  readonly officeTypeId: string;
  readonly officeKey: string;
  readonly officeLabel: string;
  readonly jurisdictionName: string;
  readonly district: string | null;
  /** Net private contributions (`net_cntns`) in cents; excludes public matching funds. */
  readonly raisedCents: number;
  /** Public matching funds (`pubfnd_pmt`) in cents, kept strictly separate from private raised. */
  readonly publicFundsCents: number;
  /** Net expenditures (`net_expnd`) in cents. */
  readonly spentCents: number;
  /** Outstanding bills (`outstanding_bills`) in cents; null when absent. */
  readonly outstandingBillsCents: number | null;
  /** Always null: NYC summary table carries no cash balance (never subtract raised - spent). */
  readonly openingCashCents: null;
  /** Always null: NYC summary table carries no cash balance (never subtract raised - spent). */
  readonly closingCashCents: null;
  readonly fromStatement: number | null;
  readonly toStatement: number | null;
  readonly sourceUrl: string;
};

export type NycOpenSummaryResult = {
  readonly summaries: readonly NycOpenCandidateSummary[];
  /** Whole-cycle `StateFiledReport` views (with `openingCashCents: null` and `closingCashCents: null`). */
  readonly reports: readonly StateFiledReport[];
  readonly dropped: Record<string, number>;
};

export type NycHolderRef = {
  readonly sourceKey: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly officeKey: string;
  readonly district: string | null;
  readonly current: boolean;
};

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(row: Record<string, unknown>, key: string): string {
  const val = row[key];
  if (typeof val === 'string') return oneSpace(val);
  if (typeof val === 'number' && Number.isFinite(val)) return String(val);
  return '';
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

function parseStatementNum(raw: string): number | null {
  return /^\d{1,3}$/u.test(raw) ? Number.parseInt(raw, 10) : null;
}

function parseCycleYear(elCycle: string): number | null {
  const match = /\b(20\d{2})\b/u.exec(elCycle);
  return match?.[1] !== undefined ? Number.parseInt(match[1], 10) : null;
}

/**
 * Parses rows from NYC Open Data `m3tj-a2pb` (regular cycles) or `ups9-zwkm` (special elections).
 * Keeps private raised (`net_cntns`) separate from public funds (`pubfnd_pmt`), preserves
 * `net_expnd`, `outstanding_bills`, and `to_stmt`, and ALWAYS leaves cash `null` (never subtracts).
 */
export function parseNycOpenSummaryRows(input: {
  readonly rows: readonly unknown[];
  readonly isSpecial?: boolean;
  readonly sourceUrl?: string;
  readonly asOfDate: string;
}): NycOpenSummaryResult {
  const isSpecial = input.isSpecial === true;
  const sourceUrl =
    input.sourceUrl ?? (isSpecial ? NYC_OPEN_SPECIAL_SUMMARY_URL : NYC_OPEN_SUMMARY_URL);
  const dropped: Record<string, number> = {};
  const byFiler = new Map<string, NycOpenCandidateSummary>();

  for (const raw of input.rows) {
    const row = asRecord(raw);
    if (row === null) {
      bump(dropped, 'row_invalid');
      continue;
    }
    const candId = str(row, 'cand_id');
    const elCycle = str(row, 'el_cycle');
    const electionYear = parseCycleYear(elCycle);
    const officeCode = str(row, 'office').toUpperCase();
    const rawName = str(row, 'cand_name').replace(ID_SUFFIX_RE, '').trim();

    if (candId === '' || elCycle === '' || electionYear === null || rawName === '') {
      bump(dropped, 'row_incomplete');
      continue;
    }
    if (looksPersonal(rawName)) {
      bump(dropped, 'personal_data_rejected');
      continue;
    }
    const officeDetail = Object.hasOwn(NYC_OFFICE_DETAILS, officeCode)
      ? NYC_OFFICE_DETAILS[officeCode]
      : undefined;
    if (officeDetail === undefined || nycOfficeType(officeCode) === null) {
      bump(dropped, 'office_not_covered');
      continue;
    }

    const raisedCents = parseMoneyCents(row['net_cntns']);
    const publicFundsCents = parseMoneyCents(row['pubfnd_pmt']) ?? 0;
    const spentCents = parseMoneyCents(row['net_expnd']);
    const outstandingBillsCents = parseMoneyCents(row['outstanding_bills']);

    if (raisedCents === null || spentCents === null) {
      bump(dropped, 'amounts_missing');
      continue;
    }
    if (spentCents < 0 || publicFundsCents < 0) {
      bump(dropped, 'negative_amount');
      continue;
    }

    const district = nycDistrict(officeCode, str(row, 'boro_dist'));
    const fromStatement = parseStatementNum(str(row, 'from_stmt'));
    const toStatement = parseStatementNum(str(row, 'to_stmt'));
    const filerId = isSpecial ? `${elCycle}-${candId}` : nycFilerId(String(electionYear), candId);

    const summary: NycOpenCandidateSummary = {
      filerId,
      candId,
      candidateName: rawName,
      electionCycle: elCycle,
      electionYear,
      isSpecial,
      officeCode,
      officeTypeId: officeDetail.officeTypeId,
      officeKey: officeDetail.officeKey,
      officeLabel: officeDetail.label,
      jurisdictionName: NYC_JURISDICTION_NAME,
      district,
      raisedCents,
      publicFundsCents,
      spentCents,
      outstandingBillsCents:
        outstandingBillsCents !== null && outstandingBillsCents >= 0 ? outstandingBillsCents : null,
      openingCashCents: null,
      closingCashCents: null,
      fromStatement,
      toStatement,
      sourceUrl,
    };

    const existing = byFiler.get(filerId);
    if (existing === undefined || (summary.toStatement ?? -1) > (existing.toStatement ?? -1)) {
      byFiler.set(filerId, summary);
    }
  }

  const summaries = [...byFiler.values()].sort((a, b) => byteOrder(a.filerId, b.filerId));
  const reports: StateFiledReport[] = summaries.map((s) => {
    const periodFrom = `${String(s.electionYear - 3)}-01-01`;
    const periodTo =
      input.asOfDate <= `${String(s.electionYear)}-12-31`
        ? input.asOfDate
        : `${String(s.electionYear)}-12-31`;
    return {
      filerId: s.filerId,
      reportId: `${s.electionCycle}:${s.candId}:stmt-${String(s.toStatement ?? 0)}`,
      reportName: `NYC CFB Cycle ${s.electionCycle} (through statement ${String(s.toStatement ?? 0)})`,
      periodFrom: periodFrom <= periodTo ? periodFrom : periodTo,
      periodTo,
      reportDate: input.asOfDate,
      openingCashCents: null,
      raisedCents: s.raisedCents,
      spentCents: s.spentCents,
      closingCashCents: null,
      debtsCents: s.outstandingBillsCents,
      loansIncludedInRaised: false,
      carryForwardIncludedInRaised: false,
      sourceUrl: s.sourceUrl,
    };
  });

  return { summaries, reports, dropped };
}

function candidateNameKeys(rawName: string): Set<string> {
  const keys = new Set<string>();
  const format = rawName.includes(',') ? 'last_first' : 'first_last';
  const parts = nameParts(rawName, format);
  if (parts.first_name !== null && parts.last_name !== null) {
    for (const r of nameKeyReadings({
      first: parts.first_name,
      middle: parts.middle_name,
      last: parts.last_name,
    })) {
      keys.add(r);
    }
  }
  const plain = nameKey(parts.first_name, parts.last_name);
  if (plain !== null) keys.add(plain);
  return keys;
}

/**
 * Matches NYC open summary candidates to sitting city officeholders by candidate name + specific
 * office (`mayor`, `public-advocate`, `comptroller`, `borough-president`, `city-council`) +
 * district / borough. Ambiguous collisions are held rather than auto-linked.
 */
export function matchNycSummariesToHolders(
  summaries: readonly NycOpenCandidateSummary[],
  holders: readonly NycHolderRef[],
): {
  readonly matched: readonly {
    readonly summary: NycOpenCandidateSummary;
    readonly holder: NycHolderRef;
  }[];
  readonly ambiguous: readonly NycOpenCandidateSummary[];
  readonly unmatched: readonly NycOpenCandidateSummary[];
} {
  const matched: { summary: NycOpenCandidateSummary; holder: NycHolderRef }[] = [];
  const ambiguous: NycOpenCandidateSummary[] = [];
  const unmatched: NycOpenCandidateSummary[] = [];

  for (const summary of summaries) {
    const keys = candidateNameKeys(summary.candidateName);
    const hits = holders.filter((h) => {
      if (!h.current) return false;
      if (h.officeKey !== summary.officeKey) return false;
      if ((h.district ?? null) !== (summary.district ?? null)) return false;
      const hKeys =
        h.firstName !== null && h.lastName !== null
          ? nameKeyReadings({ first: h.firstName, middle: null, last: h.lastName })
          : [];
      return hKeys.some((k) => keys.has(k));
    });
    if (hits.length === 1 && hits[0] !== undefined) {
      matched.push({ summary, holder: hits[0] });
    } else if (hits.length > 1) {
      ambiguous.push(summary);
    } else {
      unmatched.push(summary);
    }
  }
  return { matched, ambiguous, unmatched };
}

/**
 * Reads NYC Open Data campaign finance summary rows for a regular cycle (`m3tj-a2pb`) and
 * optionally special elections (`ups9-zwkm`).
 */
export async function readNycOpenSummaries(
  ctx: RunContext,
  opts: { readonly electionCycle?: string; readonly includeSpecial?: boolean } = {},
): Promise<NycOpenSummaryResult | null> {
  const cycle = opts.electionCycle ?? '2025';
  const regularUrl = `${NYC_OPEN_SUMMARY_URL}?${new URLSearchParams({ el_cycle: cycle, $limit: '5000' }).toString()}`;
  const regularBytes = await streamRequestBuffer(ctx.fetcher, {
    url: regularUrl,
    class: 'api',
    method: 'GET',
    state: 'NY',
    headers: { accept: 'application/json' },
  });
  if (regularBytes === null) return null;
  let regularJson: unknown;
  try {
    regularJson = JSON.parse(regularBytes.toString('utf8')) as unknown;
  } catch {
    return null;
  }
  if (!Array.isArray(regularJson)) return null;

  const regular = parseNycOpenSummaryRows({
    rows: regularJson,
    isSpecial: false,
    sourceUrl: NYC_OPEN_SUMMARY_URL,
    asOfDate: ctx.today,
  });

  if (opts.includeSpecial !== true) {
    return regular;
  }

  const specialBytes = await streamRequestBuffer(ctx.fetcher, {
    url: `${NYC_OPEN_SPECIAL_SUMMARY_URL}?${new URLSearchParams({ $limit: '5000' }).toString()}`,
    class: 'api',
    method: 'GET',
    state: 'NY',
    headers: { accept: 'application/json' },
  });
  if (specialBytes === null) {
    return regular;
  }
  let specialJson: unknown;
  try {
    specialJson = JSON.parse(specialBytes.toString('utf8')) as unknown;
  } catch {
    return regular;
  }
  if (!Array.isArray(specialJson)) {
    return regular;
  }
  const special = parseNycOpenSummaryRows({
    rows: specialJson,
    isSpecial: true,
    sourceUrl: NYC_OPEN_SPECIAL_SUMMARY_URL,
    asOfDate: ctx.today,
  });

  const dropped: Record<string, number> = { ...regular.dropped };
  for (const [k, v] of Object.entries(special.dropped)) {
    dropped[k] = (dropped[k] ?? 0) + v;
  }
  return {
    summaries: [...regular.summaries, ...special.summaries].sort((a, b) =>
      byteOrder(a.filerId, b.filerId),
    ),
    reports: [...regular.reports, ...special.reports],
    dropped,
  };
}
