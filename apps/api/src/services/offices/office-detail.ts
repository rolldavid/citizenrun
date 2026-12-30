import type { OfficeSummaryRow } from '@citizenrun/db';
import {
  BNoDateSchema,
  EaseInputsSchema,
  effectiveHourlyCents,
  EffortSchema,
  fieldFamily,
  fieldMetaEntries,
  mayLinkContact,
  listDayOf,
  nameProofOf,
  NOT_KNOWN_TRACK_RECORD,
  relevanceBasis,
  sendableAddress,
  termPayCents,
  toFieldMeta,
  toPartyLabel,
  votingPageOf,
  wholePercentBp,
} from '@citizenrun/shared';
import type {
  CandidacyView,
  Confidence,
  ContactPointView,
  ElectionOfficeView,
  ElectionView,
  EndedGovernment,
  FieldMeta,
  FinanceReportView,
  NameProof,
  OfficeDetail,
  OfficeSummary,
  PartyLabel,
  PersonPosition,
  PublicDeclarationView,
  ResultView,
  SeatCampaigns,
  TrackRecord,
} from '@citizenrun/shared';
import { isOwnPage } from '../civic/own-site.ts';
import type { RaceMoney } from '../funding/race-outside.ts';
import { provenLink } from './official-links.ts';
import { buildWinPath } from './win-path.ts';
import type { WinPathInput, WinPathRow } from './win-path.ts';

// The pure half of E-OFF-01: the page's own keys from the rows its reads returned. Every stored
// snake_case shape becomes camelCase here; a value not known stays null.

/** One stored `offices.eligibility` requirement. */
export type StoredEligibility = {
  kind: NonNullable<OfficeDetail['eligibility']>[number]['kind'];
  value: string;
  quote?: string | null;
  source_url?: string | null;
  confidence: Confidence;
};

/** The detail columns of one office with its type, jurisdiction and district (E-OFF-01 read a). */
export type OfficeDetailRow = {
  officeTypeName: string;
  termYears: number | null;
  termLimitTerms: number | null;
  electorate: number | null;
  benefits: OfficeDetail['benefits'];
  meetingTimes: OfficeDetail['meetingTimes'];
  payChangeNote: string | null;
  whereToFile: string | null;
  bodyPageUrl: string | null;
  contactUrl: string | null;
  /** `offices.no_date` as stored (BNoDateSchema). */
  noDate: unknown;
  eligibility: StoredEligibility[] | null;
  entrenched: boolean | null;
  decidedIn: OfficeDetail['decidedIn'];
  /** `offices.effort` as stored (EffortSchema); `dollars` holds integer cents. */
  effort: unknown;
  /** `offices.ease_inputs` as stored (EaseInputsSchema). */
  easeInputs: unknown;
  changedAt: string;
  fieldMeta: unknown;
  budgetCents: number | null;
  budgetYear: number | null;
  jurisdictionFieldMeta: unknown;
  /** The government that took the place of the office's own, with the office of it to go on to (D-1111). */
  successor: EndedGovernment['successor'];
  lean: number | null;
  leanBasis: OfficeDetail['lean']['basis'];
};

/** One officeholder the page names, as read, before its party is put in this office's context. */
export type OfficeholderInput = Omit<
  OfficeDetail['officeholders'][number],
  'partyLabel' | 'leaving' | 'recordPointer' | 'fundingPointer' | 'positions' | 'trackRecord'
>;

/** The one record line of a listed person (officeRecordPointers), or null. */
export type RecordPointer = OfficeDetail['candidates'][number]['recordPointer'];

/**
 * A person's own PartyLabel in an office's context (L-party-label, D-944): an office whose
 * `partisan` is false gives `nonpartisan` with the proof of `partisan`, whatever the person's
 * party; any other office keeps the person's own label, which carries no fusion lines (a holder's
 * lines come from no candidacy).
 */
export function partyLabelInOffice(
  own: PartyLabel,
  office: { partisan: boolean | null; partisanMeta: FieldMeta | null },
  now: Date,
): PartyLabel {
  if (office.partisan !== false) {
    return own;
  }
  const meta = office.partisanMeta;
  return toPartyLabel({
    partyKey: null,
    officePartisan: false,
    names: new Map<string, string>(),
    proof: { sourceUrl: null, checkedAt: null, conflict: false },
    officeProof:
      meta === null
        ? null
        : { sourceUrl: meta.sourceUrl, checkedAt: meta.checkedAt, conflict: false },
    now,
  });
}

/** L-impact-office's block as buildImpactBlock builds it, before each issue's relevance basis is added here. */
export type ImpactBlock = {
  headlineIssue: OfficeDetail['headlineIssue'];
  impactInputs: Omit<OfficeDetail['impactInputs'], 'issues'> & {
    issues: Array<Omit<OfficeDetail['impactInputs']['issues'][number], 'relevanceBasis'>>;
  };
};

/** The stored rank columns of the office's summary row (L-office-summary), which J-score.offices writes (L-overall). */
export type OfficeRankRow = Pick<
  OfficeSummaryRow,
  'payFactor' | 'confidenceFactor' | 'relevanceBasis' | 'retentionOnly' | 'recordActivity'
>;

/** Everything buildOfficeDetail reads. */
export type OfficeDetailInput = {
  /** The read's instant: each proof's `stale` is computed against it (D-945). */
  now: Date;
  summary: OfficeSummary;
  row: OfficeDetailRow;
  /** L-impact-office's block (buildImpactBlock). */
  impact: ImpactBlock;
  powers: OfficeDetail['powers'];
  issueRelevance: OfficeDetail['issueRelevance'];
  nextElectionDetail: ElectionView | null;
  upcomingElections: ElectionView[];
  results: ResultView[];
  /** loadElectorContests' list of the office; [] for every office but the two national ones (D-943). */
  electorContests: OfficeDetail['electorContests'];
  officeholders: OfficeholderInput[];
  /** `people.party` of every current officeholder, for the party split. */
  holderParties: ReadonlyArray<string | null>;
  /** Why a holder is not in the next race for their seat, by person id (loadLeaving). */
  leaving: ReadonlyMap<string, OfficeDetail['officeholders'][number]['leaving']>;
  /** How many seats have a holder nobody can name (seatsWithHolderNotKnown). */
  holdersNotKnown: number;
  /** Why seats have no name (unnamedSeatsOf). */
  unnamedSeats: OfficeDetail['unnamedSeats'];
  /** loadIncomingWinners' answer for the office (D-1134). */
  incomingWinners: OfficeDetail['incomingWinners'];
  /** loadLastBallot's answer for the office. */
  lastBallot: OfficeDetail['lastBallot'];
  /** loadPayYears' answer for the office. */
  payYears: OfficeDetail['payYears'];
  /** loadPastHolders' answer for the office. */
  pastHolders: OfficeDetail['pastHolders'];
  candidates: CandidacyView[];
  candidatesCount: number;
  /** Each listed person's record pointer by person id (officeRecordPointers); a person absent from it gets null. */
  recordPointers: ReadonlyMap<string, RecordPointer>;
  /** Each listed person's positions by person id (personPositions); a person absent from it gets null. */
  positions: ReadonlyMap<string, PersonPosition[] | null>;
  /** Each listed person's track record by person id (loadTrackRecords); a person absent from it reads not known. */
  trackRecords: ReadonlyMap<string, TrackRecord>;
  /** The money of everyone in the race, their own and what others spent (officeRaceMoney). */
  raceMoney: RaceMoney;
  /** The money of the last races of the seat (loadSeatCampaigns). */
  seatCampaigns: SeatCampaigns;
  /** The one Funding pointer of every person listed (officeFundingPointer). */
  fundingPointer: OfficeDetail['candidates'][number]['fundingPointer'];
  /** The first page of public declared runners (E-OFF-10's rule and order). */
  declaredRunners: PublicDeclarationView[];
  declaredRunnersCount: number;
  /** loadFinanceReports' list of the office. */
  financeReports: FinanceReportView[];
  /** loadContactPoints' list of the office; null for a judge or a prosecutor (D-1125). */
  contactPoints: ContactPointView[] | null;
  electionOffice: ElectionOfficeView | null;
  /**
   * What the win path reads beside the summary and the detail (D-943): the row, parts (c) and (d),
   * and today. The row is the office's summary row, whose stored rank columns rankInputs reads.
   */
  win: Omit<WinPathInput, 'summary' | 'detail' | 'row'> & { row: WinPathRow & OfficeRankRow };
};

// Code-unit order, so the split never depends on the runtime's locale.
function compareParty(a: string | null, b: string | null): number {
  if (a === b) {
    return 0;
  }
  if (a === null) {
    return 1;
  }
  if (b === null) {
    return -1;
  }
  return a < b ? -1 : 1;
}

/** Current holders by party, most seats first, then party name with the unknown party last. */
function partySplitOf(
  parties: ReadonlyArray<string | null>,
): Array<{ party: string | null; count: number }> {
  const counts = new Map<string | null, number>();
  for (const party of parties) {
    counts.set(party, (counts.get(party) ?? 0) + 1);
  }
  return [...counts]
    .map(([party, count]) => ({ party, count }))
    .sort((a, b) => b.count - a.count || compareParty(a.party, b.party));
}

/**
 * Board control: null for a single-person office. Where the number of seats is not known, the body
 * is known only by its size: `seats` is null, and the block is null with no size (D-1111).
 */
function boardControlOf(
  summary: OfficeSummary,
  parties: ReadonlyArray<string | null>,
): OfficeDetail['boardControl'] {
  const { bodySize, seatsUpNext, partisan } = summary;
  const seats = summary.seatsKnown ? summary.seats : null;
  if ((seats ?? 1) === 1 && (bodySize === null || bodySize === 1)) {
    return null;
  }
  return {
    seats,
    bodySize,
    seatsUpNext,
    majority: bodySize === null ? null : Math.floor(bodySize / 2) + 1,
    partySplit: partisan === true ? partySplitOf(parties) : null,
  };
}

function votesBasisOf(summary: OfficeSummary): OfficeDetail['votesBasis'] {
  if (summary.votesToWin === null) {
    return null;
  }
  return summary.votesEstimated === true ? 'estimate' : 'results';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * `offices.ease_inputs` in camelCase; a stored value that fails its schema is a server fault, never a
 * guess. A turnout measured over registered voters is sent as a whole percent: it may be of an older
 * result than those whose counts are compared, so nothing here says whether its sources differ.
 */
function easeInputsOf(stored: unknown): OfficeDetail['easeInputs'] {
  if (stored === null || stored === undefined) {
    return null;
  }
  const parsed = EaseInputsSchema.safeParse(stored);
  if (!parsed.success) {
    throw new Error('A stored ease_inputs value does not parse.');
  }
  return parsed.data.map((item) => ({
    key: item.key,
    value:
      item.note === 'turnout_registered' && item.value !== null
        ? wholePercentBp(item.value)
        : item.value,
    known: item.known,
    sourceUrl: sendableAddress(item.source_url),
    checkedAt: item.checked_at,
    contribution: item.contribution,
    note: item.note ?? null,
  }));
}

/** The turnout votes to win used, from the stored `turnout` row of ease_inputs (L-ease-inputs); null when unknown or not stored. */
function turnoutOf(easeInputs: OfficeDetail['easeInputs']): OfficeDetail['rankInputs']['turnout'] {
  const stored = easeInputs?.find((item) => item.key === 'turnout');
  if (stored === undefined || !stored.known || stored.value === null) {
    return null;
  }
  switch (stored.note) {
    case 'turnout_registered':
      return { rateBp: stored.value, baseKind: 'registered', measured: true };
    case 'turnout_adults':
      return { rateBp: stored.value, baseKind: 'adults', measured: true };
    // The national share of the adult population (L-votes-to-win rule 6).
    case 'turnout_table':
      return { rateBp: stored.value, baseKind: 'adults', measured: false };
    case null:
    default:
      throw new Error('A stored turnout row has no turnout note.');
  }
}

/**
 * Each issue of the "why" panel with its relevance basis (L-relevance-confidence) over the office's
 * powers of that issue. The body-level record count is over the issues the office has a power
 * for, so an issue with no power of the office reads it as not known.
 */
function withRelevanceBasis(
  impact: ImpactBlock,
  powers: OfficeDetail['powers'],
  recordActivity: number | null,
): OfficeDetail['impactInputs'] {
  return {
    ...impact.impactInputs,
    issues: impact.impactInputs.issues.map((issue) => {
      const own = powers.filter((power) => power.issueIds.includes(issue.issueId));
      return {
        ...issue,
        relevanceBasis: relevanceBasis(own, own.length === 0 ? null : recordActivity),
      };
    }),
  };
}

/** What the combined rank reads beside Opportunity, as J-score.offices stored it (L-overall). */
function rankInputsOf(
  summary: OfficeSummary,
  rank: OfficeRankRow,
  easeInputs: OfficeDetail['easeInputs'],
): OfficeDetail['rankInputs'] {
  return {
    payFactor: rank.payFactor,
    paySort: summary.paySort,
    relevanceBasis: rank.relevanceBasis,
    confidenceFactor: rank.confidenceFactor,
    turnout: turnoutOf(easeInputs),
    retentionOnly: rank.retentionOnly,
  };
}

/** `offices.effort` with `costCents` the stored `dollars` unchanged, which holds integer cents (PB-05). */
function effortOf(stored: unknown): OfficeDetail['effort'] {
  if (stored === null || stored === undefined) {
    return null;
  }
  const parsed = EffortSchema.safeParse(stored);
  if (!parsed.success) {
    throw new Error('A stored effort value does not parse.');
  }
  return {
    hours: parsed.data.hours,
    costCents: parsed.data.dollars,
    assumptions: parsed.data.assumptions.map((item) => ({
      key: item.key,
      value: item.value,
      unit: item.unit,
    })),
  };
}

/**
 * The office's ended government as its page states it (D-1111): the day, the successor and the
 * proof of each, stored under the bundle's own column names; null while the government stands.
 */
function endedOf(
  summary: OfficeSummary,
  row: OfficeDetailRow,
  now: Date,
  onInvalidProof: (column: string) => void,
): OfficeDetail['ended'] {
  if (summary.endedOn === null) {
    return null;
  }
  const { entries, invalid } = fieldMetaEntries(
    row.jurisdictionFieldMeta,
    [
      ['on', 'ended_on', summary.endedOn],
      ['successor', 'successor_key', row.successor],
    ],
    { table: 'jurisdictions', now },
  );
  invalid.forEach(onInvalidProof);
  return { on: summary.endedOn, successor: row.successor, fieldMeta: entries };
}

/** The proof of one officeholder's `since`, `termEnd` and `termEndedOn` from its stored `field_meta` (a null date has none); `invalid` names the stored keys that did not parse. */
export function officeholderFieldMeta(
  stored: unknown,
  dates: { since: string | null; termEnd: string | null; termEndedOn: string | null },
  read: { now: Date; windowOpen?: boolean },
): { entries: Partial<Record<'since' | 'termEnd' | 'termEndedOn', FieldMeta>>; invalid: string[] } {
  return fieldMetaEntries(
    stored,
    [
      ['since', 'since', dates.since],
      ['termEnd', 'term_end', dates.termEnd],
      ['termEndedOn', 'term_ended_on', dates.termEndedOn],
    ],
    { table: 'officeholders', ...read },
  );
}

/** The proofs of what one officeholder's row says of the next race; null for one it does not say. */
export function officeholderLeavingMeta(
  stored: unknown,
  says: { termLimited: boolean | null; notRunning: boolean | null },
  now: Date,
): { termLimited: FieldMeta | null; notRunning: FieldMeta | null; invalid: string[] } {
  const { entries, invalid } = fieldMetaEntries(
    stored,
    [
      ['termLimited', 'term_limited', says.termLimited === true ? true : null],
      ['notRunning', 'not_running', says.notRunning === true ? true : null],
    ],
    { table: 'officeholders', now },
  );
  return {
    termLimited: entries.termLimited ?? null,
    notRunning: entries.notRunning ?? null,
    invalid,
  };
}

/**
 * Where one officeholder's name was read, from the `person` entry of its stored `field_meta`
 * (D-1140): the page, the day, the confidence, the rule that worked it out and whether another
 * source differs, each named here, so the stored quotes, whoever the other source names and any key
 * a later edition adds stay behind. Null with no entry, and where the page is of one of the
 * person's own sites; `invalid` names an entry that did not parse.
 */
export function holderNameProof(
  stored: unknown,
  read: { now: Date; ownSites?: readonly string[]; governmentSites?: readonly string[] },
): { proof: NameProof | null; invalid: string[] } {
  const { entries, invalid } = fieldMetaEntries(stored, [['name', 'person', true]], {
    table: 'officeholders',
    now: read.now,
  });
  const meta = entries.name;
  return {
    proof:
      meta === undefined ||
      isOwnPage(meta.sourceUrl, {
        own: read.ownSites ?? [],
        government: read.governmentSites ?? [],
      })
        ? null
        : nameProofOf(meta, listDayOf((stored as Record<string, unknown>).person)),
    invalid,
  };
}

/**
 * The kinds of office whose number of seats is not to be trusted, everywhere (`coop-board`) or in one
 * state (`coop-board:TX`): their pages do not count the seats nobody is on file for, so a wrong size
 * never becomes a sentence about missing names. holders-not-known.sql counts the line by kind.
 */
export const HELD_BOARD_SIZES: ReadonlySet<string> = new Set<string>();

/** What decides how many of an office's seats have a holder nobody can name. */
export type SeatsNotKnownInput = {
  office: Pick<
    OfficeSummary,
    'officeTypeId' | 'state' | 'seats' | 'seatsKnown' | 'bodySize' | 'endedOn'
  >;
  /** Another office may fill seats of the same body: a holder of this one may be on file there. */
  sharesBody: boolean;
  /** The vacancies a source states (`offices.vacant_seats_up_next`); null when none does. */
  vacancies: number | null;
  /** The seats an answer on file speaks of: those that may be vacant, and the others (answeredSeats). */
  answered?: { vacant: number; other: number };
  /** The different people listed as holding the office. */
  holders: number;
  /** The holders no longer listed: their term ended too long ago (D-1111). */
  termLongOver: number;
};

/**
 * How many seats have a holder nobody can name (D-1140): the seats less the holders listed, the
 * vacancies a source states and the seats whose missing name has an answer on file, never below 0. It
 * is counted where the number of seats is known and not held (HELD_BOARD_SIZES), for an office of one
 * seat, also one of a board split over several offices (D-1153), and for an office that is the whole
 * body. Elsewhere only the seats whose last holder's term ended too long ago count (D-1111). Whoever is
 * elected and does not sit yet is no holder. 0 once the government has ended.
 */
export function seatsWithHolderNotKnown(
  input: SeatsNotKnownInput,
  held: ReadonlySet<string> = HELD_BOARD_SIZES,
): number {
  const { office, answered = { vacant: 0, other: 0 } } = input;
  if (office.endedOn !== null) {
    return 0;
  }
  // One seat is counted by itself, whatever stands beside it. Of several seats of a split body a
  // holder may be on file at another of its offices.
  const countsItsSeats =
    office.seats === 1 || ((office.bodySize ?? office.seats) === office.seats && !input.sharesBody);
  const sizeHeld =
    held.has(office.officeTypeId) || held.has(`${office.officeTypeId}:${office.state}`);
  if (!office.seatsKnown || !countsItsSeats || sizeHeld) {
    const notNamed = input.termLongOver - answered.vacant - answered.other;
    // Never more than the seats there are, where that number is known.
    const left =
      !office.seatsKnown || sizeHeld
        ? notNamed
        : office.seats - input.holders - answered.vacant - answered.other;
    return Math.max(0, Math.min(notNamed, left));
  }
  // A vacancy the count states and an answer for a seat that may be vacant may be of the same seat.
  const vacant = Math.max(input.vacancies ?? 0, answered.vacant);
  return Math.max(0, office.seats - input.holders - vacant - answered.other);
}

/**
 * Why the next election has no date (T-offices `no_date`). Never beside an election that is ahead, nor
 * for an office that has none to look for: a placeholder, one no longer listed, one of a government
 * that has ended, or a seat filled at a caucus or a meeting of the party.
 */
function noDateOf(
  { summary, row, nextElectionDetail, upcomingElections }: OfficeDetailInput,
  onInvalid: (column: string) => void,
): OfficeDetail['noDate'] {
  if (
    row.noDate === null ||
    summary.nextElection !== null ||
    nextElectionDetail !== null ||
    upcomingElections.length > 0 ||
    summary.placeholder ||
    summary.retiredAt !== null ||
    summary.endedOn !== null ||
    summary.partySelection === 'caucus' ||
    summary.partySelection === 'party_meeting'
  ) {
    return null;
  }
  const parsed = BNoDateSchema.safeParse(row.noDate);
  if (!parsed.success) {
    onInvalid('no_date');
    return null;
  }
  const { reason, from, to, dates, filing_windows: rawWindows } = parsed.data;
  return {
    reason,
    from,
    to,
    ...(dates !== undefined ? { dates } : {}),
    ...(rawWindows !== undefined
      ? {
          filingWindows: rawWindows.map((w) => ({
            electionDate: w.election_date,
            opensOn: w.opens_on,
            closesOn: w.closes_on,
          })),
        }
      : {}),
  };
}

/** The office page of one office (E-OFF-01). `onInvalidProof` hears each stored proof that does not parse; a stored score that fails its schema throws. */
export function buildOfficeDetail(
  input: OfficeDetailInput,
  onInvalidProof: (column: string) => void = () => undefined,
): OfficeDetail {
  const { summary, row } = input;
  const read = { now: input.now, windowOpen: summary.filingStatus === 'open' };
  const noDate = noDateOf(input, onInvalidProof);
  // Withheld before its proof is read, so neither is sent for a judge or a prosecutor.
  const contactUrl = mayLinkContact({
    officeTypeId: summary.officeTypeId,
    title: summary.title,
    jurisdictionName: summary.jurisdiction.name,
  })
    ? row.contactUrl
    : null;
  const { entries, invalid } = fieldMetaEntries(
    row.fieldMeta,
    [
      ['payAnnualCents', 'pay_annual_cents', summary.payAnnualCents],
      ['payKind', 'pay_kind', summary.payKind],
      ['payAmountCents', 'pay_amount_cents', summary.payAmountCents],
      ['payPeriod', 'pay_period', summary.payPeriod],
      // D-942: one stored proof per maximum column (the pipeline copies pay_max_cents' entry).
      ['payMaxCents', 'pay_max_cents', summary.payMaxCents],
      ['payMaxPeriod', 'pay_max_period', summary.payMaxPeriod],
      ['payMaxAnnualCents', 'pay_max_annual_cents', summary.payMaxAnnualCents],
      ['payMinCents', 'pay_min_cents', summary.payMinCents],
      ['benefits', 'benefits', row.benefits],
      ['hoursPerWeek', 'hours_per_week', summary.hoursPerWeek],
      ['fullTime', 'full_time', summary.fullTime],
      ['meetingTimes', 'meeting_times', row.meetingTimes],
      ['payChangeNote', 'pay_change_note', row.payChangeNote],
      ['filingFeeCents', 'filing_fee_cents', summary.filingFeeCents],
      ['signaturesRequired', 'signatures_required', summary.signaturesRequired],
      ['whereToFile', 'where_to_file', row.whereToFile],
      ['bodyPageUrl', 'body_page_url', row.bodyPageUrl],
      ['contactUrl', 'contact_url', contactUrl],
      ['seats', 'seats', summary.seatsKnown ? summary.seats : null],
      ['bodySize', 'body_size', summary.bodySize],
      ['seatsUpNext', 'seats_up_next', summary.seatsUpNext],
      ['termYears', 'term_years', row.termYears],
      ['termLimitTerms', 'term_limit_terms', row.termLimitTerms],
      ['partisan', 'partisan', summary.partisan],
      ['partySelection', 'party_selection', summary.partySelection],
      ['electorateCount', 'electorate', row.electorate],
      ['noDate', 'no_date', noDate],
    ],
    { table: 'offices', ...read },
  );
  invalid.forEach(onInvalidProof);
  const fieldMeta: OfficeDetail['fieldMeta'] = { ...entries };
  // The headline track's proof (PB-42); fitsDayJob is derived and has no entry.
  if (summary.fieldMeta.filingDeadline !== undefined) {
    fieldMeta.filingDeadline = summary.fieldMeta.filingDeadline;
  }

  const bodyPageUrl = provenLink(row.bodyPageUrl, fieldMeta.bodyPageUrl);
  const contactLink = provenLink(contactUrl, fieldMeta.contactUrl);

  let budgetMeta = null;
  if (row.budgetCents !== null && isRecord(row.jurisdictionFieldMeta)) {
    const stored = row.jurisdictionFieldMeta['budget_cents'];
    if (stored !== undefined && stored !== null) {
      budgetMeta = toFieldMeta(stored, {
        family: fieldFamily('jurisdictions', 'budget_cents'),
        ...read,
      });
      if (budgetMeta === null) {
        onInvalidProof('budget_cents');
      }
    }
  }

  const easeInputs = easeInputsOf(row.easeInputs);
  const detail: Omit<OfficeDetail, 'winPath'> = {
    ...summary,
    officeTypeName: row.officeTypeName,
    termYears: row.termYears,
    termLimitTerms: row.termLimitTerms,
    electorateCount: row.electorate,
    benefits: row.benefits,
    meetingTimes: row.meetingTimes,
    payChangeNote: row.payChangeNote,
    termPayCents: termPayCents(summary.payAnnualCents, row.termYears),
    effectiveHourlyCents: effectiveHourlyCents(summary.payAnnualCents, summary.hoursPerWeek),
    whereToFile: row.whereToFile,
    bodyPageUrl,
    contactUrl: contactLink,
    contactPoints: input.contactPoints,
    electionOffice: input.electionOffice,
    voterInfoUrl: votingPageOf(summary),
    eligibility:
      row.eligibility === null
        ? null
        : row.eligibility.map((item) => ({
            kind: item.kind,
            value: item.value,
            quote: item.quote ?? null,
            sourceUrl: sendableAddress(item.source_url ?? null),
            confidence: item.confidence,
          })),
    budget: { cents: row.budgetCents, year: row.budgetYear, meta: budgetMeta },
    powers: input.powers,
    issueRelevance: input.issueRelevance,
    headlineIssue: input.impact.headlineIssue,
    impactInputs: withRelevanceBasis(input.impact, input.powers, input.win.row.recordActivity),
    easeInputs,
    rankInputs: rankInputsOf(summary, input.win.row, easeInputs),
    entrenched: row.entrenched,
    decidedIn: row.decidedIn,
    // With no basis there is no lean to qualify (D-323).
    lean: {
      points: row.lean,
      basis: row.leanBasis,
      approximate: row.leanBasis !== null && row.leanBasis !== 'precinct',
    },
    votesBasis: votesBasisOf(summary),
    effort: effortOf(row.effort),
    nextElectionDetail: input.nextElectionDetail,
    upcomingElections: input.upcomingElections,
    results: input.results,
    electorContests: input.electorContests,
    officeholders: input.officeholders.map((holder) => ({
      ...holder,
      partyLabel: partyLabelInOffice(
        holder.person.partyLabel,
        { partisan: summary.partisan, partisanMeta: fieldMeta.partisan ?? null },
        input.now,
      ),
      leaving: input.leaving.get(holder.person.id) ?? null,
      recordPointer: input.recordPointers.get(holder.person.id) ?? null,
      fundingPointer: input.fundingPointer,
      positions: input.positions.get(holder.person.id) ?? null,
      trackRecord: input.trackRecords.get(holder.person.id) ?? NOT_KNOWN_TRACK_RECORD,
    })),
    pastHolders: input.pastHolders,
    holdersNotKnown: input.holdersNotKnown,
    unnamedSeats: input.unnamedSeats,
    noDate: fieldMeta.noDate === undefined ? null : noDate,
    incomingWinners: input.incomingWinners,
    // Of an ended government its results stay, not a ballot still waiting for one (D-1111).
    lastBallot: summary.endedOn === null ? input.lastBallot : null,
    payYears: input.payYears,
    // The last holders of an ended government control nothing (D-1111).
    boardControl: summary.endedOn === null ? boardControlOf(summary, input.holderParties) : null,
    candidates: input.candidates.map((candidacy) => ({
      ...candidacy,
      recordPointer: input.recordPointers.get(candidacy.person.id) ?? null,
      fundingPointer: input.fundingPointer,
      positions: input.positions.get(candidacy.person.id) ?? null,
      trackRecord: input.trackRecords.get(candidacy.person.id) ?? NOT_KNOWN_TRACK_RECORD,
    })),
    candidatesCount: input.candidatesCount,
    raceOutside: input.raceMoney.outside,
    raceCampaigns: input.raceMoney.campaigns,
    seatCampaigns: input.seatCampaigns,
    // No declaration exists yet, so no one is a declared runner.
    // Nobody runs for the office of an ended government, and no report of one is due (D-1111).
    declaredRunners: summary.endedOn === null ? input.declaredRunners : [],
    declaredRunnersCount: summary.endedOn === null ? input.declaredRunnersCount : 0,
    financeReports: summary.endedOn === null ? input.financeReports : [],
    ended: endedOf(summary, row, input.now, onInvalidProof),
    changedAt: row.changedAt,
    fieldMeta,
  };
  return { ...detail, winPath: buildWinPath({ ...input.win, summary, detail }) };
}
