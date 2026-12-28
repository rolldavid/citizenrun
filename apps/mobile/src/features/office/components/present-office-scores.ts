import type { CardContext } from '@citizenrun/cards';
import {
  assertNever,
  dealLine,
  disputedTurnoutWords,
  formatDate,
  formatMoney,
  formatNumber,
  leanLabel,
  nobodyElseRan,
  partyLabel,
  resultPeople,
  resultSeatOf,
  seatsNotKnown,
  sentOrNull,
  wholePercentBp,
  voteKindText,
  openSeatCertainty,
} from '@citizenrun/shared';
import type {
  DealInput,
  ImpactLevel,
  Issue,
  OfficeDetail,
  ResultSeat,
  ResultView,
  TFunction,
} from '@citizenrun/shared';
import { createElement } from 'react';
import type { ReactNode } from 'react';

import { dealDepthOf } from '@/features/office/view-models/office.build';
import type { OfficeReadyData } from '@/features/office/view-models/office.types';
import { DEPTH_TEST_IDS, officeDepthOf } from '@/lib/view-models/depth';
import type { OfficeDepth, ResultDepth } from '@/lib/view-models/depth.types';
import type { DealLineProps } from '@/ui/components/deal-line';
import type { FieldProofProps } from '@/ui/components/field-proof-sheet';
import type { LeanBarProps } from '@/ui/components/lean-bar';
import type { MeterInputsProps } from '@/ui/components/meter-inputs';
import type { TableProps } from '@/ui/components/table';
import { toDisplayValue } from '@/ui/display-value';
import type { DisplayValue } from '@/ui/display-value';
import { formatList, noAddressWords, sourceDomain, sourceLine } from '@/ui/present';
import { size, space } from '@/ui/tokens';

import { OfficeResultPeople } from './office-result-people';
import type { OfficeResultPeopleProps, ResultPersonRow } from './office-result-people';
import { OfficeResultSeat, OfficeResultWords, OfficeResultYear } from './office-result-year';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { noVoteOf, noVoteSources, presentNoVote } from './present-no-vote';
import {
  dealPayAndHours,
  formatEstimate,
  issueName,
  payOf,
  plainProof,
  roundEstimate,
} from './present-office';
import type { OfficePageActions } from './present-office';

// SCR-office-slug: the wording of the blocks that state the office's scores, its lean and its past
// results. Each turns the office into the props its block lays out; none reads a clock or a hook.

type DealPart = DealLineProps['parts'][number];
type MeterInput = MeterInputsProps['inputs'][number];
type EaseRow = NonNullable<OfficeDetail['easeInputs']>[number];
type Holder = OfficeDetail['officeholders'][number];

const UNKNOWN: DisplayValue = { text: null, about: false };

/** Words drawn as written: "about" stands before a number, never before a name or a sentence. */
function words(text: string): DisplayValue {
  return { text, about: false };
}

/** `filing_closed` as `filingClosed`: the catalog's name for a stored key. */
function camelCase(key: string): string {
  return key.replaceAll(/_([a-z0-9])/g, (_match, letter: string) => letter.toUpperCase());
}

/**
 * A sentence whose key is built from a stored value. Null for a key the catalog lacks: a value
 * this build has no words for is left out, never shown as its key.
 */
function lookup(
  key: string,
  t: TFunction,
  vars?: Readonly<Record<string, string | number>>,
): string | null {
  const text = t(key, vars);
  return text === key || text === key.slice(key.indexOf(':') + 1) ? null : text;
}

/** The source line of a value checked at a link: "wrencounty.gov. Checked Nov 9."; null with no link to name. */
function sourceText(
  sourceUrl: string | null,
  checkedAt: string | null,
  t: TFunction,
  ctx: CardContext,
): string | null {
  const domain = sourceDomain(sourceUrl);
  if (domain === null) {
    return null;
  }
  // A source checked at no known time has no date to print: the line names the source alone.
  if (checkedAt === null) {
    return domain;
  }
  return sourceLine(
    { sourceUrl, quote: null, confidence: 'high', checkedAt, ruleCitation: null },
    t,
    ctx,
  );
}

// ---------------------------------------------------------------------------------------------------
// Block 3: the deal

function impactWord(level: ImpactLevel, t: TFunction): string {
  switch (level) {
    case 'high':
      return t('common:impact.high');
    case 'medium':
      return t('common:impact.medium');
    case 'low':
      return t('common:impact.low');
    default:
      return assertNever(level);
  }
}

/** The impact the deal states: the headline issue's, or that the office moves none of the viewer's. */
function dealImpact(
  office: OfficeDetail,
  issues: readonly Issue[],
  t: TFunction,
): DealInput['impact'] {
  const headline = office.headlineIssue;
  if (headline !== null) {
    return { level: headline.impactLabel, issueName: issueName(headline.issueId, issues, t) };
  }
  // An empty match on a placeholder cannot tell us what the office controls.
  if (office.placeholder && office.powers.length === 0 && office.issueRelevance.length === 0) {
    return null;
  }
  // Scored for this viewer, and none of their issues is the office's.
  if (office.impactMode === 'personal' && office.impact !== null) {
    return { level: null, issueName: null };
  }
  return null;
}

/** A sentence of the deal: one that states its figure opens what explains the figure. */
function dealPart(
  id: DealPart['id'],
  text: string,
  figure: string | null,
  onPress: () => void,
): DealPart {
  return figure !== null && text.includes(figure) ? { id, text, figure, onPress } : { id, text };
}

/**
 * The deal in whole sentences (L-deal-line, D-517): pay, hours, the impact on the headline issue
 * and the votes it takes to win. Pay opens the pay section; impact and votes open the panel their
 * score is worked out in. A sentence whose value is not known opens nothing. Where only the most
 * the law allows is known the pay sentence says "up to"; an office won by electoral votes states
 * them, and that sentence opens the block that says how it is won.
 */
export function presentDealParts(
  office: OfficeDetail,
  issues: readonly Issue[],
  t: TFunction,
  ctx: CardContext,
  open: { pay: () => void; impact: () => void; votes: () => void; electoral?: () => void },
  depth: OfficeDepth = officeDepthOf(office),
): DealLineProps['parts'] {
  const impact = dealImpact(office, issues, t);
  const { payMax, electoral } = dealDepthOf(depth);
  const sentences = dealLine(
    {
      ...dealPayAndHours(office),
      payMax,
      electoral,
      impact,
      votes: { value: office.votesToWin, about: office.votesEstimated === true },
    },
    t,
    ctx.locale,
  );
  // The sentences come in this order; the impact one only with an impact to state.
  const ids: DealPart['id'][] =
    impact === null ? ['pay', 'hours', 'votes'] : ['pay', 'hours', 'impact', 'votes'];
  const pay = payOf(office);
  // The figure the pay sentence states: the pay, else the most the law allows.
  const payCents = pay.cents ?? payMax?.cents ?? null;
  const parts: DealPart[] = [];
  sentences.forEach((text, index) => {
    const id = ids[index];
    switch (id) {
      case 'pay':
        parts.push(
          dealPart(
            id,
            text,
            payCents === null ? null : formatMoney(payCents, ctx.locale),
            open.pay,
          ),
        );
        break;
      case 'hours':
        parts.push({ id, text });
        break;
      case 'impact':
        parts.push(
          dealPart(
            id,
            text,
            impact?.level == null ? null : impactWord(impact.level, t),
            open.impact,
          ),
        );
        break;
      case 'votes':
        parts.push(
          electoral === null
            ? dealPart(
                id,
                text,
                office.votesToWin === null ? null : formatNumber(office.votesToWin, ctx.locale),
                open.votes,
              )
            : dealPart(
                id,
                text,
                formatNumber(electoral.votesToWin, ctx.locale),
                open.electoral ?? open.votes,
              ),
        );
        break;
      case undefined:
        break;
      default:
        assertNever(id);
    }
  });
  return parts;
}

/**
 * Whether the page says that nobody knows how many hold the office. A placeholder's one notice says
 * that of all its details.
 */
export function saysSeatsNotKnown(office: OfficeDetail): boolean {
  return seatsNotKnown(office) && (!office.placeholder || sentOrNull(office.endedOn) !== null);
}

/** Whether the page can write a sentence of the deal, or has an issue to let the viewer choose. */
export function hasDeal(
  data: Pick<OfficeReadyData, 'office' | 'issues' | 'sections' | 'singleIssue'>,
  t: TFunction,
): boolean {
  if (sentOrNull(data.office.endedOn) !== null) {
    return false;
  }
  return (
    (data.singleIssue !== null && data.office.issueRelevance.length > 0) ||
    data.sections.deal.some((id) => id !== 'impact') ||
    dealImpact(data.office, data.issues, t) !== null
  );
}

// ---------------------------------------------------------------------------------------------------
// Block 8: past results

// The columns whose words stand whole: a year with its kind, then a name and a margin said in
// words. The votes take the room that is left. Narrow screens stack the fields under each year.
const YEAR_WIDTH = size.target * 3 + space.x3;
const WORDS_WIDTH = size.target * 3 + space.x6;

/** "2024 general": the year of the election and what kind it was. */
function resultYear(result: ResultView, t: TFunction): string {
  const year = result.electionDate.slice(0, 4);
  switch (result.kind) {
    case 'primary':
      return t('office:results.yearPrimary', { year });
    case 'primary_runoff':
      return t('office:results.yearPrimaryRunoff', { year });
    case 'general':
      return t('office:results.yearGeneral', { year });
    case 'general_runoff':
      return t('office:results.yearGeneralRunoff', { year });
    case 'special':
      return t('office:results.yearSpecial', { year });
    case 'retention':
      return t('office:results.yearRetention', { year });
    default:
      return assertNever(result.kind);
  }
}

/**
 * The seat a result is of, in plain words: "Ward 1", "Seat 2, short term". Null where the board voted
 * in one contest that day, and for a name nobody has words for.
 */
function seatWords(result: ResultView, t: TFunction): string | null {
  const seat = resultSeatOf(result.seat);
  if (seat === null) {
    return null;
  }
  const words = seat.part === null ? null : seatPartWords(seat.part, t);
  if (words === null) {
    return t('office:results.seat.shortTerm');
  }
  return seat.shortTerm ? t('office:results.seat.partShortTerm', { seat: words }) : words;
}

function seatPartWords(part: NonNullable<ResultSeat['part']>, t: TFunction): string {
  if (part === 'at_large') {
    return t('office:results.seat.atLarge');
  }
  const { kind, label } = part;
  switch (kind) {
    case 'ward':
      return t('office:results.seat.ward', { label });
    case 'district':
      return t('office:results.seat.district', { label });
    case 'seat':
      return t('office:results.seat.seat', { label });
    case 'position':
      return t('office:results.seat.position', { label });
    case 'place':
      return t('office:results.seat.place', { label });
    case 'post':
      return t('office:results.seat.post', { label });
    default:
      return assertNever(kind);
  }
}

/** The names of who won, as the result was sent: a name is data and is never translated. */
function winnerNames(result: ResultView, t: TFunction): string | null {
  const winners = (result.candidates ?? []).filter((candidate) => candidate.winner);
  return winners.length === 0
    ? null
    : formatList(
        winners.map((candidate) => candidate.name),
        t,
      );
}

/**
 * How a vote to keep the holder came out: the yes and the no votes, and whether the holder was
 * kept. Never "won" or "lost": nobody ran against anybody. Null where the counts are not known.
 */
function retentionWords(
  retention: NonNullable<ResultDepth['retention']>,
  t: TFunction,
  ctx: CardContext,
): string | null {
  if (retention.yes === null || retention.no === null) {
    return null;
  }
  const counts = {
    yes: formatNumber(retention.yes, ctx.locale),
    no: formatNumber(retention.no, ctx.locale),
  };
  if (retention.retained === null) {
    return t('office:results.retentionCounts', counts);
  }
  return retention.retained
    ? t('office:results.retained', counts)
    : t('office:results.notRetained', counts);
}

/** Turnout as a rate with what it is a rate of, in words: never a bare percentage (D-942 O-G). */
function turnoutWords(turnout: NonNullable<ResultDepth['turnout']>, t: TFunction): string {
  if (turnout.disputed !== null) {
    const [first, second] = turnout.disputed.counts;
    return disputedTurnoutWords(turnout.disputed.ballots, [first.registered, second.registered], t);
  }
  switch (turnout.basis) {
    case 'registered':
      return t('office:results.turnoutRegistered', { rateBp: turnout.rateBp });
    case 'adults':
      return t('office:results.turnoutAdults', { rateBp: turnout.rateBp });
    default:
      return assertNever(turnout.basis);
  }
}

/** Each count of the registered voters with its own source, where two of them differ. */
function turnoutSources(
  turnout: ResultDepth['turnout'],
  t: TFunction,
  ctx: CardContext,
): FieldProofProps['sources'] {
  return (turnout?.disputed?.counts ?? []).map(({ registered, asOf, sourceUrl }) => {
    const host = sourceDomain(sourceUrl);
    return {
      publisher: host ?? noAddressWords(true, t),
      url: host === null ? null : sourceUrl,
      quote: null,
      checked:
        asOf === null
          ? t('office:sources.checkedNotKnown')
          : t('office:results.asOf', { date: formatDate(asOf, ctx.locale, 'medium') }),
      value: t('office:results.registeredVoters', {
        number: formatNumber(registered, ctx.locale),
      }),
    };
  });
}

/** "General election, November 5, 2024"; a primary of one party names it: "Primary, Republican, ...". */
export function resultName(result: ResultView, t: TFunction, ctx: CardContext): string {
  const kind = voteKindText(result.kind, t);
  const date = formatDate(result.electionDate, ctx.locale, 'long');
  return result.party === null
    ? t('office:results.election', { kind, date })
    : t('office:results.electionParty', { kind, party: partyLabel(result.party, t), date });
}

/**
 * Everyone who ran in a past election, by votes: the name as the count wrote it, the party on a
 * ballot that named parties, the votes, and the share where the votes of all are known. Whoever won
 * is marked; of the others nothing is said. The lines of a count that name nobody are one last row.
 */
export function presentResultPeople(
  office: OfficeDetail,
  result: ResultView,
  t: TFunction,
  ctx: CardContext,
): OfficeResultPeopleProps {
  const { people, otherVotes, gap, missingVotes } = resultPeople(result);
  const figures = (
    votes: number | null,
    shareBp: number | null,
  ): Pick<ResultPersonRow, 'votes' | 'share'> => ({
    votes:
      votes === null
        ? null
        : t('office:results.personVotes', {
            count: votes,
            number: formatNumber(votes, ctx.locale),
          }),
    share: shareBp === null ? null : t('office:results.share', { shareBp }),
  });
  const won = seatsNotKnown(office) ? t('office:results.elected') : t('office:results.won');
  let note: string | null = null;
  if (noVoteOf(result) !== null) {
    // The sheet says over its sources why there are no votes.
    note = null;
  } else if (gap === 'no_votes' && nobodyElseRan(result)) {
    note = t('office:results.uncontested');
  } else if (people.length === 0 || gap === 'no_votes') {
    note = t('office:results.allNotKnown');
  } else if (people.length === 1 && result.contested === true) {
    note = t('office:results.othersNotKnown');
  } else if (missingVotes !== null) {
    note = t('office:results.listShort', {
      count: missingVotes,
      number: formatNumber(missingVotes, ctx.locale),
    });
  } else if (gap === 'over') {
    note = t('office:results.listOver');
  }
  return {
    unofficial: result.certified ? null : t('office:results.unofficial'),
    rows: [
      ...people.map(({ name, party, votes, winner, shareBp }, index) => ({
        key: `${String(index)}:${name}`,
        name,
        party: party === null || office.partisan === false ? null : partyLabel(party, t),
        outcome: winner ? won : null,
        ...figures(votes, shareBp),
      })),
      ...(otherVotes === null
        ? []
        : [
            {
              key: 'other',
              name: t('office:results.otherVotes'),
              party: null,
              outcome: null,
              ...figures(otherVotes.votes, otherVotes.shareBp),
            },
          ]),
    ],
    note,
    testID: OFFICE_TEST_IDS.resultPeople,
  };
}

/** The depth facts of one result. */
function resultDepthOf(depth: OfficeDepth, result: ResultView): ResultDepth | undefined {
  return depth.results.find((each) => each.resultId === result.id);
}

/** Words of a result that stand whole in their cell: they wrap, and are never cut. */
function whole(text: string, testID?: string): ReturnType<typeof createElement> {
  return createElement(OfficeResultWords, testID === undefined ? { text } : { text, testID });
}

/**
 * The past results as a table, newest first as sent: the year, who won, by how many votes and how
 * many were cast. A result that is not certified says so beside its year (D-322). In a partisan
 * contest the winner's party stands after the name, as a word. A vote to keep the holder states
 * its yes and no votes in the margin's place. Where a result's turnout is known the table gains a
 * last column that states it with its basis; a row whose turnout is not known leaves it out, and
 * `presentTurnoutNotKnown` says so once. A row opens everyone who ran, with the source.
 * Null for an office with no result loaded.
 */
export function presentResults(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
  page: Pick<OfficePageActions, 'openProof' | 'proofBind'>,
  depth: OfficeDepth = officeDepthOf(office),
  /** What shares one result, in the head of its footing; undefined where it cannot be shared. */
  shareOf?: (result: ResultView, onStands: () => void) => ReactNode,
): TableProps | null {
  if (office.results.length === 0) {
    return null;
  }
  const count = (value: number | null): DisplayValue =>
    value === null ? UNKNOWN : words(formatNumber(value, ctx.locale));
  const withTurnout = office.results.some(
    (result) => (resultDepthOf(depth, result)?.turnout ?? null) !== null,
  );
  // A vote to keep the holder states its margin in words, so the column reads as words do.
  const marginInWords = office.results.some((result) => result.kind === 'retention');
  return {
    columns: [
      { id: 'year', header: t('office:results.colYear'), width: YEAR_WIDTH },
      {
        id: 'winner',
        // With the number of seats not known, nobody is said to have won alone (D-1111).
        header: seatsNotKnown(office)
          ? t('office:results.colElected')
          : t('office:results.colWinner'),
        width: WORDS_WIDTH,
      },
      {
        id: 'margin',
        header: t('office:results.colMargin'),
        numeric: !marginInWords,
        width: WORDS_WIDTH,
      },
      { id: 'votes', header: t('office:results.colVotes'), numeric: true },
      ...(withTurnout
        ? [{ id: 'turnout', header: t('office:results.turnout'), width: WORDS_WIDTH }]
        : []),
    ],
    rows: office.results.map((result) => {
      const year = resultYear(result, t);
      const seat = seatWords(result, t);
      const noVote = presentNoVote(result, t);
      const each = resultDepthOf(depth, result);
      const retention = result.kind === 'retention' ? (each?.retention ?? null) : null;
      const kept = retention === null ? null : retentionWords(retention, t, ctx);
      const names = winnerNames(result, t);
      const party = each?.winnerParty ?? null;
      // The party is a word after the name, and only where the ballot named parties.
      const winner =
        names !== null && party !== null && office.partisan === true
          ? t('office:results.winnerParty', { name: names, party: partyLabel(party, t) })
          : names;
      let winnerCell: TableProps['rows'][number]['cells'][string];
      if (result.kind === 'retention') {
        // Nobody wins a vote to keep the holder: the cell says what kind of vote it was.
        winnerCell = words(t('office:results.retentionVote'));
      } else if (winner === null) {
        winnerCell = UNKNOWN;
      } else {
        winnerCell = winner === names ? words(winner) : whole(winner);
      }
      let marginCell: TableProps['rows'][number]['cells'][string];
      if (result.kind === 'retention') {
        marginCell = kept === null ? UNKNOWN : whole(kept, DEPTH_TEST_IDS.officeResultRetention);
      } else {
        marginCell =
          result.contested === false
            ? words(
                nobodyElseRan(result)
                  ? t('office:results.uncontested')
                  : t('office:results.noneListed'),
              )
            : // A total of none is no count, so nothing is known of a margin.
              count(result.totalVotes === 0 ? null : result.marginVotes);
      }
      const turnout = each?.turnout ?? null;
      // What the result's footing states as its value: the outcome, in the words of its cells.
      const outcome = kept ?? winner ?? t('common:notKnownYet');
      return {
        id: result.id,
        cells: {
          year:
            result.certified && seat === null
              ? words(year)
              : createElement(OfficeResultYear, {
                  year,
                  ...(seat === null ? {} : { seat }),
                  unofficial: result.certified ? null : t('office:results.unofficial'),
                }),
          winner: winnerCell,
          margin: marginCell,
          votes:
            noVote === null
              ? count(result.totalVotes === 0 ? null : result.totalVotes)
              : words(t('office:results.noVote.votes')),
          ...(withTurnout
            ? {
                turnout:
                  turnout === null
                    ? null
                    : whole(turnoutWords(turnout, t), DEPTH_TEST_IDS.officeResultTurnout),
              }
            : {}),
        },
        // With neither a source nor a name on file there is nothing to open.
        ...(result.sourceUrl === null &&
        (result.candidates ?? []).length === 0 &&
        (turnout?.disputed ?? null) === null
          ? {}
          : {
              onPress: () => {
                const bind = page.proofBind(null);
                const action = shareOf?.(result, bind.onClose);
                const proof = plainProof(
                  {
                    label: resultName(result, t, ctx),
                    value: outcome,
                    sourceUrl: result.sourceUrl,
                    quote: null,
                    checkedAt: result.checkedAt,
                    confidence: null,
                  },
                  t,
                  ctx,
                  bind,
                );
                const people =
                  result.kind === 'retention'
                    ? null
                    : createElement(
                        OfficeResultPeople,
                        presentResultPeople(office, result, t, ctx),
                      );
                page.openProof({
                  ...proof,
                  ...(action === undefined ? {} : { action }),
                  ...(noVote === null ? {} : { derived: noVote.sentence }),
                  sources: [
                    ...(noVote === null ? proof.sources : noVoteSources(noVote, proof.sources, t)),
                    ...turnoutSources(turnout, t, ctx),
                  ],
                  body: seat === null ? people : createElement(OfficeResultSeat, { seat }, people),
                });
              },
            }),
      };
    }),
    caption: t('office:results.caption'),
    testID: OFFICE_TEST_IDS.results,
  };
}

/** The most results the line under them names by their years. */
const NAMED_YEARS = 3;

/**
 * The one line under the past results that says of which of them the turnout is not known. Null where
 * it is known of all, and of none: the results then have no turnout to miss.
 */
export function presentTurnoutNotKnown(
  office: OfficeDetail,
  t: TFunction,
  { locale }: Pick<CardContext, 'locale'>,
  depth: OfficeDepth = officeDepthOf(office),
): string | null {
  const held = office.results.filter((result) => noVoteOf(result) === null);
  const total = held.length;
  // The turnout of the newest vote to keep the holder stands with what it takes to win.
  const { turnout, retention } = office.winPath.result;
  const elsewhere = turnout === null ? null : (retention?.resultId ?? null);
  const without = held.filter(
    (result) => result.id !== elsewhere && (resultDepthOf(depth, result)?.turnout ?? null) === null,
  );
  if (without.length === 0 || without.length === total) {
    return null;
  }
  if (without.length > NAMED_YEARS) {
    return t('office:results.turnoutNotKnownMany', {
      number: formatNumber(without.length, locale),
      total: formatNumber(total, locale),
    });
  }
  const years = without.map((result) => result.electionDate.slice(0, 4));
  // A year with two results names each by its kind and its seat, as its row does.
  const alone = years.every(
    (year) => office.results.filter((each) => each.electionDate.startsWith(year)).length === 1,
  );
  const named = without.map((result) => {
    const year = resultYear(result, t);
    const seat = seatWords(result, t);
    return seat === null ? year : t('office:results.yearSeat', { year, seat });
  });
  return t('office:results.turnoutNotKnown', {
    // A seat with a name nobody has words for reads as the contest beside it: it is said once.
    years: formatList(
      alone
        ? years
        : named.filter((each, n) => without[n]?.seat === null || named.indexOf(each) === n),
      t,
    ),
  });
}

// ---------------------------------------------------------------------------------------------------
// Block 9: how the district votes

export type LeanProps = {
  bar: LeanBarProps;
  /** The sentence a screen reader hears for the bar. */
  label: string;
  /** The seat is decided in the primary, not in November. */
  primaryDecides: boolean;
};

/**
 * How the district votes (L-lean-label): the bar, its label and whether the primary decides. The
 * two sides keep their ends, and the disc stands between them where the district votes (C-LeanBar).
 * Null for a nonpartisan office with no lean to show.
 */
export function presentLean(office: OfficeDetail, t: TFunction): LeanProps | null {
  const { lean } = office;
  if (office.partisan === false && lean.points === null) {
    return null;
  }
  const worded = leanLabel(lean.points, lean.basis, t);
  let label: string;
  if (worded === null) {
    label = t('office:lean.a11yUnknown');
  } else if (worded.approximate) {
    label = t('office:lean.a11yApproximate', { lean: worded.text });
  } else {
    label = t('office:lean.a11y', { lean: worded.text });
  }
  return {
    bar: {
      points: lean.points,
      text: worded?.text ?? null,
      approximate: worded?.approximate ?? false,
      // Positive points lean Democratic: that word stands at the start end.
      leadingLabel: t('office:lean.moreDemocratic'),
      trailingLabel: t('office:lean.moreRepublican'),
      accessibilityLabel: label,
      testID: OFFICE_TEST_IDS.lean,
    },
    label,
    primaryDecides: office.decidedIn === 'primary',
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 13: what Ease is worked out from

type Worded = { sentence: string | null; unknownLabel: string };

/** What filing asks, from the office's own signatures and fee: the stored weight is never shown. */
function ballotCostSentence(office: OfficeDetail, t: TFunction, ctx: CardContext): string | null {
  const { signaturesRequired, filingFeeCents } = office;
  const signatures =
    signaturesRequired === null ? null : formatNumber(signaturesRequired, ctx.locale);
  const fee = filingFeeCents === null ? null : formatMoney(filingFeeCents, ctx.locale);
  if (signatures !== null) {
    if (fee === null) {
      return t('office:ease.input.ballotCostSignatures', { signatures });
    }
    return filingFeeCents === 0
      ? t('office:ease.input.ballotCostSignaturesNoFee', { signatures })
      : t('office:ease.input.ballotCostBoth', { signatures, fee });
  }
  if (fee === null) {
    return null;
  }
  return filingFeeCents === 0
    ? t('office:ease.input.ballotCostNoFee')
    : t('office:ease.input.ballotCostFee', { fee });
}

/** One input of Ease in words: its sentence when it is known, and what it is called when it is not. */
function easeWords(row: EaseRow, office: OfficeDetail, t: TFunction, ctx: CardContext): Worded {
  const { value } = row;
  // A value the score was worked out without has no sentence, whatever the row carries.
  const known = row.known ? value : null;
  switch (row.key) {
    case 'votes_to_win': {
      const unknownLabel = t('office:ease.input.votesToWinUnknown');
      if (known === null) {
        return { sentence: null, unknownLabel };
      }
      const votes = { value: formatNumber(known, ctx.locale) };
      return {
        sentence:
          office.votesEstimated === true
            ? t('office:ease.input.votesToWin_about', votes)
            : t('office:ease.input.votesToWin', votes),
        unknownLabel,
      };
    }
    case 'uncontested': {
      let sentence: string | null = null;
      if (known === 0) {
        sentence = t('office:ease.input.uncontestedNone');
      } else if (known === 0.5) {
        sentence = t('office:ease.input.uncontestedOne');
      } else if (known === 1) {
        sentence = t('office:ease.input.uncontestedBoth');
      }
      return { sentence, unknownLabel: t('office:ease.input.uncontestedUnknown') };
    }
    case 'open_seat': {
      let sentence: string | null = null;
      if (known === 1) {
        // A seat that no source states to be open is never said to be.
        sentence =
          office.openSeat !== null && openSeatCertainty(office.openSeat) === 'certain'
            ? t('office:ease.input.openSeatYes')
            : t('office:ease.input.openSeatLikely');
      } else if (known === 0) {
        sentence = t('office:ease.input.openSeatNo');
      }
      return { sentence, unknownLabel: t('office:ease.input.openSeatUnknown') };
    }
    case 'margin_pct':
      return {
        sentence:
          known === null
            ? null
            : t('office:ease.input.marginPct', {
                value: formatNumber(Math.round(known), ctx.locale),
              }),
        unknownLabel: t('office:ease.input.marginPctUnknown'),
      };
    case 'incumbent_cash':
      return {
        sentence:
          known === null
            ? null
            : t('office:ease.input.incumbentCash', { amount: formatMoney(known, ctx.locale) }),
        unknownLabel: t('office:ease.input.incumbentCashUnknown'),
      };
    case 'ballot_cost':
      return {
        sentence: row.known ? ballotCostSentence(office, t, ctx) : null,
        unknownLabel: t('office:ease.input.ballotCostUnknown'),
      };
    case 'deadline_pressure': {
      const unknownLabel = t('office:ease.input.deadlineUnknown');
      // Filing that has closed is said in the note's own words, in place of how soon it closes.
      if (row.note === 'filing_closed') {
        return { sentence: lookup('office:ease.note.filingClosed', t), unknownLabel };
      }
      let sentence: string | null = null;
      if (known === 1) {
        sentence = t('office:ease.input.deadlineSoon');
      } else if (known === 0.5) {
        sentence = t('office:ease.input.deadlineMonth');
      } else if (known === 0) {
        sentence = t('office:ease.input.deadlineLater');
      }
      return { sentence, unknownLabel };
    }
    case 'lean': {
      const worded = known === null ? null : leanLabel(known, office.lean.basis, t);
      return {
        sentence: worded === null ? null : t('office:ease.input.lean', { lean: worded.text }),
        unknownLabel: t('office:ease.input.leanUnknown'),
      };
    }
    case 'cash_advantage': {
      // The benchmark is the win path's when it is the group row the input read (D-949).
      const benchmark = office.winPath.money.benchmark;
      const level = row.note === 'benchmark_national' ? 'national' : 'state';
      const amount =
        benchmark?.groupLevel === level ? (benchmark.medianReceiptsCents ?? null) : null;
      return {
        sentence:
          known === null || amount === null
            ? null
            : t('office:ease.input.cashAdvantage', {
                percent: formatNumber(known / 100, ctx.locale),
                amount: formatMoney(amount, ctx.locale),
              }),
        unknownLabel: t('office:ease.input.cashAdvantageUnknown'),
      };
    }
    case 'turnout':
      return {
        // The base of an estimate: never said as if it were exact.
        sentence:
          known === null
            ? null
            : wholePercentBp(known) === 0
              ? t('office:ease.input.turnoutUnder', { rateBp: 100 })
              : t('office:ease.input.turnout', { rateBp: wholePercentBp(known) }),
        unknownLabel: t('office:ease.input.turnoutUnknown'),
      };
    default:
      return assertNever(row.key);
  }
}

/**
 * What Ease was worked out from, one input per stored row in its order (L-ease-labels): a whole
 * sentence with its source, or the input's name when nobody knows it. A row's note follows it as
 * a sentence of its own. An office with no stored inputs has none.
 */
export function presentEaseInputs(
  office: OfficeDetail,
  t: TFunction,
  ctx: CardContext,
): MeterInputsProps['inputs'] {
  const inputs: MeterInput[] = [];
  for (const row of office.easeInputs ?? []) {
    const source = sourceText(row.sourceUrl, row.checkedAt, t, ctx);
    inputs.push({ id: row.key, ...easeWords(row, office, t, ctx), source });
    if (row.note === null || row.note === 'filing_closed') {
      continue;
    }
    const note = lookup(`office:ease.note.${camelCase(row.note)}`, t);
    if (note !== null) {
      inputs.push({ id: `${row.key}-note`, sentence: note, unknownLabel: '', source });
    }
  }
  return inputs;
}

// ---------------------------------------------------------------------------------------------------
// Block 13: what Impact is worked out from

function relevanceSentence(relevance: 0 | 1 | 2 | 3, issue: string, t: TFunction): string {
  switch (relevance) {
    case 3:
      return t('office:impact.input.decides', { issue });
    case 2:
      return t('office:impact.input.shares', { issue });
    case 1:
      return t('office:impact.input.indirect', { issue });
    case 0:
      return t('office:impact.input.none', { issue });
    default:
      return assertNever(relevance);
  }
}

/** How many people share the office's decisions: the board's size, or that one person holds it. */
function boardSentence(office: OfficeDetail, t: TFunction, ctx: CardContext): string | null {
  const { bodySize } = office;
  if (bodySize !== null && bodySize > 1) {
    return t('office:impact.input.board', { size: formatNumber(bodySize, ctx.locale) });
  }
  return !seatsNotKnown(office) && office.seats === 1 ? t('office:impact.input.boardOne') : null;
}

/**
 * What Impact was worked out from: what the office does about each of the viewer's issues, with
 * the source of the power that says so, then the people it serves, how many share its decisions
 * and how long a term lasts.
 */
export function presentImpactInputs(
  office: OfficeDetail,
  issues: readonly Issue[],
  t: TFunction,
  ctx: CardContext,
): MeterInputsProps['inputs'] {
  const { impactInputs, fieldMeta } = office;
  const ofField = (field: 'bodySize' | 'termYears'): string | null => {
    const meta = fieldMeta[field];
    return meta === undefined ? null : sourceText(meta.sourceUrl, meta.checkedAt, t, ctx);
  };
  const inputs: MeterInput[] = impactInputs.issues.map(({ issueId, relevance }) => {
    const power = office.powers.find((each) => each.issueIds.includes(issueId));
    return {
      id: `issue-${issueId}`,
      sentence: relevanceSentence(relevance, issueName(issueId, issues, t), t),
      unknownLabel: '',
      source: power === undefined ? null : sourceText(power.sourceUrl, power.checkedAt, t, ctx),
    };
  });
  const { population } = impactInputs;
  inputs.push(
    {
      id: 'population',
      sentence:
        population === null
          ? null
          : t('office:impact.input.population', {
              population: formatNumber(population, ctx.locale),
            }),
      unknownLabel: t('office:impact.input.populationUnknown'),
      source: null,
    },
    {
      id: 'board',
      sentence: boardSentence(office, t, ctx),
      unknownLabel: seatsNotKnown(office)
        ? t('office:impact.input.seatsUnknown')
        : t('office:impact.input.boardUnknown'),
      source: ofField('bodySize'),
    },
    {
      id: 'term',
      sentence:
        office.termYears === null
          ? null
          : t('office:impact.input.term', { count: office.termYears }),
      unknownLabel: t('office:impact.input.termUnknown'),
      source: ofField('termYears'),
    },
  );
  return inputs;
}

// ---------------------------------------------------------------------------------------------------
// Block 13: the campaign's time and cost

export type EffortProps = {
  hours: DisplayValue;
  cost: DisplayValue;
  /** What the estimate assumes, one sentence each, by the stored key. */
  assumptions: readonly { key: string; text: string }[];
};

/** One assumption in words; null for one this build has no words for, or no value to state. */
function assumptionSentence(
  entry: NonNullable<OfficeDetail['effort']>['assumptions'][number],
  t: TFunction,
  ctx: CardContext,
): string | null {
  const { key, value } = entry;
  if (value === null) {
    // A fee nobody knows is still an assumption the estimate was made without.
    return key === 'filing_fee' ? lookup('office:effort.filingFeeUnknown', t) : null;
  }
  return lookup(
    `office:effort.${camelCase(key)}`,
    t,
    entry.unit === 'cents'
      ? { amount: formatMoney(value, ctx.locale) }
      : { value: formatNumber(value, ctx.locale) },
  );
}

/**
 * The campaign's time and cost, both estimates and so both "about", and what the estimate assumes.
 * Neither is known for an office with no estimate.
 */
export function presentEffort(office: OfficeDetail, t: TFunction, ctx: CardContext): EffortProps {
  const { effort } = office;
  return {
    hours: toDisplayValue(
      { value: effort?.hours ?? null, meta: null },
      (hours) => t('office:effort.hours', { count: roundEstimate(hours) }),
      true,
    ),
    cost: toDisplayValue(
      { value: effort?.costCents ?? null, meta: null },
      (cents) => formatEstimate(cents, ctx),
      true,
    ),
    assumptions: (effort?.assumptions ?? []).flatMap((entry) => {
      const text = assumptionSentence(entry, t, ctx);
      return text === null ? [] : [{ key: entry.key, text }];
    }),
  };
}

// ---------------------------------------------------------------------------------------------------
// Block 10: a holder's campaign cash

/** A holder's campaign cash with the day it was reported; null for a holder with none on record. */
export function presentCash(holder: Holder, t: TFunction, ctx: CardContext): DisplayValue | null {
  const { cashOnHandCents, cashAsOf } = holder;
  if (cashOnHandCents === null) {
    return null;
  }
  const amount = formatMoney(cashOnHandCents, ctx.locale);
  return words(
    cashAsOf === null
      ? amount
      : t('office:holder.cashAsOf', {
          amount,
          date: formatDate(cashAsOf, ctx.locale, 'medium'),
        }),
  );
}
