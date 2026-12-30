// The pieces of the public pages' visible hero (03e section 10.3): pure functions that return
// escaped HTML fragments, or plain text the caller escapes.
import {
  assertNever,
  candidatesExpected,
  closingDayNotKnown,
  comingVoteLine,
  comingVotesOf,
  contactLinkLabel,
  dealLine,
  electionWindow,
  filledAt,
  formatDate,
  formatLocalTime,
  formatNumber,
  incomingDayText,
  isAbout,
  localDateTimeIn,
  noDateText,
  officeFilingStanding,
  officePlace,
  partyLabel,
  payMinimum,
  payMinimumSentence,
  holdersNotKnownText,
  unnamedSeatLines,
  termRunOut,
  outcomeOnFile,
  voteKindText,
  wereOnBallot,
  whereToVoteUrl,
  whatComesNext,
} from '@citizenrun/shared';
import { winPathSentences } from '@citizenrun/shared/win-path';
import type {
  CandidacyStatus,
  CandidacyView,
  FieldMeta,
  OfficeDetail,
  OfficeRef,
  OfficeSummary,
  PersonDetail,
  TFunction,
} from '@citizenrun/shared';
import { escapeHtml, isSafeHref } from '../escape.ts';

/** One row of the office facts: the label's text and the value as escaped HTML. */
export type OfficeFact = { term: string; definition: string };

const LOCALE = 'en';
const LEADING_WWW = /^www\./;

/** The lower-case host of a safe absolute link, without a leading `www.`; null otherwise. */
export function sourceDomain(url: string): string | null {
  if (url.startsWith('/') || !isSafeHref(url)) {
    return null;
  }
  try {
    const host = new URL(url).hostname.toLowerCase().replace(LEADING_WWW, '');
    return host === '' ? null : host;
  } catch {
    return null;
  }
}

/** A link written into a hero, every value escaped; `rel` keeps a sourced page from our ranking. */
export function heroLink(href: string, text: string, className: string | null): string {
  const classAttribute = className === null ? '' : ` class="${escapeHtml(className)}"`;
  return `<a${classAttribute} href="${escapeHtml(href)}" rel="nofollow noopener noreferrer">${escapeHtml(text)}</a>`;
}

/**
 * The hero's largest image: fixed sizes, high priority, every value escaped. Null when `src` is
 * not a safe link.
 */
export function heroImg(
  src: string,
  width: number,
  height: number,
  alt: string,
  className: string | null = null,
): string | null {
  if (!isSafeHref(src)) {
    return null;
  }
  const classAttribute = className === null ? '' : ` class="${escapeHtml(className)}"`;
  return (
    `<img${classAttribute} src="${escapeHtml(src)}" width="${String(width)}" height="${String(height)}"` +
    ` alt="${escapeHtml(alt)}" fetchpriority="high" decoding="async">`
  );
}

/** Whether the page may state a value: its sources agree on it. Where they do not, it says nothing. */
function agreed(proof: FieldMeta | undefined): boolean {
  return (proof?.conflict?.length ?? 0) === 0;
}

/**
 * The pay sentence, "up to" where only the law's maximum is known. Where only its minimum is, that
 * is said as the law's and never as the pay (D-1111). No row where neither is known.
 */
function payFact(detail: OfficeDetail, t: TFunction): OfficeFact[] {
  const { payMaxCents, payMaxPeriod, fieldMeta } = detail;
  const term = t('office:publicPage.factPay');
  const minimum = payMinimum(detail);
  if (minimum !== null) {
    return agreed(fieldMeta.payMinCents)
      ? [{ term, definition: escapeHtml(payMinimumSentence(minimum, t, LOCALE)) }]
      : [];
  }
  const payMax =
    detail.payAnnualCents !== null || payMaxCents === null || payMaxPeriod === null
      ? null
      : { cents: payMaxCents, period: payMaxPeriod };
  const known = detail.payKind === 'none' || detail.payAmountCents !== null;
  const proof = known
    ? detail.payKind === 'none'
      ? fieldMeta.payKind
      : fieldMeta.payAmountCents
    : fieldMeta.payMaxCents;
  if ((!known && payMax === null) || !agreed(proof)) {
    return [];
  }
  const [pay = ''] = dealLine(
    {
      pay: {
        amountCents: detail.payAmountCents,
        period: detail.payPeriod,
        kind: detail.payKind,
        benefits: detail.benefits,
        about: isAbout(detail.payAmountCents, fieldMeta.payAmountCents ?? null, null),
      },
      // Only the pay sentence is used.
      hours: { perWeek: null, fullTime: null, about: false },
      impact: null,
      votes: { value: null, about: false },
      payMax,
    },
    t,
    LOCALE,
  );
  return [{ term, definition: escapeHtml(pay) }];
}

/**
 * The votes to come, the next one first, each by its kind and day by the rule and in the words of the
 * app's page, and where to vote once it is near.
 */
function nextVoteFacts(detail: OfficeDetail, t: TFunction, now: Date): OfficeFact[] {
  const term = t('office:publicPage.factNextVote');
  const today = localDateTimeIn(detail.jurisdiction.timezone, now).date;
  const votes = comingVotesOf(detail.upcomingElections, today, detail.endedOn);
  const [vote] = votes;
  if (vote === undefined) {
    // No day is looked for where none is to come: the deadline's fact says why.
    const why = noDeadlineText(detail, t) === null ? noDateText(detail, t, LOCALE) : null;
    return why === null ? [] : [{ term, definition: escapeHtml(why) }];
  }
  // Every vote to come: with a primary next, the general election too.
  const lines = votes.map((each) => escapeHtml(comingVoteLine(each, t, LOCALE, 'long')));
  const parts = [lines.join(' · ')];
  const where = whereToVoteUrl(detail.voterInfoUrl, votes, detail.jurisdiction.timezone, now);
  if (where !== null) {
    parts.push(heroLink(where, t('office:vote.where'), 'os-hero__out'));
  }
  return [{ term, definition: parts.join(' ') }];
}

/**
 * Why no deadline is looked for: the office is no longer listed, or a party seat is filled at a caucus
 * or a meeting. Null for an office whose deadline is only not known.
 */
function noDeadlineText(detail: OfficeDetail, t: TFunction): string | null {
  if (detail.filingStatus === 'no_election' && detail.retiredAt !== null) {
    return t('office:notice.retired');
  }
  switch (filledAt(detail)) {
    case 'caucus':
      return t('office:partySelection.caucus');
    case 'party_meeting':
      return t('office:partySelection.partyMeeting');
    case null:
      return null;
  }
}

/**
 * The day filing closes, by the decision every row and card of the app takes: before filing opens also
 * the day it does, and once it has closed that it has, or why no one files. Where people file and the
 * day is not on file, or its sources differ on it until the last of their days has passed, that the
 * date is unavailable; an hour or an opening they differ on is left out. No day is counted.
 */
function deadlineFact(detail: OfficeDetail, t: TFunction, now: Date): OfficeFact[] {
  const term = t('office:publicPage.factDeadline');
  const election = detail.nextElectionDetail;
  const disputed = election === null ? null : electionWindow(election).dispute;
  const daysDiffer = (disputed?.closes ?? null) !== null;
  if ((daysDiffer && detail.filingStatus !== 'closed') || closingDayNotKnown(detail, now)) {
    return [{ term, definition: escapeHtml(t('common:dateUnavailable')) }];
  }
  const deadline = daysDiffer ? null : detail.filingDeadline;
  if (deadline === null) {
    const why =
      noDeadlineText(detail, t) ??
      (detail.filingStatus === 'closed' ? t('cards:deadline.closed') : null);
    return why === null ? [] : [{ term, definition: escapeHtml(why) }];
  }
  const date = formatDate(deadline.date, LOCALE, 'weekday');
  const when =
    deadline.time === null || disputed?.hour === true
      ? date
      : t('office:publicPage.deadlineAt', {
          date,
          time: formatLocalTime(deadline.time, deadline.timezone, t),
        });
  const standing = officeFilingStanding(detail, now);
  const opens = disputed?.opens === true ? null : detail.filingOpens;
  const said =
    standing.state === 'closed'
      ? t('common:ui.closing.closed', { date })
      : standing.state === 'opens' && opens !== null
        ? t('office:publicPage.deadlineNotOpen', {
            when,
            opens: formatDate(opens, LOCALE, 'weekday'),
          })
        : when;
  // Where another race is voted on first, the vote that the days are for stands before them.
  const today = localDateTimeIn(detail.jurisdiction.timezone, now).date;
  const votes = comingVotesOf(detail.upcomingElections, today, detail.endedOn);
  const comes = whatComesNext({
    votes,
    filed: election,
    filingDay: standing.state === 'closed' ? null : (opens ?? deadline.date),
  });
  const own =
    election === null || votes[0] === undefined
      ? null
      : comes.next === 'filing'
        ? comes.vote === votes[0]
          ? null
          : comes.vote
        : comes.next === 'vote' && !comes.isFiled
          ? (votes.find((vote) => vote.election.id === election.id) ?? null)
          : null;
  const parts = own === null ? [said] : [comingVoteLine(own, t, LOCALE, 'long'), said];
  return [{ term, definition: escapeHtml(parts.join(' · ')) }];
}

function candidateLine(name: string, status: CandidacyStatus, t: TFunction): string {
  switch (status) {
    case 'committee_registered':
      return t('office:publicPage.candidateCommitteeRegistered', { name });
    case 'filed':
      return t('office:publicPage.candidateFiled', { name });
    case 'qualified':
      return t('office:publicPage.candidateQualified', { name });
    case 'on_ballot':
      return t('office:publicPage.candidateOnBallot', { name });
    case 'advanced':
      return t('office:publicPage.candidateAdvanced', { name });
    case 'withdrawn':
      return t('office:publicPage.candidateWithdrawn', { name });
    case 'disqualified':
      return t('office:publicPage.candidateDisqualified', { name });
    case 'won':
      return t('office:publicPage.candidateWon', { name });
    case 'lost':
      return t('office:publicPage.candidateLost', { name });
    default:
      return assertNever(status);
  }
}

/**
 * The official pages of the office's governing body as one line of links, written as every source
 * link of a hero is; '' where the office has neither (D-1110).
 */
export function officialLinks(detail: OfficeDetail, t: TFunction): string {
  const links: string[] = [];
  if (detail.bodyPageUrl !== null) {
    links.push(heroLink(detail.bodyPageUrl, t('office:links.bodyPage'), 'os-hero__out'));
  }
  if (detail.contactUrl !== null) {
    links.push(
      heroLink(detail.contactUrl, contactLinkLabel(detail.jurisdiction, t), 'os-hero__out'),
    );
  }
  return links.length === 0 ? '' : `<p class="os-hero__note">${links.join(' · ')}</p>`;
}

/**
 * What the page of an office says first once its government has ended (D-1111): the last day, the
 * successor where a source gives one, linked to the same office there.
 * '' for every other office.
 */
export function endedNotice(detail: OfficeDetail, t: TFunction): string {
  const { ended } = detail;
  if (ended === null) {
    return '';
  }
  const { successor } = ended;
  const parts = [
    escapeHtml(t('office:notice.ended', { date: formatDate(ended.on, LOCALE, 'long') })),
  ];
  if (successor !== null) {
    const place = officePlace(successor.name, successor.state);
    parts.push(escapeHtml(t('office:notice.successor', { place })));
    if (successor.office !== null) {
      const words = t('office:notice.successorOffice', { office: successor.office.title });
      parts.push(`<a href="/office/${escapeHtml(successor.office.slug)}">${escapeHtml(words)}</a>`);
    }
  }
  return `<p class="os-hero__note os-hero__link">${parts.join(' ')}</p>`;
}

/**
 * The holders as one line: the names, why seats have no name, then how many more are not listed.
 * Where nobody is on file and no reason either, that no holder is listed. Of an office whose
 * government has ended only its last holders are said (D-1111).
 */
function holdersFact(
  term: string,
  names: readonly string[],
  detail: OfficeDetail,
  t: TFunction,
): OfficeFact[] {
  const ended = detail.ended !== null;
  const parts = [...names];
  if (!ended) {
    parts.push(...unnamedSeatLines(detail, t, LOCALE).map(({ text }) => text));
    const more = names.length === 0 ? null : holdersNotKnownText(detail.holdersNotKnown, t);
    if (more !== null) {
      parts.push(more);
    }
    if (parts.length === 0 && detail.openSeat === 'vacant') {
      parts.push(t('office:unnamed.vacant'));
    }
    if (parts.length === 0 && detail.retiredAt === null && detail.featuredOfficeholder === null) {
      parts.push(t('office:unnamed.notListed'));
    }
  }
  return parts.length === 0 ? [] : [{ term, definition: escapeHtml(parts.join(', ')) }];
}

/**
 * A holder's name, with what is known of a term that is over: its mark, or the day it ran to. Where
 * another source names somebody else, nobody is said to hold the office for certain.
 */
function holderText(
  holder: OfficeDetail['officeholders'][number],
  detail: OfficeDetail,
  t: TFunction,
  now: Date,
): string {
  const { name } = holder.person;
  if (holder.termEndedOn !== null) {
    return t('office:publicPage.holderTermEnded', { name });
  }
  if (holder.nameProof?.disputed === true) {
    return t('office:publicPage.holderLastKnown', { name });
  }
  const ran = termRunOut(holder, detail.jurisdiction.timezone, now);
  if (ran === null) {
    return name;
  }
  return ran.on === null
    ? t('office:publicPage.holderLastKnown', { name })
    : t('office:publicPage.holderTermRan', { name, date: formatDate(ran.on, LOCALE, 'medium') });
}

/** After the holders, whoever was elected and does not hold the office yet, in the app's words. */
function incomingFact(detail: OfficeDetail, t: TFunction, now: Date): OfficeFact[] {
  const { incomingWinners } = detail;
  if (incomingWinners === null) {
    return [];
  }
  const zone = detail.jurisdiction.timezone;
  const days = [incomingWinners, ...incomingWinners.earlier].map((day) =>
    escapeHtml(`${day.names.join(', ')}: ${incomingDayText(day, zone, now, t, LOCALE)}`),
  );
  return [{ term: t('office:incoming.result'), definition: days.join(' ') }];
}

/** The election a candidate stands in: its kind and, where a source states it, its day. */
function candidacyVote(candidacy: CandidacyView, detail: OfficeDetail, t: TFunction): string {
  const election = detail.upcomingElections.find(({ id }) => id === candidacy.electionId);
  const meta = election?.electionDateMeta ?? null;
  const vote =
    election === undefined || meta === null
      ? voteKindText(candidacy.electionKind, t)
      : comingVoteLine(
          { election, expected: meta.derived !== undefined, ifNeeded: false },
          t,
          LOCALE,
          'long',
        );
  return candidacy.electionParty === null
    ? vote
    : t('office:publicPage.candidatesOfParty', {
        vote,
        party: partyLabel(candidacy.electionParty, t),
      });
}

/** Each election in the order of the list, then its candidates by name and status. */
function candidateGroups(
  candidates: readonly CandidacyView[],
  detail: OfficeDetail,
  t: TFunction,
): string {
  const elections = new Map<string, CandidacyView[]>();
  for (const candidacy of candidates) {
    const known = elections.get(candidacy.electionId);
    if (known === undefined) {
      elections.set(candidacy.electionId, [candidacy]);
    } else {
      known.push(candidacy);
    }
  }
  return [...elections.values()]
    .flatMap((group) => {
      const [first] = group;
      return first === undefined
        ? []
        : [
            `<span class="os-hero__group">${escapeHtml(candidacyVote(first, detail, t))}</span>` +
              `<ul class="os-hero__names">${group
                .map(({ person, status }) => {
                  const line = candidateLine(person.name, status, t);
                  return `<li>${escapeHtml(line)}</li>`;
                })
                .join('')}</ul>`,
          ];
    })
    .join('');
}

/** The candidates the page names before the rest, which open without a script. */
const FIRST_CANDIDATES = 20;

/**
 * Everyone on file for the coming elections, each with their status under the election they stand in.
 * An empty list proves nothing: while people can be expected on it, it says that none is listed yet,
 * and nobody is said to have not filed.
 */
function candidatesFact(
  detail: OfficeDetail,
  candidates: readonly CandidacyView[],
  t: TFunction,
  now: Date,
): OfficeFact[] {
  const term = t('office:publicPage.factCandidates');
  const total = Math.max(detail.candidatesCount, candidates.length);
  if (candidates.length === 0) {
    return total === 0 && candidatesExpected(detail, now)
      ? [{ term, definition: escapeHtml(t('office:running.notListed')) }]
      : [];
  }
  const rest = candidates.slice(FIRST_CANDIDATES);
  const parts = [candidateGroups(candidates.slice(0, FIRST_CANDIDATES), detail, t)];
  if (rest.length > 0) {
    // The number of the names below it: they are the others only where the page read everyone.
    const count = { rest: formatNumber(rest.length, LOCALE), total: formatNumber(total, LOCALE) };
    const summary =
      total > candidates.length
        ? t('office:publicPage.candidatesNext', count)
        : t('office:publicPage.candidatesRest', count);
    parts.push(
      `<details class="os-hero__more"><summary>${escapeHtml(summary)}</summary>${candidateGroups(rest, detail, t)}</details>`,
    );
  }
  if (total > candidates.length) {
    const more = formatNumber(total - candidates.length, LOCALE);
    parts.push(
      `<span class="os-hero__group">${escapeHtml(t('office:publicPage.candidatesMore', { more }))}</span>`,
    );
  }
  return [{ term, definition: parts.join('') }];
}

/** The people of the last ballot while its result is not known, by name; no row for none. */
function lastBallotFact(detail: OfficeDetail, t: TFunction): OfficeFact[] {
  const { lastBallot } = detail;
  if (lastBallot === null) {
    return [];
  }
  const names = lastBallot.people.map(({ person }) => person.name).join(', ');
  const more = lastBallot.peopleCount - lastBallot.people.length;
  const said = {
    date: formatDate(lastBallot.electionDate, LOCALE, 'long'),
    names:
      more > 0
        ? t('office:publicPage.lastBallotMore', { names, more: formatNumber(more, LOCALE) })
        : names,
  };
  return [
    {
      term: wereOnBallot(lastBallot)
        ? t('office:lastBallot.onBallot')
        : t('office:lastBallot.filed'),
      definition: escapeHtml(
        outcomeOnFile(lastBallot)
          ? t('office:publicPage.lastBallotNoCount', said)
          : t('office:publicPage.lastBallot', said),
      ),
    },
  ];
}

/** What it takes to win: the last result with its turnout, then the votes that should win it next. */
function winFact(detail: OfficeDetail, t: TFunction): OfficeFact[] {
  const { result, votes } = winPathSentences(detail.winPath, detail, t, LOCALE);
  const said = [...result, ...votes];
  return said.length === 0
    ? []
    : [{ term: t('office:section.win'), definition: escapeHtml(said.join(' ')) }];
}

/**
 * The facts of the office hero, in the order of the app's page: who holds it, the coming dates, the
 * pay, who runs, and how it is won. A fact nobody knows has no row, but for who holds it and who
 * runs, where silence would mislead; none says where it was read
 * (D-1175); what a filing asks stands in the run plan, and a person's money and record on that
 * person's page (D-1179). Officeholders and filed candidates are people from public records; no user
 * is ever named here (INV-56). An office whose government has ended has one: who held it last
 * (D-1111).
 */
export function officeFacts(
  detail: OfficeDetail,
  t: TFunction,
  now: Date,
  /** Every candidate the page read, where the office has more than `detail` sends. */
  candidates: readonly CandidacyView[] = detail.candidates,
): OfficeFact[] {
  if (detail.ended !== null) {
    // Nothing of a run is offered for a government that has ended: who held the office is what stays.
    return holdersFact(
      t('office:publicPage.factHoldersLast'),
      detail.officeholders.map(({ person }) => person.name),
      detail,
      t,
    );
  }
  return [
    ...holdersFact(
      t('office:publicPage.factHolders'),
      detail.officeholders.map((holder) => holderText(holder, detail, t, now)),
      detail,
      t,
    ),
    ...incomingFact(detail, t, now),
    ...nextVoteFacts(detail, t, now),
    ...deadlineFact(detail, t, now),
    ...payFact(detail, t),
    ...candidatesFact(detail, candidates, t, now),
    ...lastBallotFact(detail, t),
    ...winFact(detail, t),
  ];
}

/** A candidacy status's words alone, for one no source gives a day. */
function statusWords(status: CandidacyStatus, t: TFunction): string {
  switch (status) {
    case 'committee_registered':
      return t('profile:timeline.status.committeeRegistered');
    case 'filed':
      return t('profile:timeline.status.filed');
    case 'qualified':
      return t('profile:timeline.status.qualified');
    case 'on_ballot':
      return t('profile:timeline.status.onBallot');
    case 'advanced':
      return t('profile:timeline.status.advanced');
    case 'withdrawn':
      return t('profile:timeline.status.withdrawn');
    case 'disqualified':
      return t('profile:timeline.status.disqualified');
    case 'won':
      return t('profile:timeline.status.won');
    case 'lost':
      return t('profile:timeline.status.lost');
    default:
      return assertNever(status);
  }
}

/** A candidacy status's timeline line, with its medium date where its day is known (03e section 10.3). */
export function timelineLine(status: CandidacyStatus, on: string | null, t: TFunction): string {
  if (on === null) {
    return statusWords(status, t);
  }
  const date = formatDate(on, LOCALE, 'medium');
  switch (status) {
    case 'committee_registered':
      return t('profile:publicPage.timelineCommitteeRegistered', { date });
    case 'filed':
      return t('profile:publicPage.timelineFiled', { date });
    case 'qualified':
      return t('profile:publicPage.timelineQualified', { date });
    case 'on_ballot':
      return t('profile:publicPage.timelineOnBallot', { date });
    case 'advanced':
      return t('profile:publicPage.timelineAdvanced', { date });
    case 'withdrawn':
      return t('profile:publicPage.timelineWithdrawn', { date });
    case 'disqualified':
      return t('profile:publicPage.timelineDisqualified', { date });
    case 'won':
      return t('profile:publicPage.timelineWon', { date });
    case 'lost':
      return t('profile:publicPage.timelineLost', { date });
    default:
      return assertNever(status);
  }
}

/**
 * The candidate hero's subtitle, plain text: the office and its place, then the party word only
 * when the person's party is known and that office is partisan. The word is L-party-label's.
 */
export function personSubtitle(
  office: OfficeRef,
  party: string | null,
  partisan: OfficeSummary['partisan'],
  t: TFunction,
): string {
  const base = `${office.title}, ${officePlace(office.jurisdictionName, office.state)}`;
  return party !== null && partisan === true ? `${base}, ${partyLabel(party, t)}` : base;
}

/** The seat that closed with its government, for a person who holds none now, or '' (D-1111). */
export function closedSeatLine(seats: PersonDetail['seats'], t: TFunction): string {
  const closed = seats.find((seat) => seat.governmentEndedOn !== null);
  return closed === undefined || closed.governmentEndedOn === null
    ? ''
    : t('profile:publicPage.subtitleGovernmentEnded', {
        office: personSubtitle(closed.office, null, null, t),
        date: formatDate(closed.governmentEndedOn, LOCALE, 'long'),
      });
}
