import { payMinimum, sentOrNull } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';

import type { OfficeDepth } from '@/lib/view-models/depth.types';
import type { RunDepth, WinFacts, WinPartKey } from '@/lib/view-models/win.types';

import type {
  OfficeDealPart,
  OfficeFactKey,
  OfficeLeadFact,
  OfficeMissingItem,
  OfficeSection,
  OfficeSectionId,
  OfficeSections,
} from './office.types';
import { officeComingVotes } from './office-votes';

// What the office page holds and what it does not, section by section. The screen draws the known
// facts, names the missing ones once under them, and names the sections with nothing once at the
// end. It does no checking of its own.

/** The order the sections stand in on the page, and so the order the empty ones are named in. */
export const OFFICE_SECTION_ORDER: readonly OfficeSectionId[] = [
  'holders',
  'pay',
  'filing',
  'lean',
  'results',
  'win',
  'controls',
  'budget',
  'board',
  'effort',
];

/** What the block of an office won by electoral votes says itself: how each state voted, and what wins it. */
const SAID_BY_ELECTORAL: readonly OfficeSectionId[] = ['results', 'win'];

/** The lead tiles, strongest first: the page leads with the first two it holds. */
const LEAD_ORDER: readonly OfficeLeadFact[] = ['pay', 'votes', 'term', 'hours'];
const LEAD_COUNT = 2;

/** One fact or gap of a section; `null` where it is neither held nor named as missing. */
type Entry = {
  known: OfficeFactKey | null;
  missing: OfficeMissingItem | null;
};

/** A fact by whether it is held. `item` is null for a fact whose absence is not worth naming. */
function entry(held: boolean, key: OfficeFactKey, item: OfficeMissingItem | null): Entry {
  return held ? { known: key, missing: null } : { known: null, missing: item };
}

function section(id: OfficeSectionId, entries: readonly Entry[]): OfficeSection {
  return {
    id,
    known: entries.flatMap(({ known }) => (known === null ? [] : [known])),
    missing: entries.flatMap(({ missing }) => (missing === null ? [] : [missing])),
  };
}

/**
 * Whether the page can state what the office pays: an amount, its maximum, or that it is unpaid. The
 * least the law allows is not among them: the pay stays not known beside it (D-1111).
 */
function payHeld(office: OfficeDetail): boolean {
  return (
    office.payKind === 'none' ||
    office.payAmountCents !== null ||
    office.payAnnualCents !== null ||
    office.payMaxCents !== null
  );
}

function hoursHeld(office: OfficeDetail): boolean {
  return office.fullTime === true || office.hoursPerWeek !== null;
}

/** A seat filled at a caucus or a meeting has no filing window, so it lacks none. */
function filledWithoutFiling(office: OfficeDetail): boolean {
  return office.partySelection === 'caucus' || office.partySelection === 'party_meeting';
}

/** Where the page says that a holder has reached the term limit, none is looked for beside it. */
function saysTermLimit(office: OfficeDetail): boolean {
  return office.officeholders.some(
    (holder) => sentOrNull(holder.leaving)?.reason === 'term_limited',
  );
}

function paySection(office: OfficeDetail): OfficeSection {
  const amountHeld = office.payAmountCents !== null || office.payAnnualCents !== null;
  return section('pay', [
    entry(payHeld(office), 'payAmountCents', 'pay'),
    entry(
      office.payKind !== 'none' && amountHeld && office.payMaxCents !== null,
      'payMaxCents',
      null,
    ),
    entry(payMinimum(office) !== null, 'payMinCents', null),
    entry(hoursHeld(office), 'hoursPerWeek', 'hours'),
    entry(office.termYears !== null, 'termYears', 'term'),
    entry(office.benefits !== null, 'benefits', 'benefits'),
    // Worked out from the hours and the meeting times, which are named themselves.
    entry(office.fitsDayJob !== null, 'fitsDayJob', null),
    entry((office.meetingTimes?.length ?? 0) > 0, 'meetingTimes', 'meetingTimes'),
    entry(office.termPayCents !== null, 'termPayCents', null),
    entry(office.effectiveHourlyCents !== null, 'effectiveHourlyCents', null),
    // Most offices have no pending change, so its absence is not a gap.
    entry(office.payChangeNote !== null, 'payChangeNote', null),
    entry(
      office.termLimitTerms !== null,
      'termLimitTerms',
      saysTermLimit(office) ? null : 'termLimit',
    ),
  ]);
}

function filingSection(office: OfficeDetail, run: RunDepth, now: Date): OfficeSection {
  // With no election there is no window to know, and a seat filled at a meeting never has one.
  const hasWindow = office.filingStatus !== 'no_election' && !filledWithoutFiling(office);
  const closesOn = (office.nextElectionDetail?.filingDeadline ?? null) !== null;
  return section('filing', [
    entry(office.partySelection !== null, 'partySelection', null),
    // Of a window that has closed no day is still looked for.
    entry(
      hasWindow && closesOn,
      'filingDeadline',
      hasWindow && office.filingStatus !== 'closed' ? 'filingDeadline' : null,
    ),
    entry(office.filingFeeCents !== null, 'filingFeeCents', 'filingFee'),
    entry(office.signaturesRequired !== null, 'signaturesRequired', 'signatures'),
    entry(office.whereToFile !== null, 'whereToFile', 'whereToFile'),
    // An empty list is known: nothing is asked of a person. It is not a gap, and nothing is said.
    entry(
      (office.eligibility?.length ?? 0) > 0,
      'eligibility',
      office.eligibility === null ? 'whoCanRun' : null,
    ),
    entry(
      officeComingVotes(office, now).length > 0,
      'electionDate',
      office.filingStatus === 'no_election' ? null : 'electionDay',
    ),
    entry((office.effort?.costCents ?? null) !== null, 'costToRunCents', null),
    entry((run.steps?.length ?? 0) > 0, 'runSteps', null),
  ]);
}

/** A nonpartisan office with no lean has no gap there: nothing is said of it. */
function leanSection(office: OfficeDetail): OfficeSection {
  return section('lean', [
    entry(office.lean.points !== null, 'lean', office.partisan === false ? null : 'lean'),
  ]);
}

/**
 * What it takes to win. A part the API does not show is no gap. The last result and the ballot
 * steps are named by the sections that hold them, so they are not named a second time here. Where
 * electoral votes win the office, the page says how many, and no count of votes is looked for.
 */
function winSection(win: WinFacts, depth: OfficeDepth): OfficeSection {
  const named: Readonly<Record<WinPartKey, OfficeMissingItem | null>> = {
    last_result: null,
    votes_to_win: depth.electoral === null ? 'votesToWin' : null,
    money: 'campaignMoney',
    record: 'holderRecord',
    ballot: null,
  };
  return section(
    'win',
    win.parts.map((part) => entry(part.state === 'known', part.key, named[part.key])),
  );
}

/** An office held by one person has no board, and so no gap. */
function boardSection(office: OfficeDetail): OfficeSection {
  const board = office.boardControl;
  return section(
    'board',
    board === null
      ? []
      : [
          entry(board.seatsUpNext !== null, 'seatsUpNext', 'seatsUpNext'),
          entry(board.majority !== null, 'majority', 'boardSize'),
          entry((board.partySplit?.length ?? 0) > 0, 'partySplit', null),
        ],
  );
}

/** The holders. A seat known to be vacant is a fact, not a gap, and so is why a seat has no name. */
function holdersSection(office: OfficeDetail): OfficeSection {
  const answered = (sentOrNull(office.unnamedSeats)?.length ?? 0) > 0;
  return section('holders', [
    entry(office.officeholders.length > 0, 'officeholders', null),
    entry(
      office.openSeat === 'vacant',
      'vacant',
      office.officeholders.length > 0 || answered ? null : 'holder',
    ),
    entry(answered, 'unnamedSeats', null),
  ]);
}

function resultsSection(office: OfficeDetail): OfficeSection {
  return section('results', [entry(office.results.length > 0, 'results', 'results')]);
}

function controlsSection(office: OfficeDetail): OfficeSection {
  return section('controls', [entry(office.powers.length > 0, 'powers', 'powers')]);
}

function budgetSection(office: OfficeDetail): OfficeSection {
  return section('budget', [entry(office.budget.cents !== null, 'budget', 'budget')]);
}

/** How hard, how much. Impact depends on the viewer's issues, so its absence is not a gap. */
function effortSection(office: OfficeDetail): OfficeSection {
  return section('effort', [
    entry(office.ease !== null, 'ease', 'ease'),
    entry(office.impact !== null, 'impact', null),
    entry(office.effort !== null, 'effort', 'campaignCost'),
  ]);
}

/** The lead tiles the page holds, strongest first, two at most. */
function leadFactsOf(office: OfficeDetail, depth: OfficeDepth): OfficeLeadFact[] {
  const held: Readonly<Record<OfficeLeadFact, boolean>> = {
    pay: payHeld(office),
    votes: office.votesToWin !== null || depth.electoral !== null,
    term: office.termYears !== null,
    hours: hoursHeld(office),
  };
  return LEAD_ORDER.filter((fact) => held[fact]).slice(0, LEAD_COUNT);
}

/** The sentences of the deal that can be written (L-deal-line); an amount needs its period. */
function dealPartsOf(office: OfficeDetail, depth: OfficeDepth): OfficeDealPart[] {
  const amount = office.payAmountCents !== null || office.payAnnualCents !== null;
  const pay =
    office.payKind === 'none' ||
    office.payAnnualCents !== null ||
    (office.payAmountCents !== null && office.payPeriod !== null) ||
    (!amount && depth.pay.max.value !== null && depth.pay.maxPeriod !== null);
  const parts: readonly [OfficeDealPart, boolean][] = [
    ['pay', pay],
    ['hours', hoursHeld(office)],
    ['impact', true], // its sentence is written only where the office has an impact to state
    ['votes', office.votesToWin !== null || depth.electoral !== null],
  ];
  return parts.flatMap(([part, held]) => (held ? [part] : []));
}

/**
 * An office whose government has ended keeps what is on record of it: who held it, its results, its
 * pay, its powers and its budget. What speaks of running for it is not on the page, and nothing is
 * named as still being collected (D-1111).
 */
function endedSectionsOf(office: OfficeDetail): OfficeSections {
  const kept = ({ id, known }: OfficeSection): OfficeSection => ({ id, known, missing: [] });
  const gone = (id: OfficeSectionId): OfficeSection => ({ id, known: [], missing: [] });
  return {
    lead: [],
    deal: [],
    byId: {
      holders: kept(holdersSection(office)),
      pay: kept(paySection(office)),
      filing: gone('filing'),
      lean: gone('lean'),
      results: kept(resultsSection(office)),
      win: gone('win'),
      controls: kept(controlsSection(office)),
      budget: kept(budgetSection(office)),
      board: gone('board'),
      effort: gone('effort'),
    },
    empty: [],
  };
}

/** What the page holds and lacks, by section, with the sections it has nothing for. */
export function officeSectionsOf(input: {
  office: OfficeDetail;
  depth: OfficeDepth;
  win: WinFacts;
  run: RunDepth;
  /** The time the days of the coming votes are read at. */
  now: Date;
}): OfficeSections {
  const { office, depth, win, run, now } = input;
  if (sentOrNull(office.endedOn) !== null) {
    return endedSectionsOf(office);
  }
  const byId: Readonly<Record<OfficeSectionId, OfficeSection>> = {
    holders: holdersSection(office),
    pay: paySection(office),
    filing: filingSection(office, run, now),
    lean: leanSection(office),
    results: resultsSection(office),
    win: winSection(win, depth),
    controls: controlsSection(office),
    budget: budgetSection(office),
    board: boardSection(office),
    effort: effortSection(office),
  };
  return {
    lead: leadFactsOf(office, depth),
    deal: dealPartsOf(office, depth),
    byId,
    empty: OFFICE_SECTION_ORDER.filter(
      (id) =>
        byId[id].known.length === 0 &&
        byId[id].missing.length > 0 &&
        !(depth.electoral !== null && SAID_BY_ELECTORAL.includes(id)),
    ),
  };
}
