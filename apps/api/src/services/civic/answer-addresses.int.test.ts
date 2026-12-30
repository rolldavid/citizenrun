import {
  campaignLinks,
  contactPoints,
  officePastTerms,
  officePayYears,
  districtRegistrations,
  electorContests,
  financeReportDeadlines,
  jurisdictions,
  offices,
  people,
  personFacts,
} from '@citizenrun/db';
import type { Db } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertFilingTrack,
  insertMoneySeatCycle,
  insertMoneySurfaceFixture,
  insertOffice,
  insertOfficeholder,
  insertOfficePower,
  insertPerson,
  insertPositionSummary,
  insertResult,
  insertUser,
  setOfficeIssues,
} from '@citizenrun/db/testing';
import {
  EASE_INPUT_KEYS,
  OfficeDetailSchema,
  PersonDetailSchema,
  looksPersonal,
  newId,
} from '@citizenrun/shared';
import { eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, onTestFinished } from 'vitest';
import type { z } from 'zod';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { addNoVoteColumn } from '../../testing/no-vote-column.ts';
import { loadOfficeDetail } from '../offices/get-office.ts';
import { loadPersonDetail } from '../people/get-person.ts';
import { resetRecordContextCache } from '../records/context.ts';
import { insertRecordFixture, turnRecordSwitches } from '../records/testing/record-fixture.ts';

// D-084: no address of a source leaves the API when it holds personal data. A whole office answer
// and a whole person answer are built with every address on file, then again with an email address in
// each of them. Every name, address and number is invented.

const SITE = 'https://www.wrencounty.example';
const PERSONAL = 'dale%40alder.example';
const PHOTO = `civic/photos/${'a'.repeat(64)}.jpg`;
const CHECKED = '2026-12-20T09:00:00.000Z';
const CHECKED_AT = new Date(CHECKED);

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  db = testApp.deps.db;
});

function proof(page: string) {
  return {
    source_url: `${SITE}/${page}`,
    second_source_url: `${SITE}/${page}-again`,
    quote: 'A fixture sentence.',
    confidence: 'high',
    checked_at: CHECKED,
    conflict: [
      { value: 'x', source_url: `${SITE}/${page}-other`, quote: null, checked_at: CHECKED },
    ],
  };
}

/** The day `days` from the test's now. */
function day(days: number): string {
  return new Date(testApp.deps.clock.now().getTime() + days * 86_400_000)
    .toISOString()
    .slice(0, 10);
}

type World = { officeIds: string[]; personIds: string[] };

/** An office, its people and its race with an address in every place an answer reads one from. */
async function world(): Promise<World> {
  const money = await insertMoneySurfaceFixture(db);
  await insertMoneySeatCycle(db, {
    officeId: money.officeId,
    // A campaign is told of only by the name of a person on file.
    personId: money.personIds[0] ?? null,
    electionDate: '2024-11-05',
    finish: 'winner',
  });
  const record = await insertRecordFixture(db);
  await turnRecordSwitches(db, testApp.deps.clock, {
    records: true,
    lists: { US: 'on' },
    directions: ['US'],
  });
  const officeId = record.officeId;
  const [office] = await db.select().from(offices).where(eq(offices.id, officeId));
  if (office === undefined) {
    throw new Error('the fixture wrote no office');
  }
  await db
    .update(jurisdictions)
    .set({
      website: SITE,
      budgetCents: 100,
      budgetYear: 2026,
      fieldMeta: { budget_cents: proof('budget') },
    })
    .where(eq(jurisdictions.id, office.jurisdictionId));
  await setOfficeIssues(db, officeId, [{ issueId: record.issueId, relevance: 3 }]);
  await insertOfficePower(db, { officeId, sourceUrl: `${SITE}/powers` });

  // What is ahead: one track with a proof of its own and one without.
  const general = await insertElection(db, {
    officeId,
    kind: 'general',
    electionDate: day(118),
    fieldMeta: { election_date: proof('election') },
    deadlineConflict: [
      {
        track: 'nonpartisan',
        field: 'closes_on',
        computed: { value: day(40), rule_citation: 'Fixture Code 1-2' },
        scraped: {
          value: day(41),
          source_url: `${SITE}/calendar`,
          quote: null,
          checked_at: CHECKED,
        },
      },
    ],
  });
  await insertFilingTrack(db, {
    electionId: general.id,
    opensOn: day(-5),
    closesOn: day(40),
    sourceUrl: `${SITE}/track`,
    fieldMeta: { opens_on: proof('track-opens') },
  });
  const easeInputs = EASE_INPUT_KEYS.map((key) => ({
    key,
    value: 1,
    known: true,
    source_url: `${SITE}/ease`,
    checked_at: CHECKED,
    contribution: 1,
    ...(key === 'turnout' ? { note: 'turnout_registered' as const } : {}),
  }));
  await db
    .update(offices)
    .set({
      nextElectionId: general.id,
      bodyPageUrl: `${SITE}/board`,
      contactUrl: `${SITE}/contact`,
      payAnnualCents: 5_000_000,
      partisan: true,
      easeInputs,
      eligibility: [
        {
          kind: 'min_age',
          value: '25',
          quote: null,
          source_url: `${SITE}/rules`,
          confidence: 'high',
        },
      ],
      fieldMeta: {
        body_page_url: proof('board-proof'),
        contact_url: proof('contact-proof'),
        pay_annual_cents: proof('pay'),
      },
    })
    .where(eq(offices.id, officeId));
  const contact = {
    kind: 'contact_page',
    valueKeys: [],
    sourceUrl: `${SITE}/desk`,
    sourcePage: `${SITE}/desk`,
    checkedAt: '2026-12-20',
    confirmation: 'confirmed',
  };
  await db.insert(contactPoints).values([
    {
      ...contact,
      id: newId(),
      sourceKey: 'fixture-contact',
      ownerKind: 'office',
      officeId,
      value: `${SITE}/write`,
      desk: 'main_office',
    },
    {
      ...contact,
      id: newId(),
      sourceKey: 'fixture-contact-elections',
      ownerKind: 'unit',
      jurisdictionId: office.jurisdictionId,
      value: `${SITE}/elections`,
      desk: 'elections',
    },
  ]);
  await db.insert(officePayYears).values({
    officeId,
    year: 2025,
    period: 'year',
    amountCents: 4_800_000,
    basis: 'statute',
    sourceUrl: `${SITE}/pay-2025`,
    quote: 'The salary is $48,000.',
    checkedAt: CHECKED_AT,
  });
  await db.insert(financeReportDeadlines).values({
    id: newId(),
    sourceKey: 'fixture-report',
    state: office.state,
    level: 'federal',
    ruleId: 'fixture_rule',
    name: 'Fixture report',
    dueOn: day(60),
    filedWith: 'fec',
    citation: 'Fixture Code 1-101',
    sourceUrl: `${SITE}/statute`,
    calendarSourceUrl: `${SITE}/agency-calendar`,
    calendarAgrees: true,
    checkedAt: CHECKED_AT,
  });

  // What is behind: a general with a winner who does not hold the office yet, and two turnout counts.
  await insertResult(db, {
    officeId,
    electionDate: day(-30),
    certified: true,
    totalVotes: 1_200,
    candidates: [
      { name: 'Fern Okafor', party: null, votes: 900, winner: true },
      { name: 'Morgan Vale', party: null, votes: 300, winner: false },
    ],
    sourceUrl: `${SITE}/canvass`,
    checkedAt: CHECKED_AT,
    takesOfficeBasis: 'unknown_start',
  });
  await db.insert(districtRegistrations).values(
    (['state_statistics', 'eavs'] as const).map((basis, index) => ({
      id: newId(),
      sourceKey: `fixture-registration-${basis}`,
      districtId: office.districtId,
      asOf: day(-31),
      registered: 2_000 + index * 1_000,
      basis,
      sourceUrl: `${SITE}/registered-${basis}`,
      checkedAt: CHECKED_AT,
    })),
  );

  // The holder and the candidate, with a party, sites, links and a history.
  await db.execute(
    sql`update officeholders
        set cash_on_hand_cents = 100, cash_as_of = ${day(-40)}::date,
            cash_source_url = ${`${SITE}/cash`}, seat_up_next = true, term_end = ${day(30)}::date, since = '2023-01-03',
            field_meta = ${JSON.stringify({ person: proof('roster'), since: proof('since'), term_end: proof('term') })}::jsonb
        where office_id = ${officeId}::uuid and person_id = ${record.member.id}::uuid`,
  );
  const role = {
    role: 'other',
    role_as_written: 'Chair of the fixture committee',
    chosen_by: null,
    since: null,
    until: null,
    pay_annual_cents: 5_100_000,
    field_meta: { role: proof('chair'), pay_annual_cents: proof('chair-pay') },
  };
  await db.execute(
    sql`update officeholders set roles = ${JSON.stringify([role])}::jsonb
        where office_id = ${officeId}::uuid and person_id = ${record.member.id}::uuid`,
  );
  await db.insert(personFacts).values({
    id: newId(),
    sourceKey: 'fixture-fact',
    personId: record.member.id,
    kind: 'job',
    values: ['Farmer'],
    statedBy: 'official_page',
    sourceUrl: `${SITE}/biography`,
    quote: 'Occupation: farmer',
    confidence: 'high',
    checkedAt: CHECKED_AT,
  });
  await db.insert(officePastTerms).values({
    id: newId(),
    sourceKey: 'fixture-past-term',
    officeId,
    name: 'Rosa Vale',
    lastListed: '2003',
    nextListed: '2005',
    basis: 'list_editions',
    sourceUrl: `${SITE}/list-2003`,
    nextSourceUrl: `${SITE}/list-2005`,
    quote: 'Rosa Vale',
    checkedAt: CHECKED_AT,
  });
  const owner = await insertUser(db);
  const party = { party: 'democratic', fieldMeta: { party: proof('party') } };
  await db
    .update(people)
    .set({
      ...party,
      claimedBy: owner.id,
      website: `${SITE}/own`,
      donateUrl: `${SITE}/own-donate`,
      volunteerUrl: `${SITE}/own-volunteer`,
      photoKey: PHOTO,
      photoWidth: 320,
      photoHeight: 400,
      photoCredit: 'Fixture Author',
      photoLicense: 'CC-BY-4.0',
      photoSourceUrl: `${SITE}/photo`,
    })
    .where(eq(people.id, record.member.id));
  const [quote] = await db.execute<{ quote: string }>(
    sql`select quote from person_quotes where source_key = ${record.quoteKey}`,
    'objects',
  );
  await insertPositionSummary(db, {
    person: { id: record.member.id, sourceKey: record.member.key },
    issueId: record.issueId,
    tier: 1,
    inputHash: 'd'.repeat(64),
    generatedAt: CHECKED_AT,
    sentences: [
      {
        text: 'Voted yes on the fixture measure.',
        cites: [`${record.measures[5]?.rollCallKey ?? ''}|${record.member.key}`],
      },
      { text: `Said "${quote?.quote ?? ''}".`, cites: [record.quoteKey] },
    ],
  });
  const candidate = await insertPerson(db, {
    name: 'Teo Reyes',
    ...party,
    photoKey: PHOTO,
    photoWidth: 320,
    photoHeight: 400,
    photoCredit: 'Fixture Author',
    photoLicense: 'CC-BY-SA-4.0',
    photoSourceUrl: `${SITE}/shared-photo`,
  });
  const candidacy = await insertCandidacy(db, {
    personId: candidate.id,
    electionId: general.id,
    party: 'democratic',
    sourceUrl: `${SITE}/list`,
    statusHistory: [{ status: 'filed', on: day(-3), source_url: `${SITE}/filed` }],
  });
  await db.insert(campaignLinks).values(
    (['website', 'donate', 'volunteer'] as const).map((kind) => ({
      id: newId(),
      sourceKey: `fixture-link-${kind}`,
      personId: candidate.id,
      candidacyId: candidacy.id,
      kind,
      url: `${SITE}/campaign-${kind}`,
      sourceKind: 'state_list',
      sourceUrl: `${SITE}/campaign-list`,
      reachable: true,
      checkedAt: CHECKED_AT,
    })),
  );

  // A national office, for what its contests alone carry, with the one holder a summary features.
  const president = await insertOffice(db, { officeTypeId: 'us-president', state: 'US', seats: 1 });
  const next = await insertElection(db, {
    officeId: president.id,
    kind: 'general',
    electionDate: '2028-11-07',
  });
  await db.update(offices).set({ nextElectionId: next.id }).where(eq(offices.id, president.id));
  const contest = {
    officeId: president.id,
    state: 'ZZ',
    unit: 'state',
    allocation: 'statewide',
    electoralVotes: 3,
    sourceUrl: `${SITE}/contest`,
    checkedAt: CHECKED_AT,
    fieldMeta: { electoral_votes: proof('electors') },
  };
  await db.insert(electorContests).values([
    {
      ...contest,
      id: newId(),
      sourceKey: 'fixture-contest-past',
      electionDate: '2024-11-05',
      candidates: [{ name: 'Ada Lund', party: null, votes: 10, electoral_votes: 3, winner: true }],
      certified: true,
    },
    {
      ...contest,
      id: newId(),
      sourceKey: 'fixture-contest-next',
      electionId: next.id,
      electionDate: '2028-11-07',
      ballotTracks: [
        {
          track: 'independent',
          opens_on: null,
          closes_on: '2028-08-01',
          closes_time: null,
          petition_opens: null,
          petition_due: '2028-08-01',
          fee_cents: null,
          signatures: 1_000,
          where_to_file: null,
          basis: 'computed',
          source_url: `${SITE}/ballot`,
          quote: 'A fixture sentence.',
          rule_citation: 'Fixture Code 1-1',
          confidence: 'high',
          checked_at: CHECKED,
        },
      ],
    },
  ]);
  const holder = await insertPerson(db, { name: 'Ada Lund', ...party });
  await insertOfficeholder(db, {
    officeId: president.id,
    personId: holder.id,
    // The vote for the next term is still to come, so that they are not running is said.
    termEnd: '2029-01-20',
    notRunning: true,
    fieldMeta: { not_running: proof('not-running') },
  });

  // An office whose last vote has no result yet: the day of the vote and the people of its ballot.
  // It stands in a state whose page on where to vote is known, and its seat is vacant.
  const council = await insertOffice(db, {
    seats: 1,
    state: 'TX',
    unnamedSeats: [
      {
        seat_label: null,
        seats: 1,
        reason: 'vacant',
        // Since the vote below, which ends what was said before it.
        as_of: day(-9),
        since: null,
        other_office_key: null,
        source_url: `${SITE}/minutes`,
        quote: 'The seat remains vacant.',
        confidence: 'high',
        // No answer is proved by a paper newer than its check.
        checked_at: testApp.deps.clock.now().toISOString(),
      },
    ],
  });
  const held = await insertElection(db, {
    officeId: council.id,
    kind: 'general',
    electionDate: day(-10),
    fieldMeta: { election_date: proof('held') },
  });
  const ran = await insertPerson(db, { name: 'Bo Ekwall', ...party });
  await insertCandidacy(db, {
    personId: ran.id,
    electionId: held.id,
    party: 'democratic',
    status: 'on_ballot',
    sourceUrl: `${SITE}/ballot-list`,
  });
  // Another election of that day, whose day stands on a page of its own.
  const alsoHeld = await insertElection(db, {
    officeId: council.id,
    kind: 'general',
    party: 'republican',
    electionDate: day(-10),
    fieldMeta: { election_date: proof('also-held') },
  });
  const alsoRan = await insertPerson(db, { name: 'Ida Holm', ...party });
  await insertCandidacy(db, {
    personId: alsoRan.id,
    electionId: alsoHeld.id,
    party: 'republican',
    status: 'on_ballot',
    sourceUrl: `${SITE}/ballot-list`,
  });

  // A judge kept in office, for a retention's own proof, with one count of the voters: two that
  // differ, as above, give no turnout to prove.
  const judge = await insertOffice(db, { officeTypeId: 'state-appellate-judge', seats: 1 });
  await insertResult(db, {
    officeId: judge.id,
    kind: 'retention',
    electionDate: day(-30),
    certified: true,
    totalVotes: 1_000,
    yesVotes: 700,
    noVotes: 300,
    sourceUrl: `${SITE}/retention`,
    checkedAt: CHECKED_AT,
  });
  const [bench] = await db.select().from(offices).where(eq(offices.id, judge.id));
  await db.insert(districtRegistrations).values({
    id: newId(),
    sourceKey: 'fixture-registration-bench',
    districtId: bench?.districtId ?? judge.id,
    asOf: day(-31),
    registered: 2_500,
    basis: 'state_statistics',
    sourceUrl: `${SITE}/registered-bench`,
    checkedAt: CHECKED_AT,
  });
  // A board with one seat won in the general and another in the runoff after it.
  const board = await insertOffice(db, { seats: 5 });
  for (const [seat, kind, days] of [
    ['seat-1', 'general', -30],
    ['seat-2', 'general_runoff', -5],
  ] as const) {
    await insertResult(db, {
      officeId: board.id,
      seat,
      kind,
      electionDate: day(days),
      certified: true,
      candidates: [{ name: `Fern Okafor ${kind}`, party: null, votes: 900, winner: true }],
      sourceUrl: `${SITE}/${seat}`,
      checkedAt: CHECKED_AT,
      takesOfficeBasis: 'unknown_start',
    });
  }
  // It votes again, and nobody disputes the day filing closes: only such a day is sent with its source.
  const again = await insertElection(db, {
    officeId: board.id,
    kind: 'general',
    electionDate: day(150),
  });
  await insertFilingTrack(db, {
    electionId: again.id,
    opensOn: day(-5),
    closesOn: day(50),
    sourceUrl: `${SITE}/sure-track`,
  });
  await db.update(offices).set({ nextElectionId: again.id }).where(eq(offices.id, board.id));
  // A race that the law decided without a vote.
  const alone = await insertOffice(db, { seats: 1 });
  const declared = await insertResult(db, {
    officeId: alone.id,
    electionDate: day(-30),
    certified: true,
    contested: false,
    totalVotes: null,
    candidates: [{ name: 'Jon Reed', party: null, votes: 0, winner: true }],
    sourceUrl: `${SITE}/declared`,
    checkedAt: CHECKED_AT,
  });
  const noVote = { seats: 1, law: 'Fixture Code 9-1', law_url: `${SITE}/law` };
  await db.execute(
    sql`update results set no_vote = ${JSON.stringify(noVote)}::jsonb where id = ${declared.id}::uuid`,
  );
  return {
    officeIds: [officeId, money.officeId, president.id, judge.id, council.id, board.id, alone.id],
    personIds: [record.member.id, candidate.id],
  };
}

/** Puts an email address into every address stored in the tables an answer reads. */
async function makePersonal(): Promise<void> {
  const columns = await db.execute<{ table_name: string; column_name: string; data_type: string }>(
    sql`select c.table_name, c.column_name, c.data_type
        from information_schema.columns c
        join information_schema.tables t using (table_schema, table_name)
        where c.table_schema = 'public' and t.table_type = 'BASE TABLE'
          and c.is_generated = 'NEVER' and c.data_type in ('text', 'jsonb')`,
    'objects',
  );
  for (const { table_name, column_name, data_type } of columns) {
    const table = sql.identifier(table_name);
    const column = sql.identifier(column_name);
    const changed = sql`regexp_replace(${column}::text, 'https://[^"[:space:]]+',
                                       ${`\\&?by=${PERSONAL}`}, 'g')`;
    await db.execute(
      data_type === 'jsonb'
        ? sql`update ${table} set ${column} = ${changed}::jsonb where ${column}::text ~ 'https://'`
        : sql`update ${table} set ${column} = ${changed} where ${column} ~ 'https://'`,
    );
  }
}

async function answers({
  officeIds,
  personIds,
}: World): Promise<{ office: unknown[]; person: unknown[] }> {
  const now = testApp.deps.clock.now();
  const at = { viewerId: null, now };
  const office: unknown[] = [];
  for (const id of officeIds) {
    const answer = await loadOfficeDetail(testApp.deps, {
      ...at,
      idOrSlug: id,
      singleIssueId: null,
    });
    office.push(OfficeDetailSchema.parse(answer));
  }
  const person: unknown[] = [];
  for (const id of personIds) {
    person.push(
      PersonDetailSchema.parse(await loadPersonDetail(testApp.deps, { ...at, idOrSlug: id })),
    );
  }
  return { office, person };
}

const ADDRESS_KEY = /(?:Url|^url|^website)$/;

type Def = {
  shape?: Record<string, z.ZodType>;
  element?: z.ZodType;
  innerType?: z.ZodType;
  in?: z.ZodType;
  options?: z.ZodType[];
};

/** The paths of a shape's address fields. */
function pathsOf(schema: z.ZodType, at = '', found = new Set<string>()): Set<string> {
  const def = schema.def as unknown as Def;
  for (const [key, value] of Object.entries(def.shape ?? {})) {
    if (ADDRESS_KEY.test(key)) {
      found.add(`${at}.${key}`);
    }
    pathsOf(value, `${at}.${key}`, found);
  }
  if (def.element !== undefined) {
    pathsOf(def.element, `${at}[]`, found);
  }
  for (const inner of [def.innerType, def.in, ...(def.options ?? [])]) {
    if (inner !== undefined) {
      pathsOf(inner, at, found);
    }
  }
  return found;
}

/** The address each path of an answer holds. */
function addressesOf(
  value: unknown,
  at = '',
  found = new Map<string, string>(),
): Map<string, string> {
  if (Array.isArray(value)) {
    value.forEach((item) => addressesOf(item, `${at}[]`, found));
  } else if (typeof value === 'object' && value !== null) {
    for (const [key, item] of Object.entries(value)) {
      if (ADDRESS_KEY.test(key) && typeof item === 'string') {
        found.set(`${at}.${key}`, item);
      }
      addressesOf(item, `${at}.${key}`, found);
    }
  }
  return found;
}

/** Every address field of a shape but the ones a FieldMeta holds, which one function makes. */
function namedPaths(schema: z.ZodType): string[] {
  return [...pathsOf(schema)].filter((path) => !/fieldMeta|Meta\.|Metas\[\]\.|\.meta\./.test(path));
}

/** Fields no source's address is stored for: signed links to our own files, and links to our own pages. */
const OUR_OWN = /(?:(?:photo|media|avatar)(?:\.thumb|\.poster)?\.url|itemUrl)$/;

/** Fields this world leaves empty, and why each can hold no stored address. */
const NOT_FILLED: Readonly<Record<'office' | 'person', readonly string[]>> = {
  office: [
    // Made from a candidate id, or fixed: the national agency's own pages.
    '.raceOutside.sourceUrl',
    '.raceCampaigns.campaigns[].sourceUrl',
    '.winLine.money.proof.sourceUrl',
    '.winPath.money.holders[].proof.sourceUrl',
    '.winPath.money.holders[].kinds.industries.proof.sourceUrl',
    // The candidate here has no record; a holder's positions are built by the same function.
    '.candidates[].positions[].summary.quotes[].sourceUrl',
    '.candidates[].positions[].facts.ownWords.sourceUrl',
  ],
  // What the owner of a page asked for goes back to that owner alone.
  person: ['.pendingLinks.website', '.pendingLinks.donateUrl', '.pendingLinks.volunteerUrl'],
};

const SHAPES = { office: OfficeDetailSchema, person: PersonDetailSchema } as const;

describe('the addresses of an office answer and a person answer', () => {
  it('are sent where they are clean, and never where they hold personal data', async () => {
    onTestFinished(await addNoVoteColumn(db));
    const made = await world();
    const clean = await answers(made);
    for (const kind of ['office', 'person'] as const) {
      const sent = addressesOf(clean[kind]);
      const empty = namedPaths(SHAPES[kind]).filter(
        (path) => !OUR_OWN.test(path) && !sent.has(`[]${path}`),
      );
      // A new address field belongs in this world, so that the second half of the test sees it.
      expect(empty.sort(), kind).toEqual([...NOT_FILLED[kind]].sort());
    }
    await makePersonal();
    const personal = await answers(made);
    for (const kind of ['office', 'person'] as const) {
      const sent = [...addressesOf(personal[kind])].filter(([, address]) =>
        looksPersonal(decodeURIComponent(address)),
      );
      expect(sent, kind).toEqual([]);
      expect(JSON.stringify(personal[kind]), kind).not.toContain(PERSONAL);
    }
    // Only the address is kept back: the facts stand as they were.
    const { office, person } = personal;
    expect(office[0]).toMatchObject({
      payAnnualCents: 5_000_000,
      fieldMeta: { payAnnualCents: { sourceUrl: null, sourceWithheld: true, confidence: 'high' } },
      nextElectionDetail: {
        electionDateMeta: { sourceUrl: null, sourceWithheld: true },
        tracks: [
          {
            fieldMeta: {
              closesOn: { sourceUrl: null, sourceWithheld: true, confidence: 'medium' },
            },
          },
        ],
      },
      powers: [{ sourceUrl: null, sourceWithheld: true }],
      financeReports: [{ name: 'Fixture report', sourceUrl: null, confidence: 'high' }],
      pastHolders: {
        items: [{ name: 'Rosa Vale', sourceUrl: null, sourceWithheld: true, nextSourceUrl: null }],
      },
      lastResult: {
        turnoutConflict: { registered: expect.any(Number) as number, sourceUrl: null },
      },
    });
    expect(office[2]).toMatchObject({
      officeholders: [
        { leaving: { reason: 'not_running', meta: { sourceUrl: null, sourceWithheld: true } } },
      ],
    });
    expect(office[4]).toMatchObject({
      unnamedSeats: [{ reason: 'vacant', sourceUrl: null, sourceWithheld: true }],
      lastBallot: {
        electionDateMeta: { sourceUrl: null, sourceWithheld: true },
        people: [
          {
            sourceUrl: null,
            partyLabel: { sourceUrl: null },
            person: { name: 'Bo Ekwall', partyLabel: { sourceUrl: null } },
          },
          { sourceUrl: null, person: { name: 'Ida Holm' } },
        ],
      },
    });
    expect(office[5]).toMatchObject({
      filingDeadline: { date: day(50) },
      fieldMeta: { filingDeadline: { sourceUrl: null, sourceWithheld: true } },
      winPath: { ballot: { deadline: { date: day(50) }, proof: { sourceUrl: null } } },
    });
    expect(person[0]).toMatchObject({
      facts: [{ values: ['Farmer'], sourceUrl: null, sourceWithheld: true }],
    });
    // A link that cannot name its page, and a photo that must, are left out whole.
    expect(person[1]).toMatchObject({ campaignLinks: [], profilePhoto: null });
  });
});
