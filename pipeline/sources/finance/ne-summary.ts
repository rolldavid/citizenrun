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

/** Control names on PoliticalRaceSearch.aspx. */
export const NE_CONTROLS = Object.freeze({
  electionYear: 'ctl00$ContentPlaceHolder$ddlElectionYear',
  office: 'ctl00$ContentPlaceHolder$ddlOffice',
  yearToShow: 'ctl00$ContentPlaceHolder$ddlYearToShow',
  searchButton: 'ctl00$ContentPlaceHolder$btnSearch',
  exportCsv: 'ctl00$ContentPlaceHolder$ucExport$ibtnCSV',
  // Short control ids also accepted by some vendor tenants.
  shortElectionYear: 'ddlElectionYear',
  shortOffice: 'ddlOffice',
  shortYearToShow: 'ddlYearToShow',
  shortSearchButton: 'btnSearch',
  shortExportCsv: 'ucExport$ibtnCSV',
});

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

/**
 * Builds the WebForms search postback fields for Nebraska `PoliticalRaceSearch.aspx`.
 * Always sets `ddlOffice=-2` AND `ddlYearToShow=-2` so the CSV export button renders!
 */
export function neSearchExtraFields(
  electionYearValue: string,
  formControls: readonly (readonly [string, string])[] = [],
): Record<string, string> {
  const findControl = (suffix: string, fallback: string): string =>
    formControls.find(([name]) => name === suffix || name.endsWith(`$${suffix}`))?.[0] ?? fallback;

  const yearField = findControl('ddlElectionYear', NE_CONTROLS.shortElectionYear);
  const officeField = findControl('ddlOffice', NE_CONTROLS.shortOffice);
  const yearToShowField = findControl('ddlYearToShow', NE_CONTROLS.shortYearToShow);
  const searchBtn = findControl('btnSearch', NE_CONTROLS.shortSearchButton);

  return {
    [yearField]: electionYearValue,
    [officeField]: '-2',
    [yearToShowField]: '-2',
    [searchBtn]: 'Search',
  };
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
      'jurisdiction',
      'county',
      'political_subdivision',
      'district_name',
    ]);
    const scope = classifyScope(office, rawJurisdiction === '' ? null : rawJurisdiction);
    const jurisdictionText = scope === 'local' && rawJurisdiction !== '' ? rawJurisdiction : null;

    const rawYear = validElectionCycleYear(
      pickCell(raw, ['election_year', 'election_cycle', 'election', 'cycle']),
      input.today,
    );
    const electionYear = rawYear !== null && rawYear <= currentYear ? rawYear : null;

    const baseRaised = parseMoneyCents(
      pickCell(raw, ['total_receipts', 'receipts', 'total_contributions', 'contributions']),
    );
    const inKind = parseMoneyCents(pickCell(raw, ['in_kind_contributions', 'in_kind', 'inkind']));
    const raisedRaw =
      baseRaised !== null && inKind !== null && !Object.hasOwn(raw, 'total_receipts')
        ? baseRaised + inKind
        : (baseRaised ?? inKind);
    const raisedCents = withholdNegative(raisedRaw, () => {
      counts.negativeWithheld += 1;
    });

    const spentCents = withholdNegative(
      parseMoneyCents(
        pickCell(raw, ['total_expenditures', 'expenditures', 'spending', 'total_disbursements']),
      ),
      () => {
        counts.negativeWithheld += 1;
      },
    );

    const reportDate = parseIsoDate(
      pickCell(raw, [
        'last_filed_date',
        'lastfileddate',
        'report_end_date',
        'period_end_date',
        'filed_date',
      ]),
      input.today,
    );
    let cashOnHandCents = withholdNegative(
      parseMoneyCents(
        pickCell(raw, ['cash_on_hand', 'ending_cash', 'ending_balance', 'cash_balance', 'cash']),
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
 * Executes the two-step ASP.NET WebForms search + CSV export for one election list value on
 * `PoliticalRaceSearch.aspx`, always sending `ddlOffice=-2` and `ddlYearToShow=-2`.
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
  const pageHtml = pageBuf.toString('utf8');
  const searchForm = readAspnetForm(pageHtml, NE_RACE_SEARCH_URL);
  if (searchForm === null) {
    return null;
  }
  // Step 2: POST search with ddlElectionYear, ddlOffice=-2, AND ddlYearToShow=-2.
  const extra = neSearchExtraFields(electionYearValue, searchForm.controls);
  const resultsBuf = await streamRequestBuffer(fetcher, {
    url: searchForm.action,
    class: 'adapter',
    method: 'POST',
    state: 'NE',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: formBody(exportFields(searchForm, '', 'grid', extra)),
  });
  if (resultsBuf === null) {
    return null;
  }
  const resultsHtml = resultsBuf.toString('utf8');
  const resultsForm = readAspnetForm(resultsHtml, searchForm.action);
  const target = neExportTarget(resultsHtml);
  if (resultsForm === null || target === null) {
    return null;
  }
  // Step 3: POST export button (`ucExport$ibtnCSV`) to download the CSV.
  const csvBuf = await streamRequestBuffer(fetcher, {
    url: resultsForm.action,
    class: 'adapter',
    method: 'POST',
    state: 'NE',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: formBody(
      exportFields(resultsForm, target, 'grid', {
        [`${target}.x`]: '1',
        [`${target}.y`]: '1',
      }),
    ),
  });
  return csvBuf === null ? null : csvBuf.toString('utf8');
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
  const years = electionYearValues ?? [String(currentYear), String(currentYear - 2)];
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
