// Illinois State Board of Elections (ISBE) bulk campaign-finance D-2 totals reader.
// Joins the five nightly open TSV files under
// `https://www.elections.il.gov/campaigndisclosuredatafiles/`:
// - `Candidates.txt`
// - `CanElections.txt`
// - `CmteCandidateLinks.txt`
// - `FiledDocs.txt`
// - `D2Totals.txt`
//
// Rules enforced:
// - Streams latin1 TSVs strictly in memory (`transientStream`) and DROPS all address/contact
//   columns (`Address1`, `Address2`, `City`, `State`, `Zip`, `Phone`, `Email`) at the door.
// - Drops every row with `Archived = True` (reports replaced by a correction/amendment).
// - Validates each quarter's four-figure identity (`BegFundsAvail + TotalReceipts - TotalExpend
//   === EndFundsAvail`) and verifies consecutive-quarter continuity (opening === prior closing).
// - Aggregates raised and spent by summing quarters of a cycle, and takes closing cash strictly
//   from `EndFundsAvail` of the newest quarter (never summing cash across quarters).
// - Holds every committee linked to two or more distinct candidate family names so joint/slate
//   committees are never misattributed to one candidate.
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../../lib/runner.ts';
import {
  aggregateCycleFiledReports,
  checkFiledReportBalance,
} from '../../money/state/filed-reports.ts';
import type {
  HeldFiledReport,
  PersonCycleFigures,
  StateFiledReport,
  StateWindow,
} from '../../money/state/types.ts';
import {
  byteOrder,
  oneSpace,
  parseIsoDate,
  parseMoneyCents,
  streamRequestBuffer,
} from '../finance/common.ts';

export const IL_SBE_BULK_BASE = 'https://www.elections.il.gov/campaigndisclosuredatafiles';
export const IL_SBE_CANDIDATES_TXT = `${IL_SBE_BULK_BASE}/Candidates.txt`;
export const IL_SBE_CAN_ELECTIONS_TXT = `${IL_SBE_BULK_BASE}/CanElections.txt`;
export const IL_SBE_CMTE_CANDIDATE_LINKS_TXT = `${IL_SBE_BULK_BASE}/CmteCandidateLinks.txt`;
export const IL_SBE_FILED_DOCS_TXT = `${IL_SBE_BULK_BASE}/FiledDocs.txt`;
export const IL_SBE_D2_TOTALS_TXT = `${IL_SBE_BULK_BASE}/D2Totals.txt`;
export const IL_SBE_DISCLOSURE_URL = 'https://www.elections.il.gov/CampaignDisclosure/';

/** Contact columns that must NEVER be read, stored, logged, or returned. */
export const IL_FORBIDDEN_CONTACT_COLUMNS: readonly string[] = [
  'Address1',
  'Address2',
  'City',
  'State',
  'Zip',
  'Phone',
  'Email',
];

export const IL_DEFAULT_ELECTION_YEARS = [2025, 2026, 2027] as const;

export type IlCandidateInfo = {
  readonly candidateId: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly office: string;
  readonly districtType: string;
  readonly district: string;
  readonly residenceCounty: string;
  readonly partyAffiliation: string;
  readonly elections: readonly { readonly electionType: string; readonly electionYear: number }[];
};

export type IlHeldMultiSurnameCommittee = {
  readonly committeeId: string;
  readonly candidateIds: readonly string[];
  readonly distinctSurnames: number;
};

export type IlContinuityBreak = {
  readonly committeeId: string;
  readonly previousReportId: string;
  readonly nextReportId: string;
  readonly previousClosingCents: number;
  readonly nextOpeningCents: number;
};

export type IlCandidateCycleSummary = {
  readonly candidateId: string;
  readonly committeeIds: readonly string[];
  readonly candidateName: string;
  readonly office: string;
  readonly districtType: string;
  readonly district: string;
  readonly residenceCounty: string;
  readonly electionYear: number;
  readonly figures: PersonCycleFigures;
  readonly inKindCents: number;
};

export type IlSbeBulkResult = {
  readonly candidates: readonly IlCandidateCycleSummary[];
  readonly reports: readonly StateFiledReport[];
  readonly heldReports: readonly HeldFiledReport[];
  readonly heldMultiSurnameCommittees: readonly IlHeldMultiSurnameCommittee[];
  readonly heldContinuityBreaks: readonly IlContinuityBreak[];
  readonly archivedDropped: number;
  readonly newestReceiptDate: string | null;
};

function decodeLatin1(bytes: Uint8Array): string {
  const text = Buffer.from(bytes).toString('latin1');
  return text.startsWith('\u00ef\u00bb\u00bf') ? text.slice(3) : text;
}

function parseTsv(bytes: Uint8Array): { readonly header: string[]; readonly rows: string[][] } {
  const raw = decodeLatin1(bytes);
  const lines = raw.split(/\r?\n/u).filter((line) => line.trim() !== '');
  if (lines.length === 0) {
    return { header: [], rows: [] };
  }
  const first = lines[0] ?? '';
  if (first.trimStart().startsWith('<')) {
    return { header: [], rows: [] };
  }
  const header = first.split('\t').map((h) => h.trim());
  const rows = lines.slice(1).map((line) => line.split('\t').map((c) => c.trim()));
  return { header, rows };
}

function makeColLookup(header: readonly string[]): (aliases: readonly string[]) => number {
  const map = new Map<string, number>();
  header.forEach((col, i) => {
    const key = col.trim().toUpperCase();
    if (key !== '' && !map.has(key)) {
      map.set(key, i);
    }
  });
  return (aliases) => {
    for (const alias of aliases) {
      const idx = map.get(alias.toUpperCase());
      if (idx !== undefined) return idx;
    }
    return -1;
  };
}

function cell(row: readonly string[], idx: number): string {
  return idx < 0 ? '' : oneSpace(row[idx] ?? '');
}

function isTruthyFlag(raw: string): boolean {
  const v = raw.trim().toLowerCase();
  return v === 'true' || v === '1' || v === 'y' || v === 'yes';
}

function normalizedSurname(lastName: string): string {
  return lastName
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/gu, '')
    .trim();
}

function cycleDateBounds(electionYear: number): { readonly from: string; readonly to: string } {
  // Odd-year consolidated elections (2025, 2027) run from the prior year through election year;
  // even-year general cycles (2026) run from Jan 1 of prior year through Dec 31 of election year.
  return {
    from: `${String(electionYear - 1)}-01-01`,
    to: `${String(electionYear)}-12-31`,
  };
}

/**
 * Joins all five Illinois SBE bulk TSV files in memory, dropping addresses at the door,
 * dropping `Archived = True` rows, holding multi-surname committees, checking single-quarter
 * balances and quarter-to-quarter opening/closing continuity, and aggregating quarterly D-2
 * reports into candidate cycle summaries.
 */
export function parseIlSbeBulkTables(input: {
  readonly candidatesBytes: Uint8Array;
  readonly canElectionsBytes: Uint8Array;
  readonly linksBytes: Uint8Array;
  readonly filedDocsBytes: Uint8Array;
  readonly d2TotalsBytes: Uint8Array;
  readonly electionYears?: readonly number[];
  readonly today: string;
}): IlSbeBulkResult {
  const allowedYears = new Set(input.electionYears ?? IL_DEFAULT_ELECTION_YEARS);

  // 1. Parse Candidates.txt (strictly dropping all address/contact columns at the door).
  const candTable = parseTsv(input.candidatesBytes);
  const cCol = makeColLookup(candTable.header);
  const iCandId = cCol(['ID', 'CandidateID']);
  const iFirst = cCol(['FirstName']);
  const iLast = cCol(['LastName']);
  const iOffice = cCol(['Office']);
  const iDistType = cCol(['DistrictType']);
  const iDist = cCol(['District']);
  const iCounty = cCol(['ResidenceCounty']);
  const iParty = cCol(['PartyAffiliation']);
  const iRedacted = cCol(['RedactionRequested']);

  const candidateMeta = new Map<string, Omit<IlCandidateInfo, 'elections'>>();
  for (const row of candTable.rows) {
    const candidateId = cell(row, iCandId);
    if (candidateId === '') continue;
    if (iRedacted >= 0 && isTruthyFlag(cell(row, iRedacted))) continue;
    const firstName = cell(row, iFirst);
    const lastName = cell(row, iLast);
    if (firstName === '' && lastName === '') continue;
    const rec = {
      candidateId,
      firstName,
      lastName,
      office: cell(row, iOffice),
      districtType: cell(row, iDistType),
      district: cell(row, iDist),
      residenceCounty: cell(row, iCounty),
      partyAffiliation: cell(row, iParty),
    };
    if (Object.values(rec).some((v) => looksPersonal(v))) continue;
    candidateMeta.set(candidateId, rec);
  }

  // 2. Parse CanElections.txt (all election types across allowed years: GP, GE, CP, CE, SP, SE).
  const elecTable = parseTsv(input.canElectionsBytes);
  const eCol = makeColLookup(elecTable.header);
  const iECandId = eCol(['CandidateID']);
  const iEType = eCol(['ElectionType']);
  const iEYear = eCol(['ElectionYear']);

  const electionsByCand = new Map<string, { electionType: string; electionYear: number }[]>();
  for (const row of elecTable.rows) {
    const candidateId = cell(row, iECandId);
    const yearRaw = cell(row, iEYear);
    if (candidateId === '' || !/^\d{4}$/u.test(yearRaw)) continue;
    const electionYear = Number.parseInt(yearRaw, 10);
    if (!allowedYears.has(electionYear)) continue;
    const electionType = cell(row, iEType).toUpperCase() || 'GE';
    const list = electionsByCand.get(candidateId) ?? [];
    if (!list.some((e) => e.electionYear === electionYear && e.electionType === electionType)) {
      list.push({ electionType, electionYear });
    }
    electionsByCand.set(candidateId, list);
  }

  // 3. Parse CmteCandidateLinks.txt and hold committees linked to 2+ distinct family names.
  const linksTable = parseTsv(input.linksBytes);
  const lCol = makeColLookup(linksTable.header);
  const iLCmteId = lCol(['CommitteeID']);
  const iLCandId = lCol(['CandidateID']);

  const candsByCmte = new Map<string, Set<string>>();
  for (const row of linksTable.rows) {
    const committeeId = cell(row, iLCmteId);
    const candidateId = cell(row, iLCandId);
    if (committeeId === '' || candidateId === '') continue;
    let set = candsByCmte.get(committeeId);
    if (set === undefined) {
      set = new Set();
      candsByCmte.set(committeeId, set);
    }
    set.add(candidateId);
  }

  const heldMultiSurnameCommittees: IlHeldMultiSurnameCommittee[] = [];
  const heldCommitteeIds = new Set<string>();
  const cmtesByCand = new Map<string, Set<string>>();

  for (const [committeeId, candIds] of [...candsByCmte.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    const surnames = new Set<string>();
    for (const cid of candIds) {
      const meta = candidateMeta.get(cid);
      if (meta !== undefined) {
        const sn = normalizedSurname(meta.lastName);
        if (sn !== '') surnames.add(sn);
      }
    }
    if (surnames.size >= 2) {
      heldCommitteeIds.add(committeeId);
      heldMultiSurnameCommittees.push({
        committeeId,
        candidateIds: [...candIds].sort(byteOrder),
        distinctSurnames: surnames.size,
      });
      continue;
    }
    for (const cid of candIds) {
      let set = cmtesByCand.get(cid);
      if (set === undefined) {
        set = new Set();
        cmtesByCand.set(cid, set);
      }
      set.add(committeeId);
    }
  }

  // 4. Parse FiledDocs.txt (receipt dates, period dates, and Archived flag).
  const docsTable = parseTsv(input.filedDocsBytes);
  const fCol = makeColLookup(docsTable.header);
  const iFDocId = fCol(['ID', 'FiledDocID']);
  const iFCmteId = fCol(['CommitteeID']);
  const iFRcvDate = fCol(['RcvDatetime', 'ReceivedDate', 'FiledDate']);
  const iFBeg = fCol(['RptPdBegDate', 'PeriodBegDate']);
  const iFEnd = fCol(['RptPdEndDate', 'PeriodEndDate']);
  const iFArchived = fCol(['Archived']);
  const iFDocName = fCol(['DocName', 'DocType']);

  type FiledDocMeta = {
    readonly docId: string;
    readonly committeeId: string;
    readonly receivedDate: string | null;
    readonly periodFrom: string | null;
    readonly periodTo: string | null;
    readonly archived: boolean;
    readonly docName: string | null;
  };

  const docsById = new Map<string, FiledDocMeta>();
  let newestReceiptDate: string | null = null;
  for (const row of docsTable.rows) {
    const docId = cell(row, iFDocId);
    if (docId === '') continue;
    const archived = iFArchived >= 0 && isTruthyFlag(cell(row, iFArchived));
    const receivedDate = parseIsoDate(cell(row, iFRcvDate), input.today);
    if (!archived && receivedDate !== null) {
      if (newestReceiptDate === null || receivedDate > newestReceiptDate) {
        newestReceiptDate = receivedDate;
      }
    }
    docsById.set(docId, {
      docId,
      committeeId: cell(row, iFCmteId),
      receivedDate,
      periodFrom: parseIsoDate(cell(row, iFBeg), input.today),
      periodTo: parseIsoDate(cell(row, iFEnd), input.today),
      archived,
      docName: cell(row, iFDocName) || null,
    });
  }

  // 5. Parse D2Totals.txt, dropping Archived = True rows and validating quarterly four figures.
  const d2Table = parseTsv(input.d2TotalsBytes);
  const dCol = makeColLookup(d2Table.header);
  const iDId = dCol(['ID']);
  const iDDocId = dCol(['FiledDocID', 'DocID']);
  const iDCmteId = dCol(['CommitteeID']);
  const iDBeg = dCol(['BegFundsAvail']);
  const iDReceipts = dCol(['TotalReceipts']);
  const iDInKind = dCol(['TotalInKind']);
  const iDExpend = dCol(['TotalExpend']);
  const iDEnd = dCol(['EndFundsAvail']);
  const iDPeriodFrom = dCol(['RptPdBegDate', 'PeriodBegDate']);
  const iDPeriodTo = dCol(['RptPdEndDate', 'PeriodEndDate']);
  const iDArchived = dCol(['Archived']);

  let archivedDropped = 0;
  const validReportsByCmte = new Map<string, StateFiledReport[]>();
  const inKindByReportId = new Map<string, number>();
  const heldReports: HeldFiledReport[] = [];

  for (const row of d2Table.rows) {
    const rowArchived = iDArchived >= 0 && isTruthyFlag(cell(row, iDArchived));
    const docId = cell(row, iDDocId) || cell(row, iDId);
    const docMeta = docId !== '' ? docsById.get(docId) : undefined;
    if (rowArchived || docMeta?.archived === true) {
      archivedDropped += 1;
      continue;
    }

    const committeeId = cell(row, iDCmteId) || docMeta?.committeeId || '';
    if (committeeId === '' || heldCommitteeIds.has(committeeId)) {
      continue;
    }

    const periodFrom =
      parseIsoDate(cell(row, iDPeriodFrom), input.today) ?? docMeta?.periodFrom ?? null;
    const periodTo = parseIsoDate(cell(row, iDPeriodTo), input.today) ?? docMeta?.periodTo ?? null;
    const reportDate = docMeta?.receivedDate ?? periodTo;

    const openingCashCents = parseMoneyCents(cell(row, iDBeg));
    const raisedCents = parseMoneyCents(cell(row, iDReceipts));
    const spentCents = parseMoneyCents(cell(row, iDExpend));
    const closingCashCents = parseMoneyCents(cell(row, iDEnd));
    const inKindCents = parseMoneyCents(cell(row, iDInKind)) ?? 0;

    if (
      periodFrom === null ||
      periodTo === null ||
      reportDate === null ||
      openingCashCents === null ||
      raisedCents === null ||
      spentCents === null ||
      closingCashCents === null
    ) {
      continue;
    }

    const reportId = docId !== '' ? docId : `${committeeId}:${periodFrom}:${periodTo}`;
    const report: StateFiledReport = {
      filerId: committeeId,
      reportId,
      reportName: docMeta?.docName ?? 'D-2 Quarterly Report',
      periodFrom,
      periodTo,
      reportDate,
      openingCashCents,
      raisedCents,
      spentCents,
      closingCashCents,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: false,
      sourceUrl: IL_SBE_DISCLOSURE_URL,
    };

    const verdict = checkFiledReportBalance(report, { requireAllFourFigures: true });
    if (!verdict.ok) {
      heldReports.push(verdict.held);
      continue;
    }

    const list = validReportsByCmte.get(committeeId) ?? [];
    list.push(report);
    validReportsByCmte.set(committeeId, list);
    inKindByReportId.set(reportId, inKindCents);
  }

  // 6. Check opening === previous closing continuity across consecutive quarters per committee.
  const heldContinuityBreaks: IlContinuityBreak[] = [];
  const brokenContinuityCommittees = new Set<string>();
  const allCleanReports: StateFiledReport[] = [];

  for (const [committeeId, list] of [...validReportsByCmte.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    const sorted = [...list].sort(
      (a, b) =>
        byteOrder(a.periodFrom, b.periodFrom) ||
        byteOrder(a.periodTo, b.periodTo) ||
        byteOrder(a.reportDate, b.reportDate) ||
        byteOrder(a.reportId, b.reportId),
    );
    let broken = false;
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const curr = sorted[i];
      if (prev === undefined || curr === undefined) continue;
      if (
        prev.closingCashCents !== null &&
        curr.openingCashCents !== null &&
        prev.closingCashCents !== curr.openingCashCents
      ) {
        broken = true;
        heldContinuityBreaks.push({
          committeeId,
          previousReportId: prev.reportId,
          nextReportId: curr.reportId,
          previousClosingCents: prev.closingCashCents,
          nextOpeningCents: curr.openingCashCents,
        });
      }
    }
    if (broken) {
      brokenContinuityCommittees.add(committeeId);
    } else {
      allCleanReports.push(...sorted);
    }
  }

  // 7. Aggregate quarterly D-2 reports per candidate & election year.
  const candidates: IlCandidateCycleSummary[] = [];
  for (const [candidateId, meta] of [...candidateMeta.entries()].sort(([a], [b]) =>
    byteOrder(a, b),
  )) {
    const cmteSet = cmtesByCand.get(candidateId);
    if (cmteSet === undefined || cmteSet.size === 0) continue;
    const committeeIds = [...cmteSet]
      .filter((id) => !brokenContinuityCommittees.has(id))
      .sort(byteOrder);
    if (committeeIds.length === 0) continue;

    const elections = electionsByCand.get(candidateId) ?? [];
    const years = [...new Set(elections.map((e) => e.electionYear))].sort((a, b) => a - b);

    for (const electionYear of years) {
      const { from, to } = cycleDateBounds(electionYear);
      const window: StateWindow = {
        rule: 'two_year_dated',
        cycle: electionYear,
        from,
        to,
        chamber: null,
        filerIds: committeeIds,
      };
      const agg = aggregateCycleFiledReports(committeeIds, window, allCleanReports, {
        requireAllFourFigures: true,
      });
      if (agg.figures === null) continue;
      const inKindCents = agg.figures.reportIds.reduce(
        (sum, id) => sum + (inKindByReportId.get(id) ?? 0),
        0,
      );
      candidates.push({
        candidateId,
        committeeIds,
        candidateName: `${meta.lastName}, ${meta.firstName}`.replace(/^,\s*|,\s*$/gu, ''),
        office: meta.office,
        districtType: meta.districtType,
        district: meta.district,
        residenceCounty: meta.residenceCounty,
        electionYear,
        figures: agg.figures,
        inKindCents,
      });
    }
  }

  return {
    candidates,
    reports: allCleanReports,
    heldReports,
    heldMultiSurnameCommittees,
    heldContinuityBreaks,
    archivedDropped,
    newestReceiptDate,
  };
}

async function fetchIlBulkBytes(ctx: RunContext, url: string): Promise<Uint8Array | null> {
  return streamRequestBuffer(ctx.fetcher, {
    url,
    class: 'dataset',
    method: 'GET',
    state: 'IL',
    transientStream: true,
    maxBytes: 120_000_000,
  });
}

/**
 * Streams all five Illinois SBE bulk TSV files strictly in memory (`transientStream: true`),
 * discards all address columns at parse time, and returns balanced candidate cycle summaries.
 */
export async function readIlSbeFiledReports(
  ctx: RunContext,
  opts: { readonly electionYears?: readonly number[] } = {},
): Promise<IlSbeBulkResult | null> {
  const [candidatesBytes, canElectionsBytes, linksBytes, filedDocsBytes, d2TotalsBytes] =
    await Promise.all([
      fetchIlBulkBytes(ctx, IL_SBE_CANDIDATES_TXT),
      fetchIlBulkBytes(ctx, IL_SBE_CAN_ELECTIONS_TXT),
      fetchIlBulkBytes(ctx, IL_SBE_CMTE_CANDIDATE_LINKS_TXT),
      fetchIlBulkBytes(ctx, IL_SBE_FILED_DOCS_TXT),
      fetchIlBulkBytes(ctx, IL_SBE_D2_TOTALS_TXT),
    ]);
  if (
    candidatesBytes === null ||
    canElectionsBytes === null ||
    linksBytes === null ||
    filedDocsBytes === null ||
    d2TotalsBytes === null
  ) {
    return null;
  }
  return parseIlSbeBulkTables({
    candidatesBytes,
    canElectionsBytes,
    linksBytes,
    filedDocsBytes,
    d2TotalsBytes,
    ...(opts.electionYears === undefined ? {} : { electionYears: opts.electionYears }),
    today: ctx.today,
  });
}
