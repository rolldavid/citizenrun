import type {
  FamilyClaim,
  PersonDetail,
  PersonQuote,
  PersonRecord,
  PersonReply,
  RecordBodyView,
  RecordTopic,
  TopicMoneyLine,
} from '@citizenrun/shared';
import { line as templateLine } from '@citizenrun/shared/record';
import type { RenderedLine, TemplateId } from '@citizenrun/shared/record';

// Builders for the record fixtures, so each fixture states only what differs. Every person, body,
// measure, committee and topic here is invented (state ZZ); every value is a line or a shape as the
// API sends it, never a sentence.

/** The invented people: a sitting senator and a filed candidate. */
export const FX_DANA = 'openstates:ocd-person/00000000-0000-4000-8000-00000000d001';
export const FX_LEE = 'openstates:ocd-person/00000000-0000-4000-8000-00000000d002';

export const FX_ROBIN = 'openstates:ocd-person/00000000-0000-4000-8000-00000000d003';
export const FX_LOCAL_BODY = 'legistar:fixture-city';

export type FixturePerson = { id: string; key: string; slug: string; name: string };

export const DANA: FixturePerson = {
  id: '01890000-0000-7000-8000-0000000000d1',
  key: FX_DANA,
  slug: 'dana-fixture',
  name: 'Dana Fixture',
};
export const LEE: FixturePerson = {
  id: '01890000-0000-7000-8000-0000000000d2',
  key: FX_LEE,
  slug: 'lee-fixture',
  name: 'Lee Fixture',
};

export const ROBIN: FixturePerson = {
  id: '01890000-0000-7000-8000-0000000000d3',
  key: FX_ROBIN,
  slug: 'robin-fixture',
  name: 'Robin Fixture',
};

export type FixtureBody = { key: string; name: string; scope: string };

export const SENATE: FixtureBody = { key: 'zz-senate', name: 'Fixture Senate', scope: 'ZZ' };
export const HOUSE: FixtureBody = { key: 'zz-house', name: 'Fixture House', scope: 'ZZ' };

export type FixtureTopic = {
  issueId: string;
  name: string;
  familyId: string;
  outcome: string;
  effect: string;
  reverse: string;
};

function fixtureTopic(letter: 'A' | 'B' | 'C' | 'D'): FixtureTopic {
  const lower = letter.toLowerCase();
  return {
    issueId: `topic-${lower}`,
    name: `Fixture topic ${letter}`,
    familyId: `topic-${lower}.end-program-${lower}`,
    outcome: `fixture program ${letter}`,
    effect: `expand fixture program ${letter}`,
    reverse: `end fixture program ${letter}`,
  };
}

export const TOPIC_A = fixtureTopic('A');
export const TOPIC_B = fixtureTopic('B');
export const TOPIC_C = fixtureTopic('C');
export const TOPIC_D = fixtureTopic('D');

/** Topic A with a neutral name and rubric phrases of 120 characters each. */
export const TOPIC_A_LONG: FixtureTopic = {
  ...TOPIC_A,
  name: 'Fixture topic A: housing that people rent, the costs they carry each month and the rules that all landlords follow here.',
  outcome:
    'fixture program A, the long-running public scheme that pays a share of the monthly costs of people who are renting homes',
  effect:
    'expand fixture program A to every county of the state and raise the shares of the monthly costs that it pays for renters',
  reverse:
    'end fixture program A in every county of the state and stop paying any shares of the monthly costs of all of its renters',
};

/** The measures ZZ 101 to ZZ 109 and their roll calls, by the measure's number. */
export const FX_MEASURE_101 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b101';
export const FX_MEASURE_102 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b102';
export const FX_MEASURE_103 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b103';
export const FX_MEASURE_104 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b104';
export const FX_MEASURE_105 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b105';
export const FX_MEASURE_106 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b106';
export const FX_MEASURE_107 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b107';
export const FX_MEASURE_108 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b108';
export const FX_MEASURE_109 = 'openstates:ocd-bill/00000000-0000-4000-8000-00000000b109';
export const FX_VOTE_101 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c101';
export const FX_VOTE_102 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c102';
export const FX_VOTE_103 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c103';
export const FX_VOTE_104 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c104';
export const FX_VOTE_105 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c105';
export const FX_VOTE_106 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c106';
export const FX_VOTE_107 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c107';
export const FX_VOTE_108 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c108';
export const FX_VOTE_109 = 'openstates:ocd-vote/00000000-0000-4000-8000-00000000c109';

/** The page slug of ZZ 1nn (101 to 109). */
export function measureSlugOf(number: number): string {
  return `zz-2025-zz-${String(number)}-0a1b2c3d`;
}

/** The invented committees, in FEC id order. */
export type FixtureCommittee = { key: string; name: string };

export const COMMITTEE_A: FixtureCommittee = {
  key: 'fec:C00000001',
  name: 'Fixture Committee A PAC',
};
export const COMMITTEE_B: FixtureCommittee = {
  key: 'fec:C00000002',
  name: 'Fixture Committee B Fund',
};
export const COMMITTEE_C: FixtureCommittee = {
  key: 'fec:C00000003',
  name: 'Fixture Committee C Action Fund',
};
export const COMMITTEE_D: FixtureCommittee = {
  key: 'fec:C00000004',
  name: 'Fixture Committee D Fund',
};

/** The 16 hex characters that end a quote's key. */
export const FX_QUOTE_HASH = '0123456789abcdef';

export const FIXTURE_AS_OF = '2026-11-01';
export const FIXTURE_THROUGH = '2026-09-30';

/** A line as the server sends it; its values must be exactly the template's. */
export function line(
  template: TemplateId,
  values: Record<string, string | number | boolean | null> = {},
): RenderedLine {
  return templateLine(template, values);
}

/** A line from a newer server: its template is in no catalog this build holds. */
export const NEWER_LINE = JSON.parse(
  '{"template":"record.not_in_this_build","values":{}}',
) as RenderedLine;

/** The two fixed footers. */
export const FOOTERS: readonly RenderedLine[] = [
  line('record.footer_recorded_only'),
  line('record.footer_one_part'),
];

/** The as-of line of a body. */
export function asOf(b: FixtureBody = SENATE): RenderedLine {
  return line('record.as_of', { date: FIXTURE_AS_OF, body: b.name });
}

/** A body as shown for a person: a current body shown `directed` unless stated. */
export function body(
  o: Partial<Omit<RecordBodyView, 'bodyKey' | 'name' | 'scope'>> & { body?: FixtureBody } = {},
): RecordBodyView {
  const { body: b = SENATE, ...rest } = o;
  return {
    bodyKey: b.key,
    name: b.name,
    tier: 'state',
    scope: b.scope,
    relation: 'current',
    stage: 'directed',
    memberCoverage: 'covered',
    asOf: FIXTURE_AS_OF,
    years: { from: 2023, to: 2025 },
    lines: [asOf(b)],
    summary: null,
    composition: null,
    ...rest,
  };
}

/** The key a family's report names, in the claim key's form. */
export function claimTargetKey(
  person: FixturePerson,
  b: FixtureBody,
  t: FixtureTopic,
  kind: FamilyClaim['kind'] = 'votes',
): string {
  return `${person.key}|${b.key}|${t.familyId}|${kind}`;
}

/** One family's lines for a person in one body. The counts are zero unless stated. */
export function family(
  o: Partial<Omit<FamilyClaim, 'lines'>> & {
    lines: readonly RenderedLine[];
    person?: FixturePerson;
    body?: FixtureBody;
    topic?: FixtureTopic;
  },
): FamilyClaim {
  const { person = DANA, body: b = SENATE, topic: t = TOPIC_A, lines, ...rest } = o;
  const kind = rest.kind ?? 'votes';
  const claimKey = claimTargetKey(
    person,
    { ...b, key: rest.bodyKey ?? b.key },
    { ...t, familyId: rest.familyId ?? t.familyId },
    kind,
  );
  return {
    claimKey,
    reportTarget: { targetType: 'claim', targetKey: claimKey },
    bodyKey: b.key,
    familyId: t.familyId,
    kind,
    outcomeName: t.outcome,
    effectPhrase: t.effect,
    reversePhrase: t.reverse,
    advances: { for: 0, of: 0 },
    reverses: { for: 0, of: 0 },
    kSide: 0,
    mCounted: 0,
    notVoting: 0,
    fastTrack: { advances: 0, reverses: 0 },
    bodyPassed: { advances: 0, reverses: 0 },
    category: null,
    years: { from: 2023, to: 2025 },
    heldCount: 0,
    ruleVersion: 'r2',
    rubricVersion: '1',
    sideRule: null,
    ...rest,
    lines: [...lines],
  };
}

/** A topic's report key for its quote. */
export function quoteTargetKey(person: FixturePerson, t: FixtureTopic): string {
  return `${person.key}|${t.issueId}|${FX_QUOTE_HASH}`;
}

/** A "has said" quote, current unless stated, with its line built from its own values. */
export function quote(
  o: Partial<Omit<PersonQuote, 'issueId' | 'topicName'>> & {
    person?: FixturePerson;
    topic?: FixtureTopic;
  } = {},
): PersonQuote {
  const { person = DANA, topic: t = TOPIC_A, ...rest } = o;
  const text = rest.quote ?? `We will keep ${t.outcome} open.`;
  const sourceDomain = rest.sourceDomain ?? 'www.example.org';
  const pageDate = rest.pageDate ?? '2026-05-04';
  const underReview = rest.underReview ?? false;
  const targetKey = rest.reportTarget?.targetKey ?? quoteTargetKey(person, t);
  return {
    id: '01890000-0000-7000-8000-0000000000a1',
    issueId: t.issueId,
    topicName: t.name,
    quote: text,
    sourceKind: 'official_site',
    sourceUrl: `https://${sourceDomain}/statements/fixture`,
    sourceDomain,
    pageDate,
    checkedOn: '2026-10-30',
    current: true,
    line: underReview
      ? line('record.under_review')
      : line('record.has_said', { quote: text, source: sourceDomain, date: pageDate }),
    underReview,
    itemUrl: `/c/${person.slug}/record/${t.issueId}?quote=${encodeURIComponent(targetKey)}`,
    reportTarget: { targetType: 'person_quote', targetKey },
    ...rest,
  };
}

/** A saved reply of three lines: data the owner wrote, not catalog text. */
export const FIXTURE_REPLY_TEXT =
  'The fixture reply, first line.\nIts second line.\nIts third line.';

/** The claimed owner's reply on a topic. */
export function reply(
  o: Partial<Omit<PersonReply, 'issueId'>> & { topic?: FixtureTopic } = {},
): PersonReply {
  const { topic: t = TOPIC_A, ...rest } = o;
  return {
    issueId: t.issueId,
    text: FIXTURE_REPLY_TEXT,
    updatedAt: '2026-10-12T15:00:00.000Z',
    ...rest,
  };
}

/** A topic line of the given status; live statuses cover the 2026 period unless stated. */
export function moneyLine(
  status: TopicMoneyLine['status'],
  o: Partial<Omit<TopicMoneyLine, 'status'>> = {},
): TopicMoneyLine {
  return {
    status,
    committees: [],
    window: status === 'not_live' ? null : { fromCycle: 2026, toCycle: 2026 },
    through: null,
    checked: null,
    unchecked: null,
    uncheckedCommittees: [],
    ...o,
  };
}

/** A topic of the section. Its report target follows its topic line: a `names` or `none` line only. */
export function topic(
  o: Partial<Omit<RecordTopic, 'issueId' | 'topicName'>> & {
    person?: FixturePerson;
    topic?: FixtureTopic;
  } = {},
): RecordTopic {
  const { person = DANA, topic: t = TOPIC_A, ...rest } = o;
  const money = rest.moneyLine ?? moneyLine('not_live');
  const reportable = money.status === 'names' || money.status === 'none';
  return {
    issueId: t.issueId,
    reportTarget: reportable
      ? { targetType: 'topic_line', targetKey: `${person.key}|${t.issueId}` }
      : null,
    topicName: t.name,
    families: [],
    listedCount: 0,
    largerCount: 0,
    lines: [],
    ownWords: null,
    reply: null,
    votesHref: `/c/${person.slug}/record/${t.issueId}`,
    ...rest,
    moneyLine: money,
  };
}

/** A person's Record section: covered, with the two footers, unless stated. */
export function record(
  o: Partial<Omit<PersonRecord, 'personId' | 'itemUrl'>> & { person?: FixturePerson } = {},
): PersonRecord {
  const { person = DANA, ...rest } = o;
  return {
    personId: person.id,
    coverage: 'covered',
    coverageLine: null,
    minutesUrl: null,
    bodies: [],
    topics: [],
    executive: null,
    footers: [...FOOTERS],
    itemUrl: `/c/${person.slug}/record`,
    ...rest,
  };
}

const PARTY_LABEL: PersonDetail['partyLabel'] = {
  kind: 'party',
  key: 'democratic',
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

/** The office title of the invented senate seat: data as sent, not catalog text. */
const SENATE_SEAT_TITLE = 'Fixture State Senator, District 9';

/** The senate seat of the invented state. */
export const SENATE_SEAT: PersonDetail['seats'][number] = {
  office: {
    id: '01890000-0000-7000-8000-0000000000b1',
    slug: 'zz-state-senate-9',
    title: SENATE_SEAT_TITLE,
    state: 'ZZ',
    jurisdictionName: 'Fixture State',
    retiredAt: null,
  },
  jurisdictionKind: 'state',
  seatLabel: null,
  since: '2023-01-09',
  until: null,
  termEnd: '2027-01-11',
  timezone: 'America/New_York',
  termEndedOn: null,
  governmentEndedOn: null,
  fieldMeta: {},
  nameProof: null,
  roles: [],
  current: true,
  partyLabel: PARTY_LABEL,
};

/** A person page's answer (E-PPL-01): Dana, a sitting senator whose Record shows, unless stated. */
export function personDetail(
  o: Partial<PersonDetail> & { person?: FixturePerson } = {},
): PersonDetail {
  const { person = DANA, ...rest } = o;
  return {
    id: person.id,
    slug: person.slug,
    name: person.name,
    party: 'democratic',
    partyLabel: PARTY_LABEL,
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    nameAsFiled: null,
    photoLicense: null,
    photoSourceUrl: null,
    profilePhoto: null,
    photoSource: null,
    origin: 'bundle',
    website: null,
    donateUrl: null,
    volunteerUrl: null,
    pendingLinks: null,
    fieldMeta: {},
    seats: [SENATE_SEAT],
    candidacies: [],
    campaignLinks: [],
    facts: [],
    record: { coverage: 'covered', countedVotes: 40, topicsWithCounts: 1 },
    funding: null,
    positions: null,
    trackRecord: {
      votes: { status: 'not_known', bodies: [] },
      funding: { status: 'not_known', period: null },
    },
    claimedBy: null,
    followerCount: 0,
    tools: { claims: false, links: false, help: false },
    help: null,
    viewer: {
      following: false,
      isOwner: false,
      claimStatus: null,
      photoPending: false,
      pendingClaim: null,
    },
    ...rest,
  };
}
