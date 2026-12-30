import { PERSON_FACT_KINDS } from '../constants/people-over-time.ts';
import type { PersonFactKind } from '../constants/people-over-time.ts';
import { assertNever } from '../errors.ts';
import { formatCompact } from '../i18n/format/compact.ts';
import { formatDate } from '../i18n/format/date.ts';
import { formatMoney } from '../i18n/format/money.ts';
import type { TFunction } from '../i18n/format/t-function.ts';
import type { CandidacyStatus, PersonRecordCoverage } from '../schemas/index.ts';
import { sentOrNull } from '../text/sent-or-null.ts';
import { formatPartDay } from '../text/unnamed-seats.ts';
import { filingDay } from '../time/status-day.ts';
import { OFFICIAL_HOST } from '../web/official-host.ts';
import { statusWord } from './candidacy-status.ts';
import type { FactLine, RoleLine } from './over-time.types.ts';
import { presentTerm, saidAtTop } from './person-top.ts';
import type { PersonFacts } from './person-top.ts';
import { joinDots, shownRoles } from './words.ts';
import type { PageCtx } from './words.ts';

// What each folded part of a person's page says in one line. Every figure is one the person's own answer
// sent: nothing is added up, and a line that is not known is left out.

/** "3,812 votes on record": the first body with a count, for votes of two bodies are never added. */
export function votesLine({ person }: PersonFacts, t: TFunction): string | null {
  const body = person.trackRecord.votes.bodies.find(({ votesCast }) => (votesCast ?? 0) > 0);
  if (body === undefined || body.votesCast === null) {
    return null;
  }
  const count = body.votesCast;
  return body.relation === 'prior_office'
    ? t('profile:person.votesEarlier', { count })
    : t('profile:person.votesOnRecord', { count });
}

/** "$4.1M raised, 2025-26"; null where the total may not hold every campaign of the period. */
export function moneyLine(
  { person }: PersonFacts,
  t: TFunction,
  { locale }: PageCtx,
): string | null {
  const { period } = person.trackRecord.funding;
  if (period === null || period.severalCampaigns) {
    return null;
  }
  const amount = formatCompact(Math.round(period.raisedCents / 100), locale, t);
  // Two-year periods are the federal ones; a state's or a place's is named by its election year.
  return period.level === 'federal'
    ? t('profile:person.raised', { amount, period: period.cycle })
    : t('profile:person.contributions', { amount, year: period.cycle });
}

/** The statuses that say no filing stands: a committee alone, and a race that was left. */
const NO_FILING: ReadonlySet<CandidacyStatus> = new Set([
  'committee_registered',
  'withdrawn',
  'disqualified',
]);

/**
 * "Filed Mar 12, 2026" of a filing that stands or stood to its election. Of a registered committee, of a
 * race that was left and where no day of filing is on file, how far the newest race got.
 */
export function filingsLine(
  { person }: PersonFacts,
  t: TFunction,
  { locale }: PageCtx,
): string | null {
  const [newest] = person.candidacies;
  if (newest === undefined) {
    return null;
  }
  const filed = NO_FILING.has(newest.status) ? null : sentOrNull(filingDay(newest));
  const day = (date: string): string => formatDate(date, locale, 'medium');
  if (filed !== null) {
    return t('profile:person.filedOn', { date: day(filed) });
  }
  const status = statusWord(newest.status, t);
  const election = t('profile:timeline.election', { date: day(newest.electionDate) });
  return status === null ? election : joinDots([status, election], t);
}

/**
 * "2 offices since 2015", or the term of the only one. Null where the page's top says all that is known
 * of it: the page then has no such part.
 */
export function officesLine({ seats }: PersonFacts, t: TFunction, ctx: PageCtx): string | null {
  const [only, second] = seats;
  if (only === undefined) {
    return null;
  }
  if (second === undefined) {
    const term = presentTerm(only.seat, t, ctx);
    if (term === null) {
      // An office held once, with no year on file: its name is all there is, and it stands nowhere else.
      return only.seat.current ? null : only.seat.office.title;
    }
    return saidAtTop(only.seat, term, t, ctx) ? null : term;
  }
  const offices = t('profile:person.officesHeld', { count: seats.length });
  const starts = seats.map(({ seat }) => sentOrNull(seat.since)?.slice(0, 4) ?? null);
  const [first] = starts.filter((year) => year !== null).sort();
  // The first start is known only where every one is.
  return first === undefined || starts.includes(null)
    ? offices
    : t('profile:person.officesHeldSince', { offices, year: first });
}

/** What is known of the person beside the office, one line for each kind. */
export function backgroundLines(
  { roles, facts }: PersonFacts,
  t: TFunction,
  locale: string,
): AboutLine[] {
  const duties = presentAboutRoles(roles, t, locale);
  return [...(duties === null ? [] : [duties]), ...presentAbout(facts, t)];
}

/** One line under the portrait: a kind of fact and its words. */
export type AboutLine = {
  kind: PersonFactKind | 'roles';
  label: string;
  text: string;
};

function kindLabel(kind: PersonFactKind, t: TFunction): string {
  switch (kind) {
    case 'job':
      return t('profile:about.kind.job');
    case 'education':
      return t('profile:about.kind.education');
    case 'military_service':
      return t('profile:about.kind.militaryService');
    case 'public_service':
      return t('profile:about.kind.publicService');
    case 'official_evaluation':
      return t('profile:about.kind.officialEvaluation');
    default:
      return assertNever(kind);
  }
}

/**
 * The words of one fact in the pieces a line may end between. An evaluation is said with who made
 * it; where nobody is named it is not said at all, for the site it stands on is not who made it.
 */
function wordsOf(fact: FactLine, t: TFunction): string[] {
  const { kind, values, year } = fact;
  const issuer = fact.issuer?.trim() === '' ? null : fact.issuer;
  const plain = values.filter((value) => value.trim() !== '');
  const [first, ...rest] = plain;
  if (first === undefined) {
    return [];
  }
  const joined = (words: readonly string[]): string =>
    words.reduce((said, detail) => t('profile:about.detail', { fact: said, detail }));
  const dated = year === null ? [] : [String(year)];
  if (kind === 'official_evaluation') {
    return issuer === null
      ? []
      : [
          t('profile:about.evaluation', {
            issuer: joined([issuer, ...dated]),
            evaluation: joined([first, ...rest]),
          }),
        ];
  }
  const details = [...(issuer === null ? [] : [issuer]), ...dated];
  return details.length === 0 ? plain : [joined([first, ...rest, ...details])];
}

/** A role with what is known of it: "Council president, since Jan 2026, $60,000 a year". */
function wordsOfRole(role: RoleLine, t: TFunction, locale: string): string {
  return joinDots(
    [
      role.text,
      ...(role.since === null
        ? []
        : [t('common:overTime.since', { date: formatPartDay(role.since, locale) })]),
      ...(role.chosenBy === null ? [] : [t('common:overTime.chosenBy', { who: role.chosenBy })]),
      ...(role.pay === null
        ? []
        : [
            t('common:overTime.rolePay', {
              amount: formatMoney(role.pay.annualCents, locale),
            }),
          ]),
    ],
    t,
  );
}

/**
 * The roles inside a body as one line, where more is known of them than the line under the name
 * says: a role it has no room for, since when, who gave it, what it pays. Null where it says it all.
 */
export function presentAboutRoles(
  roles: readonly RoleLine[],
  t: TFunction,
  locale: string,
): AboutLine | null {
  const { rest } = shownRoles(roles);
  const said = [
    ...new Set(
      roles.flatMap((role) => {
        const words = wordsOfRole(role, t, locale);
        return rest.includes(role.text) || words !== role.text ? [words] : [];
      }),
    ),
  ];
  return said.length === 0
    ? null
    : {
        kind: 'roles',
        label: t('common:overTime.role', { count: said.length }),
        text: said.join('\n'),
      };
}

/** Where a person says these things of themselves: on their campaign site, or in a page of somebody else. */
function ownWords(facts: readonly FactLine[], t: TFunction): string {
  return facts.every(({ source: { host } }) => host !== null && !OFFICIAL_HOST.test(host))
    ? t('profile:about.ownSite')
    : t('profile:about.ownWords');
}

/**
 * What is known of a person beside the office, one line for each kind in one fixed order, for
 * everybody alike. What a person says of themselves is said as theirs. Nothing where nothing is known.
 */
export function presentAbout(facts: readonly FactLine[], t: TFunction): AboutLine[] {
  return PERSON_FACT_KINDS.flatMap((kind): AboutLine[] => {
    const pieces = (of: readonly FactLine[]): string[] => [
      ...new Set(of.flatMap((fact) => wordsOf(fact, t))),
    ];
    const about = facts.filter((fact) => fact.kind === kind);
    const known = pieces(about.filter(({ statedBy }) => statedBy !== 'person'));
    const own = about.filter(({ statedBy }) => statedBy === 'person');
    const said = pieces(own).filter((piece) => !known.includes(piece));
    if (known.length + said.length === 0) {
      return [];
    }
    const label = kindLabel(kind, t);
    return [
      {
        kind,
        label,
        // What only the person says of themselves stands apart, with where they say it.
        text: [
          ...(known.length === 0 ? [] : [joinDots(known, t)]),
          ...(said.length === 0 ? [] : [joinDots([...said, ownWords(own, t)], t)]),
        ].join('\n'),
      },
    ];
  });
}

/** The folded parts of a person's page, in their order. `record` is a record with no votes in it. */
export type PersonPartId =
  'votes' | 'record' | 'money' | 'filings' | 'offices' | 'background' | 'where';

/** The parts an address of the page opens: `/c/<slug>/record` and `/c/<slug>/funding`. */
export type PersonSection = 'record' | 'funding';

/** The parts that answer each address, the first one the page has. */
export const PERSON_SECTION_PARTS: Readonly<Record<PersonSection, readonly PersonPartId[]>> = {
  record: ['votes', 'record'],
  funding: ['money'],
};

type PartFacts = Pick<PersonFacts, 'record' | 'funding' | 'person'>;

/** The coverages with votes to read; every other one is a sentence that says why there are none. */
const WITH_VOTES: readonly PersonRecordCoverage[] = ['covered', 'incomplete', 'prior_office_only'];

/** Whether the person's record has votes to read. */
export function hasVotes({ person, record }: PartFacts): boolean {
  return record !== null && person.record !== null && WITH_VOTES.includes(person.record.coverage);
}

/** The coverages of an office that casts no votes to read, whose holder may have acts or documents on file. */
const MAY_HOLD: readonly PersonRecordCoverage[] = ['no_recorded_votes', 'documents_only'];

/** Whether it takes the record itself to know if there is anything to read in it. */
export function mayHoldRecord({ person, record }: PartFacts): boolean {
  return (
    record?.section != null && person.record !== null && MAY_HOLD.includes(person.record.coverage)
  );
}

/** Whether a period of campaign money is on file: the one the page opens on, or an earlier one. */
export function hasMoney({ person: { funding, trackRecord }, funding: shown }: PartFacts): boolean {
  return (
    shown !== null &&
    funding !== null &&
    (funding.cycle !== null || trackRecord.funding.status === 'known')
  );
}

/**
 * Whether an address of the page can open its part there: the section stands on the page. Where the
 * page asks for help for the person, or the section is switched off, it has a screen of its own.
 */
export function opensOnPage(data: PartFacts, section: PersonSection): boolean {
  return (data[section]?.section ?? null) !== null;
}

/** One part of the page behind its row: its name and what it says in one line. */
export type PersonPartHead = {
  id: PersonPartId;
  title: string;
  /** Null for a part that says nothing shorter than itself. */
  line: string | null;
  /** The part has a screen of its own, on a page that asks for help for the person (D-948). */
  href: string | null;
};

/** The parts an address opens on this page; none where the section is not on it. */
export function openedBy(
  data: PersonFacts,
  section: PersonSection | null,
): readonly PersonPartId[] {
  return section === null || !opensOnPage(data, section) ? [] : PERSON_SECTION_PARTS[section];
}

/**
 * The parts of a person's page, in their one order: votes, money, filings, the offices held, the
 * record of an office that casts no votes, what else is known, and where the office is. A part with
 * nothing in it has no row, and nothing says that it is missing. The part an address names is there
 * whatever it holds: it says so itself.
 */
export function personPartHeads(
  input: {
    data: PersonFacts;
    section: PersonSection | null;
    /** The record of a person whose office casts no votes was read, and holds something. */
    holdsRecord: boolean;
    /** The place of the office, where the page has it as a part: its name, or null until it is known. */
    where: { name: string | null } | null;
  },
  t: TFunction,
  ctx: PageCtx,
): PersonPartHead[] {
  const { data, section, holdsRecord, where } = input;
  const { record, funding, person } = data;
  const asked = openedBy(data, section);
  const parts: PersonPartHead[] = [];
  const votesPart = hasVotes(data);
  if (record !== null && (record.section === null ? data.soliciting : votesPart)) {
    const alone = record.section === null;
    parts.push({
      id: votesPart ? 'votes' : 'record',
      title: votesPart ? t('profile:person.votes') : t('profile:person.onRecord'),
      line: alone ? null : votesLine(data, t),
      href: alone ? record.href : null,
    });
  }
  if (
    funding !== null &&
    (hasMoney(data) || asked.includes('money')) &&
    (funding.section !== null || data.soliciting)
  ) {
    const alone = funding.section === null;
    parts.push({
      id: 'money',
      title: t('profile:person.money'),
      line: alone ? null : moneyLine(data, t, ctx),
      href: alone ? funding.href : null,
    });
  }
  if (person.candidacies.length > 0) {
    parts.push({
      id: 'filings',
      title: t('profile:person.tabFilings'),
      line: filingsLine(data, t, ctx),
      href: null,
    });
  }
  const offices = officesLine(data, t, ctx);
  if (offices !== null) {
    parts.push({ id: 'offices', title: t('profile:person.seats'), line: offices, href: null });
  }
  // An office that casts no votes: what is on file of the person there, once it is known to be something.
  if (
    record !== null &&
    record.section !== null &&
    !votesPart &&
    (holdsRecord || asked.includes('record'))
  ) {
    parts.push({ id: 'record', title: t('profile:person.onRecord'), line: null, href: null });
  }
  const background = backgroundLines(data, t, ctx.locale);
  if (background.length > 0) {
    parts.push({
      id: 'background',
      title: t('profile:person.background'),
      line: joinDots(
        background.map(({ label }) => label),
        t,
      ),
      href: null,
    });
  }
  if (where !== null) {
    parts.push({
      id: 'where',
      title: t('office:section.whereOffice'),
      line: where.name,
      href: null,
    });
  }
  return parts;
}
