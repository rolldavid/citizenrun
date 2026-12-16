import type { DonorEntityRow } from '@citizenrun/db/records';
import {
  FIXTURE_RECORD_ISSUE_ID,
  insertCandidacy,
  insertElection,
  insertEntityTopicLink,
  insertIssueFamily,
  insertMoneyComparison,
  insertOffice,
  insertRecordBody,
} from '@citizenrun/db/testing';
import {
  CandidacyViewPageSchema,
  OfficeDetailSchema,
  PersonMoneySchema,
  PersonRecordSchema,
} from '@citizenrun/shared';
import type { PersonMoney, RecordTopic } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { turnRecordSwitches } from '../records/testing/record-fixture.ts';
import type { TestApp } from '../../testing/app.ts';
import { earlyInMinute, keysOf, okBody } from './testing/routes.ts';
import { insertM16FundingFixture } from './testing/m16-funding-fixture.ts';
import type { FixturePerson, M16FundingFixture } from './testing/m16-funding-fixture.ts';
import { buildPersonMoney } from './person-money.ts';
import {
  insertCandidateLink,
  insertDirect,
  insertEarmarked,
  insertFederalScope,
  insertFiling,
  insertFundedPerson,
  insertGiver,
  insertSpending,
  turnFundingOn,
} from './testing/worked-examples.ts';

// TEST-money-equal (INV-76, CTL-112): a two-party fixture race in ZZ where each side's committees
// have the same rows, mirrored. Every candidate gets the same templates, floors, order and
// positions, the same pointer, and the same race rule.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
  await turnFundingOn(testApp);
});

type Side = {
  personId: string;
  tokens: Array<[string, string]>;
  cycleId: string;
  giver: DonorEntityRow;
};

function refOf(row: DonorEntityRow) {
  return { id: row.id, sourceKey: row.sourceKey, fecCommitteeId: row.fecCommitteeId };
}

async function race() {
  const db = testApp.deps.db;
  const office = await insertOffice(db, { officeTypeId: 'us-house' });
  const election = await insertElection(db, { officeId: office.id, kind: 'general' });
  const sides: Side[] = [];
  for (const [index, letter, party] of [
    [1, 'A', 'democratic'],
    [2, 'B', 'republican'],
  ] as const) {
    const campaign = {
      fecId: `C9901000${String(index)}`,
      name: `FIXTURE CAMPAIGN ${letter}`,
      candidateId: `H9ZZ0100${String(index)}`,
      group: 'house',
    };
    const person = await insertFundedPerson(db, {
      name: `Fixture Candidate ${letter}`,
      slug: `fixture-candidate-${letter.toLowerCase()}`,
      officeId: office.id,
      holder: false,
      campaign,
      cycle: { role: 'candidate', electionId: election.id, officeId: office.id },
    });
    await db.execute(sql`update people set party = ${party} where id = ${person.person.id}::uuid`);
    await insertCandidacy(db, { personId: person.person.id, electionId: election.id, party });
    await insertCandidateLink(db, person.ref, campaign.candidateId);
    const giverId = `C9901100${String(index)}`;
    const spenderId = `C9901200${String(index)}`;
    const giver = await insertGiver(db, {
      fecId: giverId,
      name: `Fixture Giver ${letter}`,
      type: 'Q',
    });
    const spender = await insertGiver(db, {
      fecId: spenderId,
      name: `Fixture Spender ${letter}`,
      type: 'O',
    });
    const files = {
      direct: 9_940_000 + index,
      earmarked: 9_940_010 + index,
      spending: 9_940_020 + index,
    };
    await insertFiling(db, files.direct, giverId);
    await insertFiling(db, files.earmarked, giverId);
    await insertFiling(db, files.spending, spenderId);
    await insertDirect(db, giver, campaign.fecId, 1_000_000, { files: [files.direct] });
    await insertEarmarked(db, giver, campaign.fecId, 4_000_000, 25, { files: [files.earmarked] });
    await insertSpending(db, spender, campaign.candidateId, 'ie_support', 1_500_000, {
      election: 'general',
      files: [files.spending],
    });
    await insertSpending(db, spender, campaign.candidateId, 'ie_oppose', 1_500_000, {
      election: 'general',
      files: [files.spending],
    });
    await insertMoneyComparison(db, {
      entity: refOf(giver),
      campaignGroup: 'house',
      campaignsCount: 20,
      medianCents: 3_000_000,
    });
    for (const channel of ['ie_support', 'ie_oppose'] as const) {
      await insertMoneyComparison(db, {
        entity: refOf(spender),
        channel,
        campaignGroup: 'all',
        campaignsCount: null,
        officeholdersHouse: 0,
        officeholdersSenate: 0,
        spenderTotalCents: 3_000_000,
        spenderCandidateCount: 2,
        spenderThrough: '2026-10-14',
      });
    }
    sides.push({
      personId: person.person.id,
      cycleId: person.cycle.id,
      giver,
      tokens: [
        [person.person.id, '<person id>'],
        [person.person.sourceKey, '<person key>'],
        [person.person.name, '<name>'],
        [person.person.slug, '<slug>'],
        [campaign.name, '<campaign>'],
        [campaign.fecId, '<campaign id>'],
        [campaign.candidateId, '<candidate id>'],
        [giver.nameAsFiled, '<giver as filed>'],
        [giver.displayName ?? giverId, '<giver>'],
        [giverId, '<giver id>'],
        [spender.nameAsFiled, '<spender as filed>'],
        [spender.displayName ?? spenderId, '<spender>'],
        [spenderId, '<spender id>'],
        [String(files.direct), '<direct file>'],
        [String(files.earmarked), '<earmarked file>'],
        [String(files.spending), '<spending file>'],
      ],
    });
  }
  return { office, election, sides };
}

async function moneyOf(personId: string): Promise<PersonMoney> {
  return PersonMoneySchema.parse(
    await okBody(await testApp.request.get(`/v1/people/${personId}/money`)),
  );
}

/** The body with every name, committee name, id and key part of the side replaced by a placeholder. */
function placeholders(body: unknown, side: Side): unknown {
  let text = JSON.stringify(body);
  const tokens = [...side.tokens].sort((a, b) => b[0].length - a[0].length);
  for (const [token, placeholder] of tokens) {
    text = text.split(token).join(placeholder);
    text = text.split(encodeURIComponent(token)).join(placeholder);
  }
  return JSON.parse(text);
}

describe('TEST-money-equal', () => {
  it('both candidates get the same templates, floors, order and positions', async () => {
    const { sides } = await race();
    const [a, b] = sides;
    if (a === undefined || b === undefined) throw new Error('two sides');
    const moneyA = await moneyOf(a.personId);
    const moneyB = await moneyOf(b.personId);
    expect(moneyA.coverage).toBe('covered');
    const rows = moneyA.periods[0]?.groups.flatMap((g) => g.rows) ?? [];
    expect(rows.map((r) => r.channel)).toEqual([
      'direct',
      'earmarked_through',
      'ie_support',
      'ie_oppose',
    ]);
    expect(placeholders(moneyA, a)).toEqual(placeholders(moneyB, b));
  });

  it('both pointers on the office page are the same object', async () => {
    const { office } = await race();
    const detail = OfficeDetailSchema.parse(
      await (await testApp.request.get(`/v1/offices/${office.id}`)).json(),
    );
    const pointers = detail.candidates.map((c) => c.fundingPointer);
    expect(pointers).toEqual([{ cycle: 2026 }, { cycle: 2026 }]);
    const page = CandidacyViewPageSchema.parse(
      await (await testApp.request.get(`/v1/offices/${office.id}/candidates`)).json(),
    );
    expect(page.items.map((item) => item.fundingPointer)).toEqual(pointers);
  });

  it('a race pending for one is pending for both', async () => {
    const { sides, office } = await race();
    const [a, b] = sides;
    if (a === undefined || b === undefined) throw new Error('two sides');
    await testApp.deps.db.execute(
      sql`update money_person_cycles set coverage = 'race_pending' where id = ${b.cycleId}::uuid`,
    );
    const moneyA = await moneyOf(a.personId);
    const moneyB = await moneyOf(b.personId);
    expect(moneyA.coverage).toBe('race_pending');
    expect(moneyA.periods[0]?.groups).toEqual([]);
    expect(placeholders(moneyA, a)).toEqual(placeholders(moneyB, b));
    const detail = OfficeDetailSchema.parse(
      await (await testApp.request.get(`/v1/offices/${office.id}`)).json(),
    );
    expect(detail.candidates.map((c) => c.fundingPointer)).toEqual([
      { cycle: null },
      { cycle: null },
    ]);
  });

  it('no line names a party', async () => {
    const { sides } = await race();
    for (const side of sides) {
      const money = await moneyOf(side.personId);
      const text = JSON.stringify(money).toLowerCase();
      expect(text).not.toContain('democratic');
      expect(text).not.toContain('republican');
      expect(keysOf(money).has('party')).toBe(false);
    }
  });
});

// TEST-money-equal, topic lines in a race (INV-76, CTL-112): each side's giving committee is listed
// on one topic, the topic lines are published and the House body is listed, so both candidates'
// Record sections carry a topic line for the same topic.

describe('TEST-money-equal, topic lines', () => {
  const ISSUE = FIXTURE_RECORD_ISSUE_ID;

  /** The race, with each side's committee placed on ISSUE and the topic lines published. */
  async function topicRace() {
    const db = testApp.deps.db;
    const built = await race();
    await insertRecordBody(db, {
      congress: 'us-house',
      stage: 'listed',
      listedOn: '2026-06-01',
      asOf: '2026-11-01',
    });
    await insertIssueFamily(db, { issueId: ISSUE, issueTopicName: 'Fixture topic' });
    for (const side of built.sides) {
      const placement = await insertEntityTopicLink(db, {
        entity: { id: side.giver.id, sourceKey: side.giver.sourceKey },
        issueId: ISSUE,
        status: 'listed',
      });
      side.tokens.push([placement.sourceKey, '<placement>'], [side.giver.sourceKey, '<giver key>']);
      await db.execute(
        sql`update money_person_cycles set candidate_ids_checked = true where id = ${side.cycleId}::uuid`,
      );
    }
    await db.execute(sql`update money_scopes set topic_lines_live = true where scope = 'federal'`);
    await turnRecordSwitches(db, testApp.deps.clock, {
      records: true,
      topicLines: true,
      funding: true,
    });
    resetRecordContextCache();
    return built;
  }

  async function topicsOf(side: Side): Promise<RecordTopic[]> {
    const record = PersonRecordSchema.parse(
      await okBody(await testApp.request.get(`/v1/people/${side.personId}/record`)),
    );
    return record.topics;
  }

  function topicOf(topics: readonly RecordTopic[]): RecordTopic {
    const topic = topics.find((each) => each.issueId === ISSUE);
    if (topic === undefined) {
      throw new Error('no topic line on the fixture issue');
    }
    return topic;
  }

  it('both candidates get the same topic line kind, templates and positions', async () => {
    const { sides } = await topicRace();
    const [a, b] = sides;
    if (a === undefined || b === undefined) throw new Error('two sides');
    const topicsA = await topicsOf(a);
    const topicsB = await topicsOf(b);
    const lineA = topicOf(topicsA).moneyLine;
    expect(lineA.status).toBe('names');
    expect(lineA.committees).toHaveLength(1);
    expect(placeholders(topicsA, a)).toEqual(placeholders(topicsB, b));
  });

  it('a race pending for one is pending on both topic lines', async () => {
    const { sides } = await topicRace();
    const [a, b] = sides;
    if (a === undefined || b === undefined) throw new Error('two sides');
    await testApp.deps.db.execute(
      sql`update money_person_cycles set coverage = 'race_pending' where id = ${b.cycleId}::uuid`,
    );
    const topicsA = await topicsOf(a);
    const topicsB = await topicsOf(b);
    expect(topicOf(topicsA).moneyLine.status).toBe('race_pending');
    expect(topicOf(topicsB).moneyLine.status).toBe('race_pending');
    expect(placeholders(topicsA, a)).toEqual(placeholders(topicsB, b));
  });

  it('no topic line names a party', async () => {
    const { sides } = await topicRace();
    for (const side of sides) {
      const topics = await topicsOf(side);
      const text = JSON.stringify(topics).toLowerCase();
      expect(text).not.toContain('democratic');
      expect(text).not.toContain('republican');
      expect(keysOf(topics).has('party')).toBe(false);
    }
  });
});

describe('TEST-money-equal, a state race', () => {
  let m: M16FundingFixture;

  beforeEach(async () => {
    m = await insertM16FundingFixture(testApp.deps.db);
    resetRecordContextCache();
  });

  /** The ZZ candidate's Funding, built with the fixture agency so the summary and links print. */
  async function stateMoneyOf(person: FixturePerson): Promise<PersonMoney> {
    resetRecordContextCache();
    const record = await resolveRecordContext(testApp.deps, testApp.deps.clock.now());
    const built = await buildPersonMoney(
      testApp.deps.db,
      { ...record, log: testApp.deps.logger },
      person.id,
      {},
      { credits: m.credits },
    );
    if (built === 'not_found') {
      throw new Error('not found');
    }
    return PersonMoneySchema.parse(built);
  }

  function stateSide(person: FixturePerson, letter: 'A' | 'B', reports: [number, number]): Side {
    return {
      personId: person.id,
      cycleId: '',
      giver: m.zzGuild,
      tokens: [
        [`Fixture Candidate ${letter}`, '<name>'],
        [`Fixture ZZ Campaign ${letter}`, '<campaign>'],
        [`FIXTURE-ZZ-${letter}`, '<filer>'],
        [person.id, '<person id>'],
        [person.key, '<person key>'],
        [person.slug, '<slug>'],
        [`fixture-report/${String(reports[0])}`, '<report one>'],
        [`fixture-report/${String(reports[1])}`, '<report two>'],
      ],
    };
  }

  it('both filed candidates of a covered state race get the same Funding section kind', async () => {
    const a = await stateMoneyOf(m.race.candidateA);
    const b = await stateMoneyOf(m.race.candidateB);
    expect(a.scope).toBe('ZZ');
    expect(a.coverage).toBe('covered');
    expect(a.stateSummary?.template).toBe('money.state_summary');
    const rows = a.periods[0]?.groups.flatMap((g) => g.rows) ?? [];
    expect(rows.map((r) => r.line.template)).toEqual(['money.state_row', 'money.state_row']);
    expect(placeholders(a, stateSide(m.race.candidateA, 'A', [1, 2]))).toEqual(
      placeholders(b, stateSide(m.race.candidateB, 'B', [3, 4])),
    );
  });

  it('a state race pending for one is pending for both', async () => {
    await testApp.deps.db.execute(
      sql`update money_person_cycles set coverage = 'race_pending'
          where person_id = ${m.race.candidateB.id}::uuid and scope = 'ZZ'`,
    );
    for (const person of [m.race.candidateA, m.race.candidateB]) {
      const money = await stateMoneyOf(person);
      expect(money.coverage).toBe('race_pending');
      expect(money.coverageLine).toEqual({ template: 'money.race_pending', values: {} });
      expect(money.stateSummary).toBeNull();
    }
  });

  it('both state candidates get the same office pointer', async () => {
    const detail = OfficeDetailSchema.parse(
      await (await testApp.request.get(`/v1/offices/${m.zzOfficeId}`)).json(),
    );
    const pointers = detail.candidates.map((c) => c.fundingPointer);
    expect(pointers).toEqual([{ cycle: 2024 }, { cycle: 2024 }]);
  });
});
