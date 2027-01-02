// Nebraska Accountability and Disclosure Commission campaign-finance race summary reader
// (`PoliticalRaceSearch.aspx` ASP.NET WebForms postback -> CSV export).
//
// Critical rules enforced here:
// - MUST pass `ddlYearToShow=-2` alongside `ddlOffice=-2` and `ddlElectionYear` on the search
//   postback — without `ddlYearToShow=-2`, the CSV export control `ucExport$ibtnCSV` never appears!
// - Supports both state races (Unicameral Legislature LD 1–49 + statewide offices) and local races
//   (county, city, school, and power district races).
// - Keeps latest filing per committee/transaction ID when `Amended=Y` appears, drops transfers,
//   caps election years at `today`'s year, withholds negative amounts as null (never clamping to
//   0), and drops all personal contact columns (email, phone, home address).
import { parse } from 'csv-parse/sync';
import type { ContestJurisdiction, ContestOffice } from '../../filings/types.ts';
import {
  exportFields,
  formBody,
  pageHasTarget,
  readAspnetForm,
} from '../../lib/fetch/recipes/aspnet-export.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import type { StateFiledReport } from '../../money/state/types.ts';
import type { FinanceAdapter, FinanceBalance, FinanceEdition } from '../finance.ts';
import {
  datedCashBalance,
  ensureSummaryEdition,
  formatCandidateName,
  isTransferText,
  normaliseDistrictToken,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  readStoredSummaryBalances,
  resolveSummaryOffice,
  streamRequestBuffer,
  validElectionCycleYear,
  withholdNegative,
} from './common.ts';
import type {
  FinanceSummaryCounts,
  FinanceSummaryRow,
  FinanceSummaryScope,
  StoredSummaryPayload,
} from './types.ts';
import { emptySummaryCounts } from './types.ts';
import { sortSummaryRows } from './vendor-portal.ts';

export const SOURCE_IDS = ['ne-nadc-cf'] as const;
export const NE_SUMMARY_SOURCE_ID = 'ne-nadc-cf';
export const NE_SUMMARY_DATASET = 'ne-nadc-cf-summary';
export const NE_RACE_SEARCH_URL =
  'https://nadc-e.nebraska.gov/PublicSite/SearchPages/PoliticalRaceSearch.aspx';

/** Control names on PoliticalRaceSearch.aspx (current `ctl00$Content$` master prefix). */
export const NE_CONTROLS = Object.freeze({
  committeeType: 'ctl00$Content$ddlCommitteeType',
  election: 'ctl00$Content$ddlElection',
  electionYear: 'ctl00$Content$ddlElectionYear',
  jurisdictionType: 'ctl00$Content$ddlJurisdictionType',
  jurisdiction: 'ctl00$Content$ddlJurisdiction',
  office: 'ctl00$Content$ddlOffice',
  yearToShow: 'ctl00$Content$ddlYearToShow',
  searchButton: 'ctl00$Content$btnSearch',
  exportCsv: 'ctl00$Content$ucExport$ibtnCSV',
  // Short control ids also accepted when form controls omit the master prefix.
  shortCommitteeType: 'ddlCommitteeType',
  shortElection: 'ddlElection',
  shortElectionYear: 'ddlElectionYear',
  shortJurisdictionType: 'ddlJurisdictionType',
  shortJurisdiction: 'ddlJurisdiction',
  shortOffice: 'ddlOffice',
  shortYearToShow: 'ddlYearToShow',
  shortSearchButton: 'btnSearch',
  shortExportCsv: 'ucExport$ibtnCSV',
});

/** Nebraska NADC `ddlElection` values by election year (statewide and Lincoln municipal). */
export const NE_ELECTION_IDS: Readonly<Record<string, string>> = Object.freeze({
  '2026': '57',
  '2027': '70',
  '2028': '71',
});

const NE_POWER_DISTRICT_CUE = /\b(?:public\s+power|power(?:\s+and\s+irrigation)?\s+district)\b/iu;
const NE_AT_LARGE_CUE = /\bat[\s-]*large\b/iu;

/**
 * True when a Nebraska row belongs to a Public Power District that is NOT elected at large
 * (subdivision/conditioned power districts are excluded from general office totals).
 */
export function isExcludedNePowerDistrict(
  office: string,
  jurisdiction: string | null,
  district: string | null,
): boolean {
  const combined = `${office} ${jurisdiction ?? ''}`.trim();
  if (!NE_POWER_DISTRICT_CUE.test(combined)) {
    return false;
  }
  return !NE_AT_LARGE_CUE.test(`${office} ${district ?? ''}`);
}

export const NE_STATEWIDE_MAP: Readonly<Record<string, string>> = Object.freeze({
  Governor: 'governor',
  'Lieutenant Governor': 'statewide-executive-other',
  'Secretary of State': 'secretary-of-state',
  'Attorney General': 'attorney-general',
  'State Treasurer': 'state-treasurer',
  'Auditor of Public Accounts': 'statewide-executive-other',
  'State Auditor': 'statewide-executive-other',
  'Public Service Commissioner': 'utility-commission',
});

const NE_STATE_OFFICE_CUE =
  /^(?:governor|lieutenant\s+governor|secretary\s+of\s+state|attorney\s+general|state\s+treasurer|auditor|state\s+auditor|public\s+service|legislature|state\s+senat|unicameral)/iu;

function findNeControl(
  formControls: readonly (readonly [string, string])[],
  suffix: string,
  fallback: string,
): string {
  return (
    formControls.find(([name]) => name === suffix || name.endsWith(`$${suffix}`))?.[0] ?? fallback
  );
}

/**
 * Builds the WebForms search postback fields for Nebraska `PoliticalRaceSearch.aspx`.
 * Always sets `ddlOffice=-2` AND `ddlYearToShow=-2` so the CSV export button renders, and uses the
 * `ctl00$Content$` control prefix when matching live cascading controls.
 */
export function neSearchExtraFields(
  electionValue: string,
  formControls: readonly (readonly [string, string])[] = [],
): Record<string, string> {
  const hasElectionDropdown = formControls.some(
    ([name]) => name === 'ddlElection' || name.endsWith('$ddlElection'),
  );
  const hasCommitteeType = formControls.some(
    ([name]) => name === 'ddlCommitteeType' || name.endsWith('$ddlCommitteeType'),
  );
  const hasJurisdictionType = formControls.some(
    ([name]) => name === 'ddlJurisdictionType' || name.endsWith('$ddlJurisdictionType'),
  );
  const hasJurisdiction = formControls.some(
    ([name]) => name === 'ddlJurisdiction' || name.endsWith('$ddlJurisdiction'),
  );

  const officeField = findNeControl(
    formControls,
    'ddlOffice',
    hasElectionDropdown ? NE_CONTROLS.office : NE_CONTROLS.shortOffice,
  );
  const yearToShowField = findNeControl(
    formControls,
    'ddlYearToShow',
    hasElectionDropdown ? NE_CONTROLS.yearToShow : NE_CONTROLS.shortYearToShow,
  );
  const searchBtn = findNeControl(
    formControls,
    'btnSearch',
    hasElectionDropdown ? NE_CONTROLS.searchButton : NE_CONTROLS.shortSearchButton,
  );

  const fields: Record<string, string> = {};
  if (hasCommitteeType) {
    fields[findNeControl(formControls, 'ddlCommitteeType', NE_CONTROLS.committeeType)] = '3';
  }
  if (hasElectionDropdown) {
    fields[findNeControl(formControls, 'ddlElection', NE_CONTROLS.election)] =
      NE_ELECTION_IDS[electionValue] ?? electionValue;
  } else {
    fields[findNeControl(formControls, 'ddlElectionYear', NE_CONTROLS.shortElectionYear)] =
      electionValue;
  }
  if (hasJurisdictionType) {
    fields[findNeControl(formControls, 'ddlJurisdictionType', NE_CONTROLS.jurisdictionType)] = '2';
  }
  if (hasJurisdiction) {
    fields[findNeControl(formControls, 'ddlJurisdiction', NE_CONTROLS.jurisdiction)] = '99';
  }
  fields[officeField] = '-2';
  fields[yearToShowField] = '-2';
  fields[searchBtn] = 'Search';
  return fields;
}

/** Finds the CSV export control UniqueID on the post-search results page. */
export function neExportTarget(html: string): string | null {
  if (pageHasTarget(html, NE_CONTROLS.exportCsv)) {
    return NE_CONTROLS.exportCsv;
  }
  if (pageHasTarget(html, NE_CONTROLS.shortExportCsv)) {
    return NE_CONTROLS.shortExportCsv;
  }
  const match = /name="([^"]*ucExport\$ibtnCSV)"/iu.exec(html);
  return match?.[1] ?? null;
}

function normaliseHeader(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/gu, '$1_$2')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, '_')
    .replace(/^_|_$/gu, '');
}

function pickCell(row: Readonly<Record<string, string>>, keys: readonly string[]): string {
  for (const key of keys) {
    const val = row[key];
    if (val !== undefined && val.trim() !== '') {
      return oneSpace(val);
    }
  }
  return '';
}

function classifyScope(office: string, jurisdiction: string | null): FinanceSummaryScope {
  if (NE_STATE_OFFICE_CUE.test(office)) {
    return 'state';
  }
  if (jurisdiction !== null && !/^state(?:\s+of\s+nebraska)?$/iu.test(jurisdiction)) {
    return 'local';
  }
  return 'local';
}

/**
 * Parses the 24-column Nebraska `PoliticalRaceSearch.aspx` CSV export into state and local summary
 * rows.
 * - Reads only non-personal columns (never email, phone, or street address).
 * - Deduplicates amended filings by committee/transaction ID (keeping latest filed date and
 *   `Amended=Y` over original).
 * - Withholds negative amounts as null (never clamping to 0) and holds undated cash as null.
 */
export function parseNeRaceCsv(input: {
  readonly csvText: string;
  readonly today: string;
  readonly sourceUrl?: string;
  readonly counts?: FinanceSummaryCounts;
}): FinanceSummaryRow[] {
  const counts = input.counts ?? emptySummaryCounts();
  if (input.csvText.trim() === '') {
    return [];
  }
  let records: Record<string, string>[];
  try {
    records = parse<Record<string, string>>(input.csvText, {
      columns: (header: string[]) => header.map(normaliseHeader),
      skip_empty_lines: true,
      relax_column_count: true,
      bom: true,
    });
  } catch {
    return [];
  }

  const currentYear = Number(input.today.slice(0, 4));
  const sourceUrl = input.sourceUrl ?? NE_RACE_SEARCH_URL;

  type CandidateEntry = {
    readonly row: FinanceSummaryRow;
    readonly filedDate: string;
    readonly amended: boolean;
  };
  const byKey = new Map<string, CandidateEntry>();

  for (const raw of records) {
    counts.rowsRead += 1;
    const txType = pickCell(raw, ['transaction_type', 'record_type', 'filing_type']);
    if (txType !== '' && isTransferText(txType)) {
      counts.transfersDropped += 1;
      continue;
    }
    const filerId = pickCell(raw, ['committee_id', 'filer_id', 'org_id', 'candidate_id', 'id']);
    const office = pickCell(raw, ['office', 'office_sought', 'office_name', 'race']);
    if (filerId === '' || office === '') {
      counts.incompleteSkipped += 1;
      continue;
    }
    const filerName = formatCandidateName(
      raw['candidate_first_name'] ?? raw['first_name'],
      raw['candidate_last_name'] ?? raw['last_name'],
      raw['candidate_name'] ?? raw['committee_name'] ?? raw['filer_name'],
    );
    if (filerName === null) {
      counts.personalDataRejected += 1;
      continue;
    }

    const rawDistrict = pickCell(raw, ['district', 'legislative_district', 'subdistrict']) || null;
    const district = normaliseDistrictToken(rawDistrict ?? office);
    const rawJurisdiction = pickCell(raw, [
      'place',
      'jurisdiction',
      'county',
      'political_subdivision',
      'district_name',
    ]);
    if (
      isExcludedNePowerDistrict(
        office,
        rawJurisdiction === '' ? null : rawJurisdiction,
        rawDistrict,
      )
    ) {
      counts.incompleteSkipped += 1;
      continue;
    }
    const scope = classifyScope(office, rawJurisdiction === '' ? null : rawJurisdiction);
    const jurisdictionText = scope === 'local' && rawJurisdiction !== '' ? rawJurisdiction : null;

    const rawYear = validElectionCycleYear(
      pickCell(raw, ['election_year', 'election_cycle', 'election', 'cycle']),
      input.today,
    );
    const electionYear = rawYear !== null && rawYear <= currentYear ? rawYear : null;

    const baseRaised = parseMoneyCents(
      pickCell(raw, [
        'receipts_from_all_sources',
        'total_receipts',
        'receipts',
        'total_contributions',
        'contributions',
      ]),
    );
    const inKind = parseMoneyCents(pickCell(raw, ['in_kind_contributions', 'in_kind', 'inkind']));
    const raisedRaw =
      baseRaised !== null &&
      inKind !== null &&
      !Object.hasOwn(raw, 'total_receipts') &&
      !Object.hasOwn(raw, 'receipts_from_all_sources')
        ? baseRaised + inKind
        : (baseRaised ?? inKind);
    const raisedCents = withholdNegative(raisedRaw, () => {
      counts.negativeWithheld += 1;
    });

    // Note: Nebraska reports "expenditures and unpaid bills"; raised minus spent is not cash.
    const spentCents = withholdNegative(
      parseMoneyCents(
        pickCell(raw, [
          'expenditures_and_unpaid_bills',
          'total_expenditures_and_unpaid_bills',
          'total_expenditures',
          'expenditures',
          'spending',
          'total_disbursements',
        ]),
      ),
      () => {
        counts.negativeWithheld += 1;
      },
    );

    const reportDate = parseIsoDate(
      pickCell(raw, [
        'last_filed_date',
        'lastfileddate',
        'last_filed_day',
        'report_end_date',
        'period_end_date',
        'filed_date',
      ]),
      input.today,
    );
    let cashOnHandCents = withholdNegative(
      parseMoneyCents(
        pickCell(raw, ['cash_balance', 'cash_on_hand', 'ending_cash', 'ending_balance', 'cash']),
      ),
      () => {
        counts.negativeWithheld += 1;
      },
    );
    if (cashOnHandCents !== null && reportDate === null) {
      counts.undatedCashHeld += 1;
      cashOnHandCents = null;
    }

    const amendedVal = pickCell(raw, ['amended', 'is_amended']);
    const amended = /^(?:y|yes|true|1)$/iu.test(amendedVal);
    const txKey =
      pickCell(raw, ['transaction_id', 'filing_id']) || `${filerId}|${office}|${district ?? ''}`;

    const row: FinanceSummaryRow = {
      state: 'NE',
      sourceId: NE_SUMMARY_SOURCE_ID,
      scope,
      filerId,
      filerName,
      officeText: `${office}|${district ?? ''}|${jurisdictionText ?? ''}`,
      district,
      jurisdictionText,
      electionYear,
      raisedCents,
      spentCents,
      cashOnHandCents,
      reportDate: cashOnHandCents === null ? null : reportDate,
      sourceUrl,
    };

    const existing = byKey.get(txKey);
    if (existing !== undefined) {
      counts.duplicatesRemoved += 1;
      const filed = reportDate ?? '';
      const isNewer =
        filed > existing.filedDate ||
        (filed === existing.filedDate && amended && !existing.amended);
      if (!isNewer) {
        continue;
      }
    }
    byKey.set(txKey, { row, filedDate: reportDate ?? '', amended });
  }

  const out = sortSummaryRows([...byKey.values()].map((entry) => entry.row));
  counts.rowsEmitted += out.length;
  return out;
}

export function resolveNeFinanceOffice(
  officeText: string,
  offices: readonly ContestOffice[],
  jurisdictions?: readonly ContestJurisdiction[],
): string | null {
  return resolveSummaryOffice({
    state: 'NE',
    officeText,
    offices,
    ...(jurisdictions === undefined ? {} : { jurisdictions }),
    statewideMap: NE_STATEWIDE_MAP,
    houseLabels: [],
    // Nebraska has a unicameral Legislature (State Senator / LD).
    senateLabels: ['State Senator', 'State Legislature', 'Legislature', 'LD'],
  });
}

/**
 * Executes the ASP.NET WebForms search + CSV export sequence for one election on
 * `PoliticalRaceSearch.aspx`:
 * - When the page presents the cascading `ctl00$Content$` dropdowns (`ddlCommitteeType`,
 *   `ddlElection`, `ddlJurisdictionType`, `ddlJurisdiction`), posts them in sequence
 *   (`3`, election id, `2`, `99`), then posts `ddlOffice=-2`, `ddlYearToShow=-2` with
 *   `btnSearch`, then exports via `ucExport$ibtnCSV.x/.y`.
 * - Falls back to the two-step postback when the form exposes only `ddlElectionYear`.
 */
export async function fetchNeRaceCsvForElection(
  fetcher: Pick<Fetcher, 'stream'>,
  electionYearValue: string,
): Promise<string | null> {
  // Step 1: GET initial search page to read ViewState / EventValidation.
  const pageBuf = await streamRequestBuffer(fetcher, {
    url: NE_RACE_SEARCH_URL,
    class: 'adapter',
    method: 'GET',
    state: 'NE',
  });
  if (pageBuf === null) {
    return null;
  }
  let currentHtml = pageBuf.toString('utf8');
  let currentForm = readAspnetForm(currentHtml, NE_RACE_SEARCH_URL);
  if (currentForm === null) {
    return null;
  }

  const postStep = async (
    target: string,
    extra: Readonly<Record<string, string>>,
  ): Promise<boolean> => {
    if (currentForm === null) return false;
    const buf = await streamRequestBuffer(fetcher, {
      url: currentForm.action,
      class: 'adapter',
      method: 'POST',
      state: 'NE',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: formBody(exportFields(currentForm, target, 'grid', extra)),
    });
    if (buf === null) return false;
    currentHtml = buf.toString('utf8');
    currentForm = readAspnetForm(currentHtml, currentForm.action);
    return currentForm !== null;
  };

  const hasCascading = currentForm.controls.some(
    ([name]) =>
      name === 'ddlCommitteeType' ||
      name.endsWith('$ddlCommitteeType') ||
      name === 'ddlElection' ||
      name.endsWith('$ddlElection'),
  );

  if (hasCascading) {
    const electionId = NE_ELECTION_IDS[electionYearValue] ?? electionYearValue;
    const committeeField = findNeControl(
      currentForm.controls,
      'ddlCommitteeType',
      NE_CONTROLS.committeeType,
    );
    if (!(await postStep(committeeField, { [committeeField]: '3' }))) return null;

    const electionField = findNeControl(currentForm.controls, 'ddlElection', NE_CONTROLS.election);
    if (
      !(await postStep(electionField, {
        [committeeField]: '3',
        [electionField]: electionId,
      }))
    ) {
      return null;
    }

    const jurTypeField = findNeControl(
      currentForm.controls,
      'ddlJurisdictionType',
      NE_CONTROLS.jurisdictionType,
    );
    if (
      !(await postStep(jurTypeField, {
        [committeeField]: '3',
        [electionField]: electionId,
        [jurTypeField]: '2',
      }))
    ) {
      return null;
    }

    const jurField = findNeControl(
      currentForm.controls,
      'ddlJurisdiction',
      NE_CONTROLS.jurisdiction,
    );
    if (
      !(await postStep(jurField, {
        [committeeField]: '3',
        [electionField]: electionId,
        [jurTypeField]: '2',
        [jurField]: '99',
      }))
    ) {
      return null;
    }

    const searchBtn = findNeControl(currentForm.controls, 'btnSearch', NE_CONTROLS.searchButton);
    const extra = neSearchExtraFields(electionId, currentForm.controls);
    if (!(await postStep(searchBtn, extra))) return null;
  } else {
    // Two-step form with ddlElectionYear, ddlOffice=-2, and ddlYearToShow=-2.
    const extra = neSearchExtraFields(electionYearValue, currentForm.controls);
    if (!(await postStep('', extra))) return null;
  }

  const target = neExportTarget(currentHtml);
  if (target === null) {
    return null;
  }
  // Final step: POST export button (`ucExport$ibtnCSV`) to download the CSV.
  const csvBuf = await streamRequestBuffer(fetcher, {
    url: currentForm.action,
    class: 'adapter',
    method: 'POST',
    state: 'NE',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: formBody(
      exportFields(currentForm, target, 'grid', {
        [`${target}.x`]: '1',
        [`${target}.y`]: '1',
      }),
    ),
  });
  return csvBuf === null ? null : csvBuf.toString('utf8');
}

/**
 * Converts Nebraska NADC summary rows into `StateFiledReport` records.
 * Never computes cash from raised minus spent (Nebraska reports expenditures + unpaid bills),
 * and leaves `closingCashCents` null whenever the source provides no explicit filing date.
 */
export function buildNeFiledReports(
  rows: readonly FinanceSummaryRow[],
  today: string,
): StateFiledReport[] {
  const defaultYear = Number(today.slice(0, 4));
  const raw: StateFiledReport[] = [];
  for (const row of rows) {
    if (row.raisedCents === null && row.spentCents === null && row.cashOnHandCents === null) {
      continue;
    }
    const year = row.electionYear ?? defaultYear;
    const periodFrom = `${String(year - 1)}-01-01`;
    const yearEnd = `${String(year)}-12-31`;
    const periodTo = row.reportDate ?? (yearEnd > today ? today : yearEnd);
    if (periodFrom > periodTo) continue;
    raw.push({
      filerId: row.filerId,
      reportId: `ne-nadc:${row.filerId}:${String(year)}:${periodTo}`,
      periodFrom,
      periodTo,
      reportDate: row.reportDate ?? today,
      openingCashCents: null,
      raisedCents: row.raisedCents ?? 0,
      spentCents: row.spentCents ?? 0,
      closingCashCents: row.reportDate === null ? null : row.cashOnHandCents,
      loansIncludedInRaised: null,
      carryForwardIncludedInRaised: null,
      sourceUrl: row.sourceUrl,
    });
  }
  return validateFiledReports(raw).valid;
}

/**
 * Reads Nebraska NADC race summaries across the requested election years and returns validated
 * `StateFiledReport` records with zero contact PII.
 */
export async function readNeFiledReports(
  ctx: RunContext,
  opts: { readonly electionYears?: readonly number[] } = {},
): Promise<{
  readonly summaries: readonly FinanceSummaryRow[];
  readonly reports: readonly StateFiledReport[];
}> {
  const currentYear = Number(ctx.today.slice(0, 4));
  const years =
    opts.electionYears !== undefined && opts.electionYears.length > 0
      ? opts.electionYears.map((y) => String(y))
      : Object.keys(NE_ELECTION_IDS).filter((y) => Number(y) <= currentYear);
  const queryValues = years.length > 0 ? years : [String(currentYear)];
  const counts = emptySummaryCounts();
  const summaries: FinanceSummaryRow[] = [];
  for (const yearVal of queryValues) {
    const csvText = await fetchNeRaceCsvForElection(ctx.fetcher, yearVal);
    if (csvText === null) continue;
    summaries.push(...parseNeRaceCsv({ csvText, today: ctx.today, counts }));
  }
  const sorted = sortSummaryRows(summaries);
  const reports = buildNeFiledReports(sorted, ctx.today);
  return { summaries: sorted, reports };
}

async function fetchNeSummaryPayload(
  ctx: RunContext,
  electionYearValues: readonly string[],
): Promise<StoredSummaryPayload | null> {
  const counts = emptySummaryCounts();
  const summaries: FinanceSummaryRow[] = [];
  for (const yearVal of electionYearValues) {
    const csvText = await fetchNeRaceCsvForElection(ctx.fetcher, yearVal);
    if (csvText === null) {
      continue;
    }
    summaries.push(...parseNeRaceCsv({ csvText, today: ctx.today, counts }));
  }
  if (summaries.length === 0) {
    return null;
  }
  const sorted = sortSummaryRows(summaries);
  const balances: FinanceBalance[] = [];
  for (const row of sorted) {
    const balance = datedCashBalance(row, ctx.today);
    if (balance !== null) {
      balances.push(balance);
    }
  }
  ctx.log.info('ne_finance.summary', { ...counts, balances: balances.length });
  return {
    sourceId: NE_SUMMARY_SOURCE_ID,
    state: 'NE',
    fetchedOn: ctx.today,
    balances,
    summaries: sorted,
  };
}

export function ensureNeFinanceEdition(
  ctx: RunContext,
  electionYearValues?: readonly string[],
): Promise<FinanceEdition | null> {
  const currentYear = Number(ctx.today.slice(0, 4));
  const defaultIds = Object.entries(NE_ELECTION_IDS)
    .filter(([year]) => Number(year) <= currentYear)
    .map(([, id]) => id);
  const years =
    electionYearValues ??
    (defaultIds.length > 0 ? defaultIds : [String(currentYear), String(currentYear - 2)]);
  return ensureSummaryEdition({
    ctx,
    dataset: NE_SUMMARY_DATASET,
    sourceUrl: NE_RACE_SEARCH_URL,
    freshDays: 1,
    fetchPayload: () => fetchNeSummaryPayload(ctx, years),
  });
}

export function createNeNadcFinance(): FinanceAdapter {
  return {
    id: NE_SUMMARY_SOURCE_ID,
    state: 'NE',
    async *balances(ctx) {
      const edition = await ensureNeFinanceEdition(ctx);
      yield* readStoredSummaryBalances(ctx, edition);
    },
    async *registrations() {},
  };
}

export const neNadcFinance: FinanceAdapter = createNeNadcFinance();
