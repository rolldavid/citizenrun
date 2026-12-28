// The pieces of the public pages' visible hero (03e section 10.3): pure functions that return
// escaped HTML fragments, or plain text the caller escapes.
import {
  assertNever,
  capitalized,
  comingVoteLine,
  comingVotesOf,
  contactLinkLabel,
  dealLine,
  filledAt,
  formatDate,
  formatLocalTime,
  formatMoney,
  formatNumber,
  isAbout,
  localDateTimeIn,
  officeFilingStanding,
  officePlace,
  partyLabel,
  payMinimum,
  payMinimumSentence,
  holdersNotKnownText,
  saysSeatsNotKnown,
  unnamedSeatLines,
  termRunOut,
  outcomeOnFile,
  wereOnBallot,
  whereToVoteUrl,
} from '@citizenrun/shared';
import type {
  CandidacyStatus,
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

/**
 * The pay sentence, "up to" where only the law's maximum is known. Where only its minimum is, the pay
 * is not known, and the minimum follows as the law's, with its words and their source (D-1111).
 */
function payFact(detail: OfficeDetail, t: TFunction): string {
  const { payMaxCents, payMaxPeriod } = detail;
  const [pay = ''] = dealLine(
    {
      pay: {
        amountCents: detail.payAmountCents,
        period: detail.payPeriod,
        kind: detail.payKind,
        benefits: detail.benefits,
        about: isAbout(detail.payAmountCents, detail.fieldMeta.payAmountCents ?? null, null),
      },
      // Only the pay sentence is used.
      hours: { perWeek: null, fullTime: null, about: false },
      impact: null,
      votes: { value: null, about: false },
      payMax:
        detail.payAnnualCents !== null || payMaxCents === null || payMaxPeriod === null
          ? null
          : { cents: payMaxCents, period: payMaxPeriod },
    },
    t,
    LOCALE,
  );
  const minimum = payMinimum(detail);
  if (minimum === null) {
    return escapeHtml(pay);
  }
  const parts = [escapeHtml(pay), escapeHtml(payMinimumSentence(minimum, t, LOCALE))];
  const proof = detail.fieldMeta.payMinCents;
  if (proof !== undefined) {
    if (proof.quote !== null) {
      parts.push(escapeHtml(t('common:ui.sources.quote', { quote: proof.quote })));
    }
    const domain = proof.sourceUrl === null ? null : sourceDomain(proof.sourceUrl);
    if (proof.sourceUrl !== null && domain !== null) {
      parts.push(heroLink(proof.sourceUrl, domain, 'os-hero__source'));
    }
  }
  return parts.join(' ');
}

/** The next vote, where one is looked for: its kind and day, the same rule and words as the app's page, with its source. */
function nextVoteFacts(detail: OfficeDetail, t: TFunction, now: Date): OfficeFact[] {
  const term = t('office:publicPage.factNextVote');
  const today = localDateTimeIn(detail.jurisdiction.timezone, now).date;
  const votes = comingVotesOf(detail.upcomingElections, today, detail.endedOn);
  const [vote] = votes;
  if (vote === undefined) {
    // No day is looked for where none is to come: the deadline's fact says why.
    return noDeadlineText(detail, t) === null
      ? [{ term, definition: escapeHtml(t('common:notKnownYet')) }]
      : [];
  }
  const parts = [escapeHtml(comingVoteLine(vote, t, LOCALE, 'long'))];
  const url = vote.election.electionDateMeta?.sourceUrl ?? null;
  const domain = url === null ? null : sourceDomain(url);
  if (url !== null && domain !== null) {
    parts.push(heroLink(url, domain, 'os-hero__source'));
  }
  const where = whereToVoteUrl(detail.voterInfoUrl, votes, detail.jurisdiction.timezone, now);
  if (where !== null) {
    parts.push(heroLink(where, t('office:vote.where'), 'os-hero__source'));
  }
  return [{ term, definition: parts.join(' ') }];
}

function confidenceWord(confidence: 'high' | 'medium' | 'low', t: TFunction): string {
  switch (confidence) {
    case 'high':
      return t('office:publicPage.confidenceHigh');
    case 'medium':
      return t('office:publicPage.confidenceMedium');
    case 'low':
      return t('office:publicPage.confidenceLow');
    default:
      return assertNever(confidence);
  }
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
 * The filing deadline, by the decision every row and card of the app takes: the closing day, before
 * filing opens also the day it does, and once it has passed that filing closed. No day is counted.
 */
function deadlineFact(detail: OfficeDetail, t: TFunction, now: Date): string {
  const deadline = detail.filingDeadline;
  if (deadline === null) {
    const why = noDeadlineText(detail, t);
    if (why !== null) {
      return escapeHtml(why);
    }
    switch (detail.filingStatus) {
      case 'closed':
        return escapeHtml(t('cards:deadline.closed'));
      case 'no_election':
        return escapeHtml(t('common:ui.closing.none'));
      case 'dates_not_known':
      case 'not_open_yet':
      case 'open':
      case 'opens_not_known':
        return escapeHtml(t('cards:deadline.unknown'));
      default:
        return assertNever(detail.filingStatus);
    }
  }
  const date = formatDate(deadline.date, LOCALE, 'weekday');
  const when =
    deadline.time === null
      ? date
      : t('office:publicPage.deadlineAt', {
          date,
          time: formatLocalTime(deadline.time, deadline.timezone, t),
        });
  const standing = officeFilingStanding(detail, now);
  const said =
    standing.state === 'closed'
      ? t('common:ui.closing.closed', { date })
      : standing.state === 'opens' && detail.filingOpens !== null
        ? t('office:publicPage.deadlineNotOpen', {
            when,
            opens: formatDate(detail.filingOpens, LOCALE, 'weekday'),
          })
        : when;
  const parts = [escapeHtml(said)];
  const proof = detail.fieldMeta.filingDeadline;
  if (proof !== undefined) {
    parts.push(
      `<span class="os-hero__confidence">${escapeHtml(confidenceWord(proof.confidence, t))}</span>`,
    );
    const domain = proof.sourceUrl === null ? null : sourceDomain(proof.sourceUrl);
    if (proof.sourceUrl !== null && domain !== null) {
      parts.push(heroLink(proof.sourceUrl, domain, 'os-hero__source'));
    }
  }
  return parts.join(' ');
}

function feeFact(detail: OfficeDetail, t: TFunction): string {
  const fee = detail.filingFeeCents;
  if (fee === null) {
    return escapeHtml(t('common:notKnownYet'));
  }
  if (fee === 0) {
    return escapeHtml(t('office:filing.noFee'));
  }
  const value = formatMoney(fee, LOCALE);
  return escapeHtml(
    isAbout(fee, detail.fieldMeta.filingFeeCents ?? null, null)
      ? t('common:aboutValue', { value })
      : value,
  );
}

function signaturesFact(detail: OfficeDetail, t: TFunction): string {
  const signatures = detail.signaturesRequired;
  if (signatures === null) {
    return escapeHtml(t('common:notKnownYet'));
  }
  const value = formatNumber(signatures, LOCALE);
  return escapeHtml(
    isAbout(signatures, detail.fieldMeta.signaturesRequired ?? null, null)
      ? t('common:aboutValue', { value })
      : value,
  );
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
    links.push(heroLink(detail.bodyPageUrl, t('office:links.bodyPage'), 'os-hero__source'));
  }
  if (detail.contactUrl !== null) {
    links.push(
      heroLink(detail.contactUrl, contactLinkLabel(detail.jurisdiction, t), 'os-hero__source'),
    );
  }
  return links.length === 0 ? '' : `<p class="os-hero__note">${links.join(' · ')}</p>`;
}

/**
 * What the page of an office says first once its government has ended (D-1111): the last day, the
 * successor where a source gives one, linked to the same office there, and the source of the day.
 * '' for every other office.
 */
export function endedNotice(detail: OfficeDetail, t: TFunction): string {
  const { ended } = detail;
  if (ended === null) {
    return '';
  }
  const { successor, fieldMeta } = ended;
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
  for (const url of new Set([fieldMeta.on?.sourceUrl, fieldMeta.successor?.sourceUrl])) {
    const domain = url == null ? null : sourceDomain(url);
    if (url != null && domain !== null) {
      parts.push(heroLink(url, t('office:notice.source', { domain }), null));
    }
  }
  return `<p class="os-hero__note os-hero__link">${parts.join(' ')}</p>`;
}

/**
 * The holders as one line: the names, why seats have no name, then how many seats have a holder
 * nobody can name. Where the app's page says that the number of seats is not known, its sentence
 * follows. Of an office whose government has ended nothing is said to be still looked for (D-1111).
 */
function holdersText(names: readonly string[], detail: OfficeDetail, t: TFunction): string {
  const ended = detail.ended !== null;
  const notKnown = holdersNotKnownText(detail, ended ? 0 : detail.holdersNotKnown, t);
  const answers = ended ? [] : unnamedSeatLines(detail, t, LOCALE);
  const parts = [...names, ...answers.map(({ text }) => text)];
  if (notKnown !== null) {
    parts.push(notKnown);
  } else if (parts.length === 0) {
    parts.push(t('office:publicPage.noneListed'));
  }
  const holders = parts.join(', ');
  if (!saysSeatsNotKnown(detail)) {
    return holders;
  }
  // A name may end with the period of "Jr.".
  const seats = ended ? t('office:holder.seatsNotKnownEnded') : t('office:holder.seatsNotKnown');
  return `${holders}${holders.endsWith('.') ? '' : '.'} ${seats}`;
}

/** A holder's name, with what is known of a term that is over: its mark, or the day it ran to. */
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
  const ran = termRunOut(holder, detail.jurisdiction.timezone, now);
  if (ran === null) {
    return name;
  }
  return ran.on === null
    ? t('office:publicPage.holderLastKnown', { name })
    : t('office:publicPage.holderTermRan', { name, date: formatDate(ran.on, LOCALE, 'medium') });
}

/** The people of the last ballot while its result is not known, by name; no row for none. */
function lastBallotFact(detail: OfficeDetail, t: TFunction): OfficeFact[] {
  const { lastBallot } = detail;
  if (lastBallot === null) {
    return [];
  }
  const said = {
    date: formatDate(lastBallot.electionDate, LOCALE, 'long'),
    names: lastBallot.people.map(({ person }) => person.name).join(', '),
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

/**
 * What filing for the office asks. Of a seat filled at a caucus or a meeting of the party, for which
 * no one files, only what is on file: nothing of a filing is said to be still looked for.
 */
function filingFacts(detail: OfficeDetail, t: TFunction): OfficeFact[] {
  const { filingFeeCents, signaturesRequired, whereToFile } = detail;
  const files = filledAt(detail) === null || detail.filingDeadline !== null;
  const facts: (OfficeFact & { known: boolean })[] = [
    {
      term: t('office:publicPage.factFee'),
      definition: feeFact(detail, t),
      known: filingFeeCents !== null,
    },
    {
      term: t('office:publicPage.factSignatures'),
      definition: signaturesFact(detail, t),
      known: signaturesRequired !== null,
    },
    {
      term: t('office:publicPage.factWhereToFile'),
      definition: escapeHtml(
        whereToFile === null ? t('common:notKnownYet') : capitalized(whereToFile),
      ),
      known: whereToFile !== null,
    },
  ];
  return facts
    .filter(({ known }) => files || known)
    .map(({ term, definition }) => ({ term, definition }));
}

/**
 * The eight facts of the office hero, in 03e section 10.3's order, then the last ballot while its
 * result is not known. Officeholders and filed
 * candidates are people from public records; no user is ever named here (INV-56). An office whose
 * government has ended has one: who held it last (D-1111).
 */
export function officeFacts(detail: OfficeDetail, t: TFunction, now: Date): OfficeFact[] {
  if (detail.ended !== null) {
    // Nothing of a run is offered for a government that has ended: who held the office is what stays.
    return [
      {
        term: t('office:publicPage.factHoldersLast'),
        definition: escapeHtml(
          holdersText(
            detail.officeholders.map(({ person }) => person.name),
            detail,
            t,
          ),
        ),
      },
    ];
  }
  const holders = detail.officeholders.map((holder) => holderText(holder, detail, t, now));
  const candidates = detail.candidates.map((candidacy) =>
    candidateLine(candidacy.person.name, candidacy.status, t),
  );
  return [
    { term: t('office:publicPage.factPay'), definition: payFact(detail, t) },
    ...nextVoteFacts(detail, t, now),
    { term: t('office:publicPage.factDeadline'), definition: deadlineFact(detail, t, now) },
    ...filingFacts(detail, t),
    {
      term: t('office:publicPage.factHolders'),
      definition: escapeHtml(holdersText(holders, detail, t)),
    },
    {
      term: t('office:publicPage.factCandidates'),
      definition: escapeHtml(
        candidates.length > 0 ? candidates.join(', ') : t('office:publicPage.noneFiled'),
      ),
    },
    ...lastBallotFact(detail, t),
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
