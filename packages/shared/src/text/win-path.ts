import { formatDate } from '../i18n/format/date.ts';
import { formatLocalTime } from '../i18n/format/local-time.ts';
import { formatMoney } from '../i18n/format/money.ts';
import { formatNumber } from '../i18n/format/number.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import { roundHalfAwayFromZero } from '../num/rounding.ts';
import type {
  OfficeSummary,
  OfficeWinLine,
  WinBallotPart,
  WinBenchmark,
  WinMoneyHolder,
  WinMoneyKinds,
  WinMoneyPart,
  WinPath,
  WinRecordPart,
  WinRecordTopic,
  WinResultPart,
  WinVotesPart,
} from '../schemas/civic.ts';
import { soleRunOf } from '../office/result-people.ts';
import { seatsNotKnown } from './seats-known.ts';
import { sentOrNull } from './sent-or-null.ts';

// L-win-path (D-943, D-948): the "What it takes to win" sentences, templates only. Every output
// string is one whole catalog value; numbers, money and dates are formatted before interpolation.

/** Per part, in order; [] for a not_shown part. `headline`: at most four sentences joining the parts. */
export type WinPathText = {
  headline: string[];
  result: string[];
  votes: string[];
  money: string[];
  record: string[];
  ballot: string[];
};

type VoteOption = NonNullable<WinRecordTopic['latest'][number]['option']>;
type RecordRow = WinRecordTopic['latest'][number];
type InsideKind = NonNullable<NonNullable<OfficeWinLine['money']>['largestKind']>;
type OutsideChannel = WinMoneyKinds['outside'][number]['channel'];

/** The channelIndex order of the spending channels; the funding code is not imported here. */
const OUTSIDE_ORDER: readonly OutsideChannel[] = [
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
];

/** The type breakdown's party entry, which the party sentence carries on its own. */
const PARTY_KIND = 'party';

function yearOf(date: string): number {
  return Number(date.slice(0, 4));
}

function longDate(date: string, locale: string): string {
  return formatDate(date, locale, 'long');
}

/** Campaign money in whole dollars, as L-win-path writes it. */
function dollars(cents: number, locale: string): string {
  return formatMoney(roundHalfAwayFromZero(cents / 100) * 100, locale);
}

/** Points with one decimal place, as L-win-path writes them. */
function points(value: number, locale: string): string {
  return formatNumber(value, locale, 1);
}

/** Points as basis points for the catalog's percent formatter. */
function pointsBp(value: number): number {
  return roundHalfAwayFromZero(value * 100);
}

/** Joins words with the catalog's list patterns ("A", "A and B", "A, B, and C"). */
function joinList(items: readonly string[], t: TFunction): string {
  const [first, second] = items;
  const last = items.at(-1);
  if (first === undefined || last === undefined) {
    return '';
  }
  if (second === undefined) {
    return first;
  }
  if (items.length === 2) {
    return t('common:list.pair', { first, second });
  }
  let head = first;
  for (const next of items.slice(1, -1)) {
    head = t('common:list.joiner', { head, next });
  }
  return t('common:list.series', { head, last });
}

/** The two-year period ending in `cycle`: "2025-26" for 2026. */
function cycleText(cycle: number, t: TFunction): string {
  return t('office:winPath.money.cycle', {
    from: String(cycle - 1),
    to: String(cycle).slice(2),
  });
}

function optionText(option: VoteOption, t: TFunction): string {
  switch (option) {
    case 'yes':
      return t('office:winPath.option.yes');
    case 'no':
      return t('office:winPath.option.no');
    case 'present':
      return t('office:winPath.option.present');
    case 'abstain':
      return t('office:winPath.option.abstain');
    case 'absent':
      return t('office:winPath.option.absent');
    case 'excused':
      return t('office:winPath.option.excused');
    case 'not_voting':
      return t('office:winPath.option.notVoting');
  }
}

function kindText(kind: InsideKind, t: TFunction): string {
  switch (kind) {
    case 'small_donors':
      return t('office:winPath.kind.smallDonors');
    case 'individuals':
      return t('office:winPath.kind.individuals');
    case 'committees':
      return t('office:winPath.kind.committees');
    case 'party':
      return t('office:winPath.kind.party');
    case 'own':
      return t('office:winPath.kind.own');
  }
}

/** A type breakdown kind as the funding catalog names it; a code outside the vocabulary reads as other committees. */
function committeeKindText(code: string, t: TFunction): string {
  switch (code) {
    case 'party':
      return t('funding:committeeKind.party');
    case 'pac_corporation':
      return t('funding:committeeKind.pac_corporation');
    case 'pac_labor':
      return t('funding:committeeKind.pac_labor');
    case 'pac_membership':
      return t('funding:committeeKind.pac_membership');
    case 'pac_trade':
      return t('funding:committeeKind.pac_trade');
    case 'pac_cooperative':
      return t('funding:committeeKind.pac_cooperative');
    case 'pac_corporation_without_stock':
      return t('funding:committeeKind.pac_corporation_without_stock');
    case 'pac_other':
      return t('funding:committeeKind.pac_other');
    case 'leadership_pac':
      return t('funding:committeeKind.leadership_pac');
    case 'candidate_committee':
      return t('funding:committeeKind.candidate_committee');
    default:
      return t('funding:committeeKind.other_committee');
  }
}

// ---------------------------------------------------------------------------------------------
// (a) The last result

/** The seats an office fills; `seats` says nothing when `seatsKnown` is false (D-1111). */
type Seats = Pick<OfficeSummary, 'seats'> & Partial<Pick<OfficeSummary, 'seatsKnown'>>;

/**
 * The result's own sentence (W1 to W5), or null when the stored result says neither. Where the
 * number of seats is not known, the race is said to be decided, never won by one person (D-1111).
 */
function resultClause(
  part: WinResultPart,
  office: Seats,
  t: TFunction,
  locale: string,
): string | null {
  const retention = part.retention;
  const unknownSeats = seatsNotKnown(office);
  if (retention !== null) {
    const vars = { points: pointsBp(retention.yesPoints), year: yearOf(retention.electionDate) };
    // The stored outcome under the state's threshold, never yes against no; with none stated, the
    // yes share alone (D-1049).
    if (retention.retained === null) {
      return retention.certified
        ? t('office:winPath.result.retentionShare', vars)
        : t('office:winPath.result.retentionShareUnofficial', vars);
    }
    if (retention.retained) {
      return retention.certified
        ? t('office:winPath.result.retained', vars)
        : t('office:winPath.result.retainedUnofficial', vars);
    }
    return retention.certified
      ? t('office:winPath.result.notRetained', vars)
      : t('office:winPath.result.notRetainedUnofficial', vars);
  }
  const general = part.general;
  if (general === null) {
    return null;
  }
  const year = yearOf(general.electionDate);
  const sole = soleRunOf(general);
  if (sole === 'none_listed') {
    return general.certified
      ? t('office:winPath.result.noneListed', { year })
      : t('office:winPath.result.noneListedUnofficial', { year });
  }
  if (sole === 'nobody_else') {
    if (unknownSeats) {
      return general.certified
        ? t('office:winPath.result.uncontested', { year })
        : t('office:winPath.result.uncontestedUnofficial', { year });
    }
    return general.certified
      ? t('office:winPath.result.unopposed', { year })
      : t('office:winPath.result.unopposedUnofficial', { year });
  }
  if (general.marginVotes === null) {
    return null;
  }
  const count = general.marginVotes;
  if (general.marginPoints === null) {
    if (unknownSeats) {
      return general.certified
        ? t('office:winPath.result.decidedByVotes', { count, year })
        : t('office:winPath.result.decidedByVotesUnofficial', { count, year });
    }
    return general.certified
      ? t('office:winPath.result.wonByVotes', { count, year })
      : t('office:winPath.result.wonByVotesUnofficial', { count, year });
  }
  const vars = { count, points: points(general.marginPoints, locale), year };
  if (unknownSeats) {
    return general.certified
      ? t('office:winPath.result.decidedBy', vars)
      : t('office:winPath.result.decidedByUnofficial', vars);
  }
  if (office.seats > 1) {
    return general.certified
      ? t('office:winPath.result.closestSeat', vars)
      : t('office:winPath.result.closestSeatUnofficial', vars);
  }
  return general.certified
    ? t('office:winPath.result.wonBy', vars)
    : t('office:winPath.result.wonByUnofficial', vars);
}

function resultSentences(
  part: WinResultPart,
  seats: Seats,
  t: TFunction,
  locale: string,
): string[] {
  switch (part.status) {
    case 'not_shown':
      return [];
    case 'not_known':
      return [t('office:winPath.notKnown.result')];
    case 'known':
      break;
  }
  const lines: string[] = [];
  const clause = resultClause(part, seats, t, locale);
  if (clause !== null) {
    lines.push(clause);
  }
  if (part.turnout !== null) {
    switch (part.turnout.baseKind) {
      case 'registered':
        lines.push(t('office:winPath.result.turnoutRegistered', { rate: part.turnout.rateBp }));
        break;
      case 'adults':
        lines.push(t('office:winPath.result.turnoutAdults', { rate: part.turnout.rateBp }));
        break;
    }
  }
  if (part.conflict) {
    lines.push(t('office:winPath.result.conflict'));
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// (b) Votes to win and Ease

function votesSentences(part: WinVotesPart, t: TFunction, locale: string): string[] {
  switch (part.status) {
    case 'not_shown':
      return [];
    case 'not_known':
      return [t('office:winPath.notKnown.votes')];
    case 'known':
      break;
  }
  const lines: string[] = [];
  if (part.votesToWin !== null) {
    const votes = formatNumber(part.votesToWin, locale);
    if (part.estimated === false) {
      lines.push(t('office:winPath.votes.results', { votes }));
    } else if (part.votesLow !== null && part.votesHigh !== null) {
      lines.push(
        t('office:winPath.votes.about', {
          votes,
          low: formatNumber(part.votesLow, locale),
          high: formatNumber(part.votesHigh, locale),
        }),
      );
    } else {
      lines.push(t('office:winPath.votes.aboutOnly', { votes }));
    }
  }
  if (part.ease !== null) {
    switch (part.easeConfidence) {
      case 'high':
        lines.push(t('office:winPath.votes.easeHigh', { ease: part.ease }));
        break;
      case 'medium':
        lines.push(t('office:winPath.votes.easeMedium', { ease: part.ease }));
        break;
      case 'low':
        lines.push(t('office:winPath.votes.easeLow', { ease: part.ease }));
        break;
      case null:
        break;
    }
  }
  if (part.decidedIn === 'primary') {
    lines.push(t('office:winPath.votes.primaryDecides'));
  }
  switch (part.openSeat) {
    case 'vacant':
      lines.push(t('office:winPath.votes.openVacant'));
      break;
    case 'term_limited':
      lines.push(t('office:winPath.votes.openTermLimited'));
      break;
    case 'not_running':
      lines.push(t('office:winPath.votes.openNotRunning'));
      break;
    case null:
      break;
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// (c) The holders' money

function positive(cents: number | null): cents is number {
  return cents !== null && cents > 0;
}

/** The committee entries other than party, which has its own sentence. */
function committeeEntries(kinds: WinMoneyKinds): WinMoneyKinds['committees'] {
  return kinds.committees.filter((entry) => entry.fecKind !== PARTY_KIND && entry.cents > 0);
}

function ownCents(kinds: WinMoneyKinds): number {
  return (kinds.candidateContributionsCents ?? 0) + (kinds.candidateLoansCents ?? 0);
}

/** The largest inside kind by its sum (outside spending is never a kind); ties go to the earlier kind. */
function largestInsideKind(kinds: WinMoneyKinds): InsideKind | null {
  const sums: [InsideKind, number][] = [
    ['small_donors', kinds.smallDonorsCents ?? 0],
    ['individuals', kinds.itemisedIndividualsCents ?? 0],
    ['committees', committeeEntries(kinds).reduce((sum, entry) => sum + entry.cents, 0)],
    ['party', kinds.partyCents ?? 0],
    ['own', ownCents(kinds)],
  ];
  let best: InsideKind | null = null;
  let bestCents = 0;
  for (const [kind, cents] of sums) {
    if (cents > bestCents) {
      best = kind;
      bestCents = cents;
    }
  }
  return best;
}

function raisedSentence(holder: WinMoneyHolder, t: TFunction, locale: string): string | null {
  const total = holder.kinds?.totalReceiptsCents ?? null;
  if (total === null) {
    return null;
  }
  return t('office:winPath.money.raised', {
    name: holder.name,
    amount: dollars(total, locale),
    cycle: cycleText(holder.cycle, t),
  });
}

function outsideSentence(
  channel: OutsideChannel,
  amount: string,
  name: string,
  t: TFunction,
): string {
  switch (channel) {
    case 'ie_support':
    case 'comm_cost_support':
      return t('office:winPath.money.outsideFor', { amount, name });
    case 'ie_oppose':
    case 'comm_cost_oppose':
      return t('office:winPath.money.outsideAgainst', { amount, name });
    case 'ec':
      return t('office:winPath.money.outsideNamed', { amount, name });
  }
}

function industriesSentence(
  industries: NonNullable<WinMoneyKinds['industries']>,
  names: ReadonlyMap<string, string>,
  t: TFunction,
): string | null {
  const items = industries.top.flatMap((item) => {
    const name = item.name ?? names.get(item.code);
    return name === undefined
      ? []
      : [t('office:winPath.money.industryItem', { name, share: item.shareBp })];
  });
  if (items.length === 0) {
    return null;
  }
  return t('office:winPath.money.industries', {
    list: joinList(items, t),
    classified: industries.classifiedShareBp,
  });
}

function holderSentences(
  holder: WinMoneyHolder,
  industryNames: ReadonlyMap<string, string>,
  t: TFunction,
  locale: string,
): string[] {
  const lines: string[] = [];
  const raised = raisedSentence(holder, t, locale);
  if (raised !== null) {
    lines.push(raised);
  }
  const kinds = holder.kinds;
  if (kinds !== null) {
    if (positive(kinds.smallDonorsCents)) {
      lines.push(
        t('office:winPath.money.smallDonors', { amount: dollars(kinds.smallDonorsCents, locale) }),
      );
    }
    if (positive(kinds.itemisedIndividualsCents)) {
      lines.push(
        t('office:winPath.money.individuals', {
          amount: dollars(kinds.itemisedIndividualsCents, locale),
        }),
      );
    }
    const committees = committeeEntries(kinds);
    if (committees.length > 0) {
      const cents = committees.reduce((sum, entry) => sum + entry.cents, 0);
      lines.push(
        t('office:winPath.money.committees', {
          amount: dollars(cents, locale),
          kinds: joinList(
            committees.map((entry) => committeeKindText(entry.fecKind, t)),
            t,
          ),
        }),
      );
    }
    if (positive(kinds.partyCents)) {
      lines.push(t('office:winPath.money.party', { amount: dollars(kinds.partyCents, locale) }));
    }
    const own = ownCents(kinds);
    if (own > 0) {
      const amount = dollars(own, locale);
      lines.push(
        positive(kinds.candidateLoansCents)
          ? t('office:winPath.money.own', {
              name: holder.name,
              amount,
              loans: dollars(kinds.candidateLoansCents, locale),
            })
          : t('office:winPath.money.ownNoLoans', { name: holder.name, amount }),
      );
    }
    for (const channel of OUTSIDE_ORDER) {
      for (const entry of kinds.outside) {
        if (entry.channel === channel && entry.cents > 0) {
          lines.push(outsideSentence(channel, dollars(entry.cents, locale), holder.name, t));
        }
      }
    }
  }
  if (holder.cashOnHandCents !== null && holder.cashAsOf !== null) {
    lines.push(
      t('office:winPath.money.cash', {
        name: holder.name,
        amount: dollars(holder.cashOnHandCents, locale),
        date: longDate(holder.cashAsOf, locale),
      }),
    );
  }
  if (kinds?.industries != null) {
    const industries = industriesSentence(kinds.industries, industryNames, t);
    if (industries !== null) {
      lines.push(industries);
    }
  }
  return lines;
}

function benchmarkSentence(benchmark: WinBenchmark, t: TFunction, locale: string): string {
  if (benchmark.medianReceiptsCents === null) {
    return t('office:winPath.money.benchmarkFew', { count: benchmark.sample });
  }
  return t('office:winPath.money.benchmark', {
    amount: dollars(benchmark.medianReceiptsCents, locale),
    count: benchmark.sample,
    cycles: joinList(
      benchmark.cycles.map((cycle) => cycleText(cycle, t)),
      t,
    ),
  });
}

function moneySentences(
  part: WinMoneyPart,
  industryNames: ReadonlyMap<string, string>,
  t: TFunction,
  locale: string,
): string[] {
  switch (part.status) {
    case 'not_shown':
      return [];
    case 'not_known':
      return [t('office:winPath.notKnown.money')];
    case 'known':
      break;
  }
  const lines = part.holders.flatMap((holder) => holderSentences(holder, industryNames, t, locale));
  if (part.benchmark !== null) {
    lines.push(benchmarkSentence(part.benchmark, t, locale));
    // An older answer says nothing of what the winners spent.
    const spent = sentOrNull(part.benchmark.medianSpentCents);
    const count = sentOrNull(part.benchmark.spentSample);
    if (spent !== null && count !== null) {
      lines.push(
        t('office:winPath.money.benchmarkSpent', { amount: dollars(spent, locale), count }),
      );
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// (d) The record on the viewer's issues

function listedSentence(name: string, topic: WinRecordTopic, t: TFunction): string {
  return t('office:winPath.record.listed', {
    count: topic.listedCount,
    name,
    topic: topic.topicName,
  });
}

/** A latest row: a recorded option reads as a vote; an executive or local row with no option as sponsored. */
function rowSentence(row: RecordRow, t: TFunction, locale: string): string | null {
  const vars = { identifier: row.identifier, title: row.title, date: longDate(row.date, locale) };
  switch (row.kind) {
    case 'sponsored':
      return t('office:winPath.record.sponsored', vars);
    case 'vote':
      return row.option === null
        ? null
        : t('office:winPath.record.vote', { ...vars, option: optionText(row.option, t) });
    case 'executive':
    case 'local_vote':
      return row.option === null
        ? t('office:winPath.record.sponsored', vars)
        : t('office:winPath.record.vote', { ...vars, option: optionText(row.option, t) });
  }
}

function recordSentences(part: WinRecordPart, t: TFunction, locale: string): string[] {
  switch (part.status) {
    case 'not_shown':
      return [];
    case 'not_known':
      return [t('office:winPath.notKnown.record')];
    case 'known':
      break;
  }
  const lines: string[] = [];
  for (const topic of part.topics) {
    if (part.name !== null) {
      lines.push(listedSentence(part.name, topic, t));
    }
    for (const row of topic.latest) {
      const sentence = rowSentence(row, t, locale);
      if (sentence !== null) {
        lines.push(sentence);
      }
    }
    if (topic.ownWords !== null) {
      // The quote is data: rendered verbatim inside the catalog's quotation marks.
      lines.push(
        t('office:winPath.record.ownWords', {
          quote: topic.ownWords.quote,
          source: topic.ownWords.sourceDomain,
          date: longDate(topic.ownWords.pageDate, locale),
        }),
      );
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// (e) Getting on the ballot, running and supporting

function deadlineSentence(part: WinBallotPart, t: TFunction, locale: string): string | null {
  if (part.deadline === null) {
    return null;
  }
  const date = longDate(part.deadline.date, locale);
  if (part.deadline.time === null) {
    return t('office:winPath.ballot.deadline', { date });
  }
  return t('office:winPath.ballot.deadlineTime', {
    time: formatLocalTime(part.deadline.time, part.deadline.timezone, t),
    date,
  });
}

function supportSentence(candidate: WinBallotPart['support'][number], t: TFunction): string | null {
  const links: string[] = [];
  if (candidate.campaignUrl !== null) {
    links.push(t('office:winPath.ballot.linkCampaign'));
  }
  if (candidate.donateUrl !== null) {
    links.push(t('office:winPath.ballot.linkDonate'));
  }
  if (candidate.volunteerUrl !== null) {
    links.push(t('office:winPath.ballot.linkVolunteer'));
  }
  if (links.length === 0) {
    return null;
  }
  return t('office:winPath.ballot.support', { name: candidate.name, links: joinList(links, t) });
}

function ballotSentences(part: WinBallotPart, t: TFunction, locale: string): string[] {
  switch (part.status) {
    case 'not_shown':
      return [];
    case 'not_known':
      return [t('office:winPath.notKnown.ballot')];
    case 'known':
      break;
  }
  const lines: string[] = [];
  const deadline = deadlineSentence(part, t, locale);
  if (deadline !== null) {
    lines.push(deadline);
  }
  if (part.feeCents !== null) {
    // A fee is shown exactly, cents included.
    lines.push(
      part.feeCents === 0
        ? t('office:winPath.ballot.feeNone')
        : t('office:winPath.ballot.fee', { amount: formatMoney(part.feeCents, locale) }),
    );
  }
  if (part.signatures !== null) {
    lines.push(t('office:winPath.ballot.signatures', { count: part.signatures }));
  }
  if (part.conflict) {
    lines.push(t('office:winPath.ballot.conflict'));
  }
  if (part.runPlanHref !== null) {
    lines.push(t('office:winPath.ballot.runPlan'));
  }
  for (const obligation of part.obligations) {
    // The obligation's name is the report's own name, data.
    lines.push(
      obligation.dueOn === null
        ? t('office:winPath.ballot.obligationNoDate', { obligation: obligation.kind })
        : t('office:winPath.ballot.obligation', {
            obligation: obligation.kind,
            date: longDate(obligation.dueOn, locale),
          }),
    );
  }
  for (const candidate of part.support) {
    const sentence = supportSentence(candidate, t);
    if (sentence !== null) {
      lines.push(sentence);
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------------------------
// The headline (L-win-path)

function headlineMoney(part: WinMoneyPart, t: TFunction, locale: string): string | null {
  const holder = part.holders[0];
  if (part.status !== 'known' || holder === undefined || holder.kinds === null) {
    return null;
  }
  const total = holder.kinds.totalReceiptsCents;
  if (total === null) {
    return null;
  }
  const largest = largestInsideKind(holder.kinds);
  if (largest === null) {
    return raisedSentence(holder, t, locale);
  }
  const vars = {
    name: holder.name,
    amount: dollars(total, locale),
    cycle: cycleText(holder.cycle, t),
    kind: kindText(largest, t),
  };
  const median = part.benchmark?.medianReceiptsCents ?? null;
  return median === null
    ? t('office:winPath.headline.raised', vars)
    : t('office:winPath.headline.raisedOfUsual', { ...vars, median: dollars(median, locale) });
}

function headlineRecord(part: WinRecordPart, t: TFunction): string | null {
  const topic = part.topics[0];
  if (part.status !== 'known' || topic === undefined || part.name === null) {
    return null;
  }
  const row = topic.latest[0];
  const vars = {
    count: topic.listedCount,
    topic: topic.topicName,
    name: part.name,
  };
  if (row === undefined) {
    return listedSentence(part.name, topic, t);
  }
  if (row.option !== null && row.kind !== 'sponsored') {
    return t('office:winPath.headline.record', {
      ...vars,
      option: optionText(row.option, t),
      identifier: row.identifier,
    });
  }
  if (row.kind === 'vote') {
    return listedSentence(part.name, topic, t);
  }
  return t('office:winPath.headline.recordSponsored', { ...vars, identifier: row.identifier });
}

function headlineSentences(path: WinPath, seats: Seats, t: TFunction, locale: string): string[] {
  const lines: string[] = [];
  if (path.result.status === 'known') {
    const clause = resultClause(path.result, seats, t, locale);
    if (clause !== null) {
      lines.push(clause);
    }
  }
  const money = headlineMoney(path.money, t, locale);
  if (money !== null) {
    lines.push(money);
  }
  const record = headlineRecord(path.record, t);
  if (record !== null) {
    lines.push(record);
  }
  if (path.ballot.status === 'known') {
    const deadline = deadlineSentence(path.ballot, t, locale);
    if (deadline !== null) {
      lines.push(deadline);
    }
  }
  return lines;
}

/**
 * The office page's "What it takes to win" block (L-win-path): up to four sentences a part, and
 * the headline joining the last result, the first holder's money, the record on the viewer's first
 * issue and the filing deadline. `industryNames` maps a donor category code to its name; an
 * industry with no name given is left out.
 */
export function winPathSentences(
  path: WinPath,
  office: Seats & { title: string },
  t: TFunction,
  locale: string,
  industryNames: ReadonlyMap<string, string> = new Map(),
): WinPathText {
  return {
    headline: headlineSentences(path, office, t, locale),
    result: resultSentences(path.result, office, t, locale),
    votes: votesSentences(path.votes, t, locale),
    money: moneySentences(path.money, industryNames, t, locale),
    record: recordSentences(path.record, t, locale),
    ballot: ballotSentences(path.ballot, t, locale),
  };
}

// ---------------------------------------------------------------------------------------------
// The card line

function lineResult(result: NonNullable<OfficeWinLine['result']>, t: TFunction): string {
  switch (result.kind) {
    case 'unopposed':
      // An answer from before the verdict was sent bears nothing out.
      return sentOrNull(result.nobodyElseRan) === true
        ? t('office:winPath.line.unopposed', { year: result.year })
        : t('office:winPath.line.noneListed', { year: result.year });
    case 'margin':
      return result.seats === null
        ? t('office:winPath.line.decidedBy', { count: result.marginVotes, year: result.year })
        : t('office:winPath.line.wonBy', { count: result.marginVotes, year: result.year });
    case 'retained':
      return t('office:winPath.line.retained', {
        points: pointsBp(result.yesPoints),
        year: result.year,
      });
    case 'not_retained':
      return t('office:winPath.line.notRetained', { year: result.year });
    case 'retention':
      return t('office:winPath.line.retentionShare', {
        points: pointsBp(result.yesPoints),
        year: result.year,
      });
  }
}

function lineRecord(record: NonNullable<OfficeWinLine['record']>, t: TFunction): string {
  const latest = record.latest;
  if (latest !== null && latest.kind === 'sponsored') {
    return t('office:winPath.line.recordSponsored', {
      identifier: latest.identifier,
      topic: record.topicName,
    });
  }
  if (latest !== null && latest.option !== null) {
    return t('office:winPath.line.recordVote', {
      option: optionText(latest.option, t),
      identifier: latest.identifier,
      topic: record.topicName,
    });
  }
  return t('office:winPath.line.recordCount', {
    count: record.listedCount,
    topic: record.topicName,
  });
}

/**
 * The one line of a card or row (L-win-path): result, turnout, votes, money, record and the
 * ballot's deadline, fee and signatures, joined by the separator; null when every part is null.
 */
export function winLineText(
  line: OfficeWinLine,
  seats: number,
  t: TFunction,
  locale: string,
): string | null {
  const items: string[] = [];
  if (line.result !== null) {
    items.push(lineResult(line.result, t));
  }
  if (line.turnout !== null) {
    items.push(t('office:winPath.line.turnout', { rate: line.turnout.rateBp }));
  }
  if (line.votes !== null) {
    const votes = formatNumber(line.votes.votesToWin, locale);
    items.push(
      line.votes.estimated
        ? t('office:winPath.line.votesAbout', { votes })
        : t('office:winPath.line.votes', { votes }),
    );
  }
  if (line.money !== null) {
    const vars = { name: line.money.name, amount: dollars(line.money.totalReceiptsCents, locale) };
    items.push(
      line.money.benchmarkCents === null
        ? t('office:winPath.line.raised', vars)
        : t('office:winPath.line.raisedOfUsual', {
            ...vars,
            median: dollars(line.money.benchmarkCents, locale),
          }),
    );
  }
  if (line.record !== null) {
    items.push(lineRecord(line.record, t));
  }
  if (line.ballot !== null) {
    if (line.ballot.deadline !== null) {
      items.push(
        t('office:winPath.line.fileBy', { date: longDate(line.ballot.deadline.date, locale) }),
      );
    }
    if (line.ballot.feeCents !== null) {
      items.push(
        line.ballot.feeCents === 0
          ? t('office:winPath.line.feeNone')
          : t('office:winPath.line.fee', { amount: formatMoney(line.ballot.feeCents, locale) }),
      );
    }
    if (line.ballot.signatures !== null) {
      items.push(t('office:winPath.line.signatures', { count: line.ballot.signatures }));
    }
  }
  // The margin item carries its own seats, so `seats` picks no form here.
  if (items.length === 0) {
    return null;
  }
  return items.join(t('office:winPath.line.separator'));
}
