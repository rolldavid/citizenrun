// PIPE-money-spending: spending by others naming a covered candidate (independent expenditures,
// communication costs, electioneering communications), with the per-spender cut-off, the screen
// and the held-spender rule (D-583 item 1), and the facts each spender's filer row and comparison
// need. Pure: every input is an argument; statuses and coverage ends are injected as functions.
import { moneyRowKey } from '@citizenrun/shared/funding';
import { BMoneyReceiptSchema } from '@citizenrun/shared/kinds';
import type { FundingFiles } from '../lib/data-files.ts';
import { byteOrder, docqueryUrl, filesOf, throughOf } from './direct.ts';
import type { SourceRow } from './direct.ts';
import { cycleOfYear } from './period.ts';
import type {
  BMoneyReceipt,
  CmRow,
  CommCostRow,
  CommitteeTxnRow,
  CoverageEndFn,
  EcRow,
  FederalElection,
  IeNoticeRow,
  LinkQueueItem,
} from './types.ts';

/** A committee's spending status for a cycle (PIPE-money-status). */
export type SpendStatus =
  'complete' | 'partial' | 'over_itemised' | 'held' | 'no_report' | 'not_yet_due';

export type SpenderFacts = {
  committeeId: string;
  cycle: number;
  periodicCents: number;
  periodicThrough: string | null;
  noticeCentsAfterCutoff: number | null;
  totalCents: number;
  candidateCount: number;
  held: boolean;
  heldReason: 'screen' | 'owner_hold' | null;
  reportedCents: number | null;
  reportedThrough: string | null;
};

/**
 * An electioneering row. The 2026 file carries no file number, only the disbursement's image
 * number, so a row is keyed by its file number when it has one and by its image number otherwise.
 */
export type EcInputRow = Omit<EcRow, 'fileNumber'> & {
  fileNumber: number | null;
  imageNumber?: string | number | null;
};

/** A held spender or a spender that may be a person, for the owner (ids and counts only). */
export type HeldSpenderItem = Omit<LinkQueueItem, 'kind'> & { kind: 'held_spender' };

export type SpendingInputs = {
  loadedCycles: readonly number[];
  /** Types 24E, 24A, 24F and 24N; any other type is ignored (24C is party money). */
  pas2: readonly CommitteeTxnRow[];
  ie: readonly IeNoticeRow[];
  commCosts: readonly CommCostRow[];
  ec: readonly EcInputRow[];
  /** Keyed `${cycle}|${committeeId}`, every loaded cycle. */
  cm: ReadonlyMap<string, CmRow>;
  coveredCandidateIds: ReadonlySet<string>;
  elections: readonly FederalElection[];
  /** The office key of a candidate's office. */
  candidateOffice(candidateId: string): string | null;
  heldSpenders: FundingFiles['heldSpenders'];
  /** The committee summary's total disbursements, verified at build. */
  totalDisbursements(committeeId: string, cycle: number): number | null;
  /** `webk` `IND_EXP` and its coverage end. */
  reportedIe(committeeId: string, cycle: number): { cents: number | null; through: string | null };
  statusFor(facts: SpenderFacts): SpendStatus;
  coverageEnd: CoverageEndFn;
  now: string;
};

export type SpendingBuild = {
  rows: BMoneyReceipt[];
  spenders: SpenderFacts[];
  heldQueue: HeldSpenderItem[];
  headersWanted: number[];
  dropped: {
    overFiftyMillion: number;
    adjustmentsUnloaded: number;
    electionKeyCollisions: number;
    noticesBeforeCutoff: number;
    spenderPersonOrUnknown: number;
    /** Notices of a spender whose latest periodic report has no known end yet. */
    noticesCutoffUnknown: number;
    /** Notices with neither a dissemination nor an expenditure date. */
    noticesUndated: number;
    /** Rows whose election could not be told from the code or the office's elections. */
    noElection: number;
    /** Positive rows naming an election whose cycle is not loaded. */
    cycleUnloaded: number;
    /** Adjustments with no row of their election to net into. */
    adjustmentsUnmatched: number;
    /** Electioneering rows with no file number, which no row can cite. */
    ecNoFileNumber: number;
  };
};

type Election = 'primary' | 'general' | 'runoff' | 'special' | 'convention' | 'other';
type SpendChannel = 'ie_support' | 'ie_oppose' | 'comm_cost_support' | 'comm_cost_oppose' | 'ec';

const MAX_SINGLE_CENTS = 5_000_000_000;
const SCREEN_CLAIM_CENTS = 100_000_000;
const ELECTION_LETTER: Readonly<Record<string, Election>> = {
  P: 'primary',
  G: 'general',
  R: 'runoff',
  S: 'special',
  C: 'convention',
};
const ELECTION_KIND: Readonly<Record<string, Election>> = {
  primary: 'primary',
  general: 'general',
  primary_runoff: 'runoff',
  general_runoff: 'runoff',
  runoff: 'runoff',
  special: 'special',
  convention: 'convention',
};

/** The election an FEC election code names: its first letter, and its four-digit year if it has one. */
export function electionOf(code: string | null): { election: Election; year: number | null } {
  const text = (code ?? '').trim().toUpperCase();
  const election = ELECTION_LETTER[text.charAt(0)] ?? 'other';
  const year = /(\d{4})/.exec(text)?.[1];
  return { election, year: year === undefined ? null : Number(year) };
}

/** A dated part of a row: one bulk line, notice, Form 7 or Form 9 line. */
type Part = {
  spender: string;
  candidate: string;
  channel: SpendChannel;
  amount: number;
  date: string | null;
  fileNumber: number;
  reportType: string | null;
  /** The cycle of the file the line came from. */
  fileCycle: number;
  electionCode: string | null;
  role: 'periodic' | 'notice' | 'form7' | 'pas2_comm' | 'ec';
};

type RowAcc = {
  cycle: number;
  candidate: string;
  spender: string;
  channel: SpendChannel;
  election: Election;
  years: Set<number>;
  periodic: Part[];
  notices: Part[];
  adjustments: Part[];
  others: Part[];
};

const IE_TYPES: Readonly<Record<string, SpendChannel>> = {
  '24E': 'ie_support',
  '24A': 'ie_oppose',
};
const COMM_TYPES: Readonly<Record<string, SpendChannel>> = {
  '24F': 'comm_cost_support',
  '24N': 'comm_cost_oppose',
};

function factKey(spender: string, cycle: number): string {
  return `${spender}|${String(cycle)}`;
}

function laterOf(a: string | null, b: string | null): string | null {
  if (a === null) {
    return b;
  }
  return b === null || a >= b ? a : b;
}

/** Keeps each (spender, file cycle, transaction id) once, at its highest file number. */
function highestFiling<T extends { fileNumber: number }>(
  rows: readonly T[],
  keyOf: (row: T) => string | null,
): T[] {
  const best = new Map<string, number>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key !== null) {
      best.set(key, Math.max(best.get(key) ?? 0, row.fileNumber));
    }
  }
  return rows.filter((row) => {
    const key = keyOf(row);
    return key === null || best.get(key) === row.fileNumber;
  });
}

/** Builds the spending rows and each spender's facts (PIPE-money-spending). */
export function buildSpendingRows(inputs: SpendingInputs): SpendingBuild {
  const dropped: SpendingBuild['dropped'] = {
    overFiftyMillion: 0,
    adjustmentsUnloaded: 0,
    electionKeyCollisions: 0,
    noticesBeforeCutoff: 0,
    spenderPersonOrUnknown: 0,
    noticesCutoffUnknown: 0,
    noticesUndated: 0,
    noElection: 0,
    cycleUnloaded: 0,
    adjustmentsUnmatched: 0,
    ecNoFileNumber: 0,
  };
  const loaded = new Set(inputs.loadedCycles);
  const headers = new Set<number>();
  const heldQueue: HeldSpenderItem[] = [];

  // Spenders that may be persons: only a committee in a loaded cycle's cm with a type other than I.
  const committeeSpenders = new Set<string>();
  for (const row of inputs.cm.values()) {
    if (loaded.has(row.cycle) && row.type !== 'I') {
      committeeSpenders.add(row.committeeId);
    }
  }
  const personOrUnknown = new Map<string, number>();
  /** The screen of single rows, then the spender rule; true when the line is kept. */
  const keep = (spender: string, fileCycle: number, amount: number): boolean => {
    if (Math.abs(amount) > MAX_SINGLE_CENTS) {
      dropped.overFiftyMillion += 1;
      return false;
    }
    if (!committeeSpenders.has(spender)) {
      dropped.spenderPersonOrUnknown += 1;
      const key = factKey(spender, fileCycle);
      personOrUnknown.set(key, (personOrUnknown.get(key) ?? 0) + 1);
      return false;
    }
    return true;
  };

  // Step 1: periodic Schedule E rows, each transaction id once per spender at its highest file number.
  const periodicAll = highestFiling(
    inputs.pas2.filter(
      (row) =>
        IE_TYPES[row.transactionType] !== undefined &&
        !row.memo &&
        row.candidateId !== null &&
        loaded.has(row.cycle) &&
        keep(row.committeeId, row.cycle, row.amountCents),
    ),
    (row) =>
      row.transactionId === null
        ? null
        : `${row.committeeId}|${String(row.cycle)}|${row.transactionId}`,
  );
  const noticesAll = highestFiling(
    inputs.ie.filter(
      (row) => loaded.has(row.cycle) && keep(row.spenderId, row.cycle, row.amountCents),
    ),
    (row) => `${row.spenderId}|${String(row.cycle)}|${row.transactionId}`,
  );

  // Step 2: the cut-off per spender and cycle, over every periodic report it holds (every candidate).
  type Periodic = {
    sources: SourceRow[];
    cents: number;
    candidates: Set<string>;
    tids: Set<string>;
  };
  const periodicBy = new Map<string, Periodic>();
  const periodicTids = new Map<string, Set<string>>();
  for (const row of periodicAll) {
    const key = factKey(row.committeeId, row.cycle);
    let entry = periodicBy.get(key);
    if (entry === undefined) {
      entry = { sources: [], cents: 0, candidates: new Set(), tids: new Set() };
      periodicBy.set(key, entry);
    }
    entry.sources.push({
      fileNumber: row.fileNumber,
      filer: row.committeeId,
      reportType: row.reportType,
      date: row.date,
    });
    entry.cents += row.amountCents;
    entry.candidates.add(row.candidateId ?? '');
    if (row.transactionId !== null) {
      let tids = periodicTids.get(row.committeeId);
      if (tids === undefined) {
        tids = new Set();
        periodicTids.set(row.committeeId, tids);
      }
      tids.add(row.transactionId);
    }
  }
  const cutoffs = new Map<string, { through: string | null; cutoff: string | null }>();
  for (const [key, entry] of periodicBy) {
    const { through, unknown, latestUnknownDate, knownEnd } = throughOf(
      entry.sources,
      inputs.coverageEnd,
    );
    for (const fileNumber of unknown) {
      headers.add(fileNumber);
    }
    // The cut-off is not known when a report without a known end may be the latest one.
    const cutoffKnown =
      latestUnknownDate === null || (knownEnd !== null && latestUnknownDate <= knownEnd);
    cutoffs.set(key, { through, cutoff: cutoffKnown ? through : null });
  }

  // Step 3: notices after the cut-off.
  const noticeDate = (row: IeNoticeRow): string | null =>
    row.disseminationDate ?? row.expenditureDate;
  const afterCutoff = (key: string, date: string | null): boolean => {
    if (date === null) {
      dropped.noticesUndated += 1;
      return false;
    }
    const cut = cutoffs.get(key);
    if (cut === undefined) {
      return true;
    }
    if (cut.cutoff === null) {
      dropped.noticesCutoffUnknown += 1;
      return false;
    }
    if (date <= cut.cutoff) {
      dropped.noticesBeforeCutoff += 1;
      return false;
    }
    return true;
  };
  const usedNotices: IeNoticeRow[] = [];
  const noticesBy = new Map<string, IeNoticeRow[]>();
  for (const row of noticesAll) {
    const key = factKey(row.spenderId, row.cycle);
    const list = noticesBy.get(key) ?? [];
    list.push(row);
    noticesBy.set(key, list);
    const date = noticeDate(row);
    if (date !== null && periodicTids.get(row.spenderId)?.has(row.transactionId) === true) {
      dropped.noticesBeforeCutoff += 1;
      continue;
    }
    if (!afterCutoff(key, date)) {
      continue;
    }
    usedNotices.push(row);
  }
  const usedBy = new Map<string, number>();
  for (const row of usedNotices) {
    const key = factKey(row.spenderId, row.cycle);
    usedBy.set(key, (usedBy.get(key) ?? 0) + row.amountCents);
  }

  // Step 4: the screen of spenders with no periodic Schedule E, and the owner's rulings.
  const rulings = new Map(
    inputs.heldSpenders.map((entry) => [`${entry.entity}|${String(entry.cycle)}`, entry.ruling]),
  );
  const factsBy = new Map<string, SpenderFacts>();
  const factFor = (spender: string, cycle: number): SpenderFacts => {
    const key = factKey(spender, cycle);
    const found = factsBy.get(key);
    if (found !== undefined) {
      return found;
    }
    const periodic = periodicBy.get(key);
    const cut = cutoffs.get(key);
    const claimed = (noticesBy.get(key) ?? []).reduce((sum, row) => sum + row.amountCents, 0);
    const ruling = rulings.get(`fec:${spender}|${String(cycle)}`);
    let held = false;
    let heldReason: SpenderFacts['heldReason'] = null;
    if (ruling === 'hold') {
      held = true;
      heldReason = 'owner_hold';
    } else if (periodic === undefined && claimed > SCREEN_CLAIM_CENTS && ruling !== 'release') {
      const disbursed = inputs.totalDisbursements(spender, cycle);
      if (disbursed === null || disbursed * 2 < claimed) {
        held = true;
        heldReason = 'screen';
      }
    }
    const reported = inputs.reportedIe(spender, cycle);
    const cutoff = cut?.cutoff ?? null;
    const used = usedBy.get(key);
    const facts: SpenderFacts = {
      committeeId: spender,
      cycle,
      periodicCents: periodic?.cents ?? 0,
      periodicThrough: cut?.through ?? null,
      noticeCentsAfterCutoff: cutoff !== null && used !== undefined ? used : null,
      totalCents: periodic?.cents ?? 0,
      candidateCount: periodic?.candidates.size ?? 0,
      held,
      heldReason,
      reportedCents: reported.cents,
      reportedThrough: reported.through,
    };
    factsBy.set(key, facts);
    if (held) {
      heldQueue.push({
        kind: 'held_spender',
        personKey: null,
        cycle,
        candidateId: null,
        committeeId: spender,
        evidence: {
          reason: heldReason,
          claimed_cents: claimed,
          disbursed_cents:
            heldReason === 'screen' ? inputs.totalDisbursements(spender, cycle) : null,
          notices: noticesBy.get(key)?.length ?? 0,
        },
      });
    }
    return facts;
  };
  for (const key of [...new Set([...periodicBy.keys(), ...noticesBy.keys()])].sort(byteOrder)) {
    const [spender = '', cycle = ''] = key.split('|');
    factFor(spender, Number(cycle));
  }

  // Step 5: the election of each line, and the row it belongs to.
  const officeElections = new Map<string, FederalElection[]>();
  for (const election of inputs.elections) {
    const list = officeElections.get(election.officeKey) ?? [];
    list.push(election);
    officeElections.set(election.officeKey, list);
  }
  for (const list of officeElections.values()) {
    list.sort((a, b) => byteOrder(a.date, b.date));
  }
  const nextElection = (
    candidate: string,
    date: string | null,
  ): { election: Election; year: number } | null => {
    const office = inputs.candidateOffice(candidate);
    if (office === null || date === null) {
      return null;
    }
    const next = (officeElections.get(office) ?? []).find((election) => election.date >= date);
    return next === undefined
      ? null
      : { election: ELECTION_KIND[next.kind] ?? 'other', year: Number(next.date.slice(0, 4)) };
  };
  const electionFor = (part: Part): { election: Election; year: number } | null => {
    if (part.role === 'ec') {
      const coded = electionOf(part.electionCode);
      const year = coded.year ?? (part.date === null ? null : Number(part.date.slice(0, 4)));
      return year === null
        ? null
        : { election: part.electionCode === null ? 'other' : coded.election, year };
    }
    const coded = part.electionCode === null ? null : electionOf(part.electionCode);
    if (coded !== null && coded.year !== null) {
      return { election: coded.election, year: coded.year };
    }
    return nextElection(part.candidate, part.date);
  };

  const accs = new Map<string, RowAcc>();
  const place = (part: Part): void => {
    if (!inputs.coveredCandidateIds.has(part.candidate)) {
      return;
    }
    if (factsBy.get(factKey(part.spender, part.fileCycle))?.held === true) {
      return;
    }
    const election = electionFor(part);
    if (election === null) {
      dropped.noElection += 1;
      return;
    }
    const cycle = cycleOfYear(election.year);
    if (!loaded.has(cycle)) {
      if (part.amount < 0) {
        dropped.adjustmentsUnloaded += 1;
      } else {
        dropped.cycleUnloaded += 1;
      }
      return;
    }
    // Filer context is measured in the source cycle, but a receipt names the election
    // cycle. A notice must clear both periods before it contributes dollars or a citation.
    if (
      part.role === 'notice' &&
      part.fileCycle !== cycle &&
      !afterCutoff(factKey(part.spender, cycle), part.date)
    ) {
      return;
    }
    const key = `${String(cycle)}|${part.candidate}|${part.spender}|${part.channel}|${election.election}`;
    let acc = accs.get(key);
    if (acc === undefined) {
      acc = {
        cycle,
        candidate: part.candidate,
        spender: part.spender,
        channel: part.channel,
        election: election.election,
        years: new Set(),
        periodic: [],
        notices: [],
        adjustments: [],
        others: [],
      };
      accs.set(key, acc);
    }
    acc.years.add(election.year);
    if (part.amount < 0) {
      acc.adjustments.push(part);
    } else if (part.role === 'periodic') {
      acc.periodic.push(part);
    } else if (part.role === 'notice') {
      acc.notices.push(part);
    } else {
      acc.others.push(part);
    }
  };

  for (const row of periodicAll) {
    const channel = IE_TYPES[row.transactionType];
    if (channel !== undefined && row.amountCents !== 0) {
      place({
        spender: row.committeeId,
        candidate: row.candidateId ?? '',
        channel,
        amount: row.amountCents,
        date: row.date,
        fileNumber: row.fileNumber,
        reportType: row.reportType,
        fileCycle: row.cycle,
        electionCode: row.electionCode,
        role: 'periodic',
      });
    }
  }
  for (const row of usedNotices) {
    if (row.amountCents !== 0) {
      place({
        spender: row.spenderId,
        candidate: row.candidateId,
        channel: row.position === 'support' ? 'ie_support' : 'ie_oppose',
        amount: row.amountCents,
        date: noticeDate(row),
        fileNumber: row.fileNumber,
        reportType: null,
        fileCycle: row.cycle,
        electionCode: row.electionCode,
        role: 'notice',
      });
    }
  }

  // Communication costs: the Form 7 file, plus pas2 24F and 24N lines of a report it does not hold.
  const form7 = inputs.commCosts.filter(
    (row) => loaded.has(row.cycle) && keep(row.committeeId, row.cycle, row.amountCents),
  );
  const form7Reports = new Set(form7.map((row) => `${row.committeeId}|${String(row.fileNumber)}`));
  for (const row of form7) {
    if (row.amountCents !== 0) {
      place({
        spender: row.committeeId,
        candidate: row.candidateId,
        channel: row.position === 'support' ? 'comm_cost_support' : 'comm_cost_oppose',
        amount: row.amountCents,
        date: row.date,
        fileNumber: row.fileNumber,
        reportType: null,
        fileCycle: row.cycle,
        electionCode: row.electionCode,
        role: 'form7',
      });
    }
  }
  for (const row of inputs.pas2) {
    const channel = COMM_TYPES[row.transactionType];
    if (
      channel === undefined ||
      row.memo ||
      row.candidateId === null ||
      row.amountCents === 0 ||
      !loaded.has(row.cycle) ||
      form7Reports.has(`${row.committeeId}|${String(row.fileNumber)}`) ||
      !keep(row.committeeId, row.cycle, row.amountCents)
    ) {
      continue;
    }
    place({
      spender: row.committeeId,
      candidate: row.candidateId,
      channel,
      amount: row.amountCents,
      date: row.date,
      fileNumber: row.fileNumber,
      reportType: row.reportType,
      fileCycle: row.cycle,
      electionCode: row.electionCode,
      role: 'pas2_comm',
    });
  }

  // Electioneering communications: the calculated candidate share, with no direction.
  const ecSeen = new Set<string>();
  for (const row of inputs.ec) {
    if (
      !loaded.has(row.cycle) ||
      row.amountCents === 0 ||
      !keep(row.committeeId, row.cycle, row.amountCents)
    ) {
      continue;
    }
    const identity = [
      row.committeeId,
      row.candidateId,
      row.fileNumber === null ? '' : String(row.fileNumber),
      row.imageNumber === undefined || row.imageNumber === null ? '' : String(row.imageNumber),
      String(row.amountCents),
      row.date ?? '',
    ].join('|');
    if (ecSeen.has(identity)) {
      continue;
    }
    ecSeen.add(identity);
    if (row.fileNumber === null) {
      dropped.ecNoFileNumber += inputs.coveredCandidateIds.has(row.candidateId) ? 1 : 0;
      continue;
    }
    place({
      spender: row.committeeId,
      candidate: row.candidateId,
      channel: 'ec',
      amount: row.amountCents,
      date: row.date,
      fileNumber: row.fileNumber,
      reportType: null,
      fileCycle: row.cycle,
      electionCode: row.electionCode,
      role: 'ec',
    });
  }

  // Step 7: the rows.
  const rows: BMoneyReceipt[] = [];
  for (const acc of [...accs.values()].sort((a, b) =>
    byteOrder(
      `${String(a.cycle)}|${a.candidate}|${a.spender}|${a.channel}|${a.election}`,
      `${String(b.cycle)}|${b.candidate}|${b.spender}|${b.channel}|${b.election}`,
    ),
  )) {
    const positives = [...acc.periodic, ...acc.notices, ...acc.others];
    if (acc.years.size > 1) {
      dropped.electionKeyCollisions += 1;
      continue;
    }
    if (positives.length === 0) {
      dropped.adjustmentsUnmatched += acc.adjustments.length;
      continue;
    }
    const facts = factsBy.get(factKey(acc.spender, acc.cycle));
    const isIe = acc.channel === 'ie_support' || acc.channel === 'ie_oppose';
    if (facts?.held === true) {
      continue;
    }
    let status: BMoneyReceipt['filer_status'];
    if (isIe) {
      const own = facts ?? factFor(acc.spender, acc.cycle);
      const computed = inputs.statusFor(own);
      if (computed === 'held') {
        continue;
      }
      status = computed;
    } else {
      const computed = facts === undefined ? 'partial' : inputs.statusFor(facts);
      if (computed === 'held') {
        continue;
      }
      status = computed;
    }
    const sum = (parts: readonly Part[]): number =>
      parts.reduce((total, part) => total + part.amount, 0);
    const gross = sum(positives);
    const voids = acc.adjustments.reduce((total, part) => total - part.amount, 0);
    const noticeCents = acc.notices.length === 0 ? null : sum(acc.notices);
    const noticeDates = acc.notices.map((part) => part.date ?? '').sort(byteOrder);
    const all = [...positives, ...acc.adjustments];
    const sources: SourceRow[] = all.map((part) => ({
      fileNumber: part.fileNumber,
      filer: part.spender,
      reportType: part.reportType,
      date: part.date,
    }));
    const { files, highest } = filesOf(sources);
    let through: string | null;
    if (isIe) {
      const bulk = [...acc.periodic, ...acc.adjustments];
      let periodicThrough: string | null = null;
      for (const fileCycle of new Set(bulk.map((part) => part.fileCycle))) {
        periodicThrough = laterOf(
          periodicThrough,
          cutoffs.get(factKey(acc.spender, fileCycle))?.through ?? null,
        );
      }
      through = laterOf(periodicThrough, noticeDates[noticeDates.length - 1] ?? null);
    } else {
      const result = throughOf(sources, inputs.coverageEnd);
      for (const fileNumber of result.unknown) {
        headers.add(fileNumber);
      }
      through = result.through;
    }
    if (through === null || highest === null) {
      continue;
    }
    const builtFrom = isIe
      ? acc.periodic.length > 0 || acc.adjustments.length > 0
        ? 'bulk_pas2'
        : 'ie_file'
      : acc.channel === 'ec'
        ? 'ec_file'
        : acc.others.some((part) => part.role === 'form7')
          ? 'comm_cost_file'
          : 'bulk_pas2';
    const sourceUrl = isIe
      ? `https://www.fec.gov/data/independent-expenditures/?committee_id=${acc.spender}&candidate_id=${acc.candidate}&cycle=${String(acc.cycle)}&data_type=processed${builtFrom === 'ie_file' ? '&is_notice=true' : ''}`
      : docqueryUrl(highest.filer, highest.fileNumber);
    const year = [...acc.years][0] ?? null;
    rows.push(
      BMoneyReceiptSchema.parse({
        source_key: moneyRowKey({
          form: 'federal_spending',
          cycle: acc.cycle,
          candidateId: acc.candidate,
          committeeId: acc.spender,
          channel: acc.channel,
          election: acc.election,
        }),
        scope: 'federal',
        cycle: acc.cycle,
        channel: acc.channel,
        election: acc.election,
        election_year: year,
        position: null,
        entity_key: `fec:${acc.spender}`,
        committee_id: acc.spender,
        recipient_committee_id: null,
        candidate_id: acc.candidate,
        state_filer_id: null,
        recipient_kind: null,
        via_committee_id: null,
        via_committee_name: null,
        jfc_own_cents: null,
        amount_net_cents: gross - voids,
        gross_cents: gross,
        voids_cents: voids,
        refunds_cents: 0,
        refund_source: null,
        voids_unloaded_cents: null,
        count: null,
        count_kind: 'none',
        small_group: false,
        built_from: builtFrom,
        earmark_text: false,
        notice_cents: isIe ? noticeCents : null,
        notices_from: isIe && noticeCents !== null ? (noticeDates[0] ?? null) : null,
        max_single_cents: Math.max(...positives.map((part) => part.amount)),
        matched_by_name: false,
        through,
        source_files: files,
        source_url: sourceUrl,
        filer_status: status,
        checked_at: inputs.now,
      }),
    );
  }

  for (const [key, count] of [...personOrUnknown].sort((a, b) => byteOrder(a[0], b[0]))) {
    const [spender = '', cycle = ''] = key.split('|');
    heldQueue.push({
      kind: 'held_spender',
      personKey: null,
      cycle: Number(cycle),
      candidateId: null,
      committeeId: /^C\d{8}$/.test(spender) ? spender : null,
      evidence: { reason: 'person_or_unknown', spender_id: spender, rows: count },
    });
  }

  rows.sort((a, b) => byteOrder(a.source_key, b.source_key));
  heldQueue.sort((a, b) =>
    byteOrder(
      `${a.committeeId ?? ''}|${String(a.cycle)}`,
      `${b.committeeId ?? ''}|${String(b.cycle)}`,
    ),
  );
  return {
    rows,
    spenders: [...factsBy.values()].sort((a, b) =>
      byteOrder(factKey(a.committeeId, a.cycle), factKey(b.committeeId, b.cycle)),
    ),
    heldQueue,
    headersWanted: [...headers].sort((a, b) => a - b),
    dropped,
  };
}
