import type { Db } from '@citizenrun/db';
import type { DonorEntityRow } from '@citizenrun/db/records';
import {
  insertCandidacy,
  insertDonorEntity,
  insertElection,
  insertEntityTopicLink,
  insertMoneyReceipt,
  insertIssueFamily,
  insertJurisdiction,
  insertMoneyFiler,
  insertMoneyScope,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertPersonQuote,
  insertPersonReply,
  insertRecordBody,
  insertRecordBodyMember,
  insertRecordHold,
} from '@citizenrun/db/testing';
import type { EntityRef, PersonRef } from '@citizenrun/db/testing';
import {
  ISSUE_IDS,
  OfficeDetailSchema,
  PersonDetailSchema,
  PersonRecordSchema,
  newId,
} from '@citizenrun/shared';
import type { PersonRecord, TopicMoneyLine } from '@citizenrun/shared';
import { topicLineToRendered } from '@citizenrun/shared/funding';
import { topicLineKey } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  earlyInMinute,
  keysOf,
  okBody,
  viewerAuth,
} from '../../services/funding/testing/routes.ts';
import {
  insertCandidateLink,
  insertCoveredCycle,
  insertDirect,
  insertEarmarked,
  insertFundedPerson,
  insertGiver,
  insertOfficial,
} from '../../services/funding/testing/worked-examples.ts';
import type {
  CampaignFixture,
  FixtureCommittee,
} from '../../services/funding/testing/worked-examples.ts';
import { resetRecordContextCache, resolveRecordContext } from '../../services/records/context.ts';
import { insertM16FundingFixture } from '../../services/funding/testing/m16-funding-fixture.ts';
import type { M16FundingFixture } from '../../services/funding/testing/m16-funding-fixture.ts';
import { resolveRecordTarget } from '../../services/records/targets.ts';
import { turnRecordSwitches } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestAuth } from '../../testing/request.ts';

// TEST-topic-lines, the API half: L-money-topic-line through E-REC-01. The rows are rebuilt from
// the proposal's worked examples with no individual named; every FEC committee id (C990000nn),
// candidate id (H9ZZ000nn) and date is a fixture value.

const ISSUE_A = ISSUE_IDS[0];
const ISSUE_B = ISSUE_IDS[1];
const ISSUE_C = ISSUE_IDS[2];
const ISSUE_D = ISSUE_IDS[3];
const THROUGH = '2026-09-30';

const NORPAC: FixtureCommittee = { fecId: 'C99000021', name: 'NORPAC', type: 'Q' };
const AIPAC_PAC: FixtureCommittee = { fecId: 'C99000022', name: 'AIPAC PAC', type: 'Q' };
const JSTREETPAC: FixtureCommittee = { fecId: 'C99000023', name: 'JStreetPAC', type: 'Q' };

type World = {
  norpac: DonorEntityRow;
  aipac: DonorEntityRow;
  jstreet: DonorEntityRow;
  placements: { norpacA: string; aipacA: string };
};

let testApp: TestApp;
let db: Db;
let w: World;
let campaigns = 0;

function issue(id: string | undefined): string {
  if (id === undefined) {
    throw new Error('too few issues');
  }
  return id;
}

function ref(entity: DonorEntityRow): EntityRef {
  return { id: entity.id, sourceKey: entity.sourceKey, fecCommitteeId: entity.fecCommitteeId };
}

/** A reconciled 2026 filer row of a committee, read through `through`. */
async function filer(
  entity: DonorEntityRow,
  status = 'reconciled',
  through: string | null = THROUGH,
) {
  await insertMoneyFiler(db, {
    entity: ref(entity),
    line23Status: status,
    line23SummaryThrough: through,
    ...(status === 'reconciled' || status === 'unreconciled'
      ? { itemisedFrom: 'raw', rawFilings: [] }
      : {}),
    ...(status === 'complete' || status === 'lagging' || status === 'over_itemised'
      ? { itemisedFrom: 'bulk' }
      : {}),
    ...(status === 'no_report' ? {} : { line23SummaryCents: 100_000_000 }),
  });
}

/** A committee's listed placement on an issue; returns its key. */
async function listed(entity: DonorEntityRow, issueId: string, status = 'listed'): Promise<string> {
  const link = await insertEntityTopicLink(db, {
    entity: { id: entity.id, sourceKey: entity.sourceKey },
    issueId,
    status,
  });
  return link.sourceKey;
}

/** A fresh campaign committee for a fixture person. */
function campaign(name: string): CampaignFixture {
  campaigns += 1;
  const n = String(30 + campaigns).padStart(2, '0');
  return { fecId: `C990000${n}`, name, candidateId: `H9ZZ000${n}`, group: 'house' };
}

/** A sitting House member with a covered 2026 period whose candidate ids were checked. */
async function member(name: string, slug: string, checked = true) {
  return insertFundedPerson(db, {
    name,
    slug,
    campaign: campaign(`${name} Committee`),
    cycle: { candidateIdsChecked: checked },
  });
}

async function on(): Promise<void> {
  await turnRecordSwitches(db, testApp.deps.clock, {
    records: true,
    funding: true,
    topicLines: true,
  });
  resetRecordContextCache();
}

async function record(personId: string): Promise<PersonRecord> {
  return PersonRecordSchema.parse(
    await okBody(await testApp.request.get(`/v1/people/${personId}/record`)),
  );
}

function lineOf(body: PersonRecord, issueId: string): TopicMoneyLine {
  const topic = body.topics.find((item) => item.issueId === issueId);
  if (topic === undefined) {
    throw new Error(`no topic ${issueId}`);
  }
  return topic.moneyLine;
}

function statuses(body: PersonRecord): string[] {
  return body.topics.map((topic) => topic.moneyLine.status);
}

beforeEach(async () => {
  resetRecordContextCache();
  campaigns = 0;
  testApp = await createTestApp();
  earlyInMinute(testApp);
  db = testApp.deps.db;
  await insertMoneyScope(db, {
    topicLinesLive: true,
    cycles: [2024, 2026],
    currentCycle: 2026,
    periods: [
      { cycle: 2024, summary_through: '2024-12-31', spending_through: '2024-12-31' },
      { cycle: 2026, summary_through: THROUGH, spending_through: '2026-10-14' },
    ],
  });
  await insertRecordBody(db, {
    congress: 'us-house',
    stage: 'listed',
    listedOn: '2026-06-01',
    asOf: '2026-11-01',
  });
  for (const id of [ISSUE_A, ISSUE_B, ISSUE_C, ISSUE_D]) {
    await insertIssueFamily(db, { issueId: issue(id), issueTopicName: `Fixture ${issue(id)}` });
  }
  const norpac = await insertGiver(db, NORPAC);
  const aipac = await insertGiver(db, AIPAC_PAC);
  const jstreet = await insertGiver(db, JSTREETPAC);
  for (const giver of [norpac, aipac, jstreet]) {
    await filer(giver);
  }
  w = {
    norpac,
    aipac,
    jstreet,
    placements: {
      norpacA: await listed(norpac, issue(ISSUE_A)),
      aipacA: await listed(aipac, issue(ISSUE_A)),
    },
  };
  await listed(jstreet, issue(ISSUE_B));
});

/** Josh Gottheimer: AIPAC PAC's own contribution and contributions earmarked through NORPAC. */
async function gottheimer(checked = true) {
  const person = await member('Josh Gottheimer', 'josh-gottheimer', checked);
  const direct = await insertDirect(db, w.aipac, person.link.fecCommitteeId ?? '', 1_000_000);
  await insertEarmarked(db, w.norpac, person.link.fecCommitteeId ?? '', 2_824_000, null, {
    files: [9_900_003],
  });
  return { ...person, direct };
}

describe('topic lines (TEST-topic-lines)', () => {
  it('the Gottheimer fixture names "NORPAC, AIPAC PAC" in FEC id order', async () => {
    const g = await gottheimer();
    await on();
    const body = await record(g.person.id);
    const topicLine = lineOf(body, issue(ISSUE_A));
    expect(topicLine).toEqual({
      status: 'names',
      committees: [
        { key: w.norpac.sourceKey, name: 'NORPAC' },
        { key: w.aipac.sourceKey, name: 'AIPAC PAC' },
      ],
      window: { fromCycle: 2026, toCycle: 2026 },
      through: null,
      checked: null,
      unchecked: null,
      uncheckedCommittees: [],
    });
    expect(topicLineToRendered(topicLine, 'Josh Gottheimer')?.line.values).toMatchObject({
      names: 'NORPAC, AIPAC PAC',
    });
    const topic = body.topics.find((item) => item.issueId === issue(ISSUE_A));
    expect(topic?.reportTarget).toEqual({
      targetType: 'topic_line',
      targetKey: `${g.person.sourceKey}|${issue(ISSUE_A)}`,
    });
  });

  it('the Tlaib fixture prints none with 14 checked through 2026-09-30 and 4 unchecked named in FEC id order', async () => {
    const issueId = issue(ISSUE_C);
    const checkedStatuses = ['reconciled', 'complete', 'no_report'] as const;
    for (let n = 0; n < 14; n += 1) {
      const status = checkedStatuses[n % checkedStatuses.length] ?? 'reconciled';
      const committee = await insertGiver(db, {
        fecId: `C99001${String(n).padStart(3, '0')}`,
        name: `Fixture checked ${String(n)}`,
        type: 'Q',
      });
      // The earliest coverage end among the checked committees is the line's date.
      await filer(
        committee,
        status,
        status === 'no_report' ? null : n === 3 ? THROUGH : '2026-10-14',
      );
      await listed(committee, issueId);
    }
    // Four committees that could not be checked, inserted out of FEC id order.
    const unchecked: Array<[string, string]> = [
      ['C99002004', 'unreconciled'],
      ['C99002001', 'lagging'],
      ['C99002003', 'over_itemised'],
      ['C99002002', 'unreconciled'],
    ];
    for (const [fecId, status] of unchecked) {
      const committee = await insertGiver(db, {
        fecId,
        name: `Fixture unchecked ${fecId}`,
        type: 'Q',
      });
      await filer(committee, status, '2026-06-30');
      await listed(committee, issueId);
    }
    const tlaib = await member('Rashida Tlaib', 'rashida-tlaib');
    await on();
    const topicLine = lineOf(await record(tlaib.person.id), issueId);
    expect(topicLine.status).toBe('none');
    expect(topicLine.checked).toBe(14);
    expect(topicLine.unchecked).toBe(4);
    expect(topicLine.through).toBe(THROUGH);
    expect(topicLine.committees).toEqual([]);
    expect(topicLine.uncheckedCommittees.map((committee) => committee.name)).toEqual([
      'Fixture unchecked C99002001',
      'Fixture unchecked C99002002',
      'Fixture unchecked C99002003',
      'Fixture unchecked C99002004',
    ]);
  });

  it('a small-group row from a listed committee names it', async () => {
    const person = await member('Fixture Small', 'fixture-small');
    await insertEarmarked(db, w.aipac, person.link.fecCommitteeId ?? '', null, null, {
      small: true,
    });
    await on();
    const topicLine = lineOf(await record(person.person.id), issue(ISSUE_A));
    expect(topicLine.status).toBe('names');
    expect(topicLine.committees.map((committee) => committee.name)).toEqual(['AIPAC PAC']);
  });

  it("a held placement removes the committee from every person's line and leaves its Funding rows", async () => {
    const g = await gottheimer();
    const small = await member('Fixture Small', 'fixture-small');
    await insertEarmarked(db, w.aipac, small.link.fecCommitteeId ?? '', null, null, {
      small: true,
    });
    await on();
    await insertRecordHold(db, {
      targetType: 'entity_topic_link',
      targetKey: w.placements.aipacA,
      targetId: w.aipac.id,
      issueId: issue(ISSUE_A),
    });
    const gLine = lineOf(await record(g.person.id), issue(ISSUE_A));
    expect(gLine.committees.map((committee) => committee.name)).toEqual(['NORPAC']);
    const smallLine = lineOf(await record(small.person.id), issue(ISSUE_A));
    expect(smallLine.status).toBe('none');
    expect(smallLine.checked).toBe(1);
    // E-FND-01 still lists AIPAC PAC's row.
    const money = await okBody(await testApp.request.get(`/v1/people/${g.person.id}/money`));
    expect(JSON.stringify(money)).toContain(g.direct.sourceKey);
  });

  it('a held finance link turns every topic line under review', async () => {
    const g = await gottheimer();
    await on();
    await insertRecordHold(db, {
      targetType: 'finance_link',
      targetKey: g.link.sourceKey,
      targetId: g.link.id,
      personId: g.person.id,
    });
    const body = await record(g.person.id);
    expect(body.topics.length).toBeGreaterThan(0);
    expect(new Set(statuses(body))).toEqual(new Set(['under_review']));
  });

  it('two filed candidates in one covered race both get a names or none line, or both race_pending', async () => {
    const office = await insertOffice(db, { officeTypeId: 'us-house' });
    const election = await insertElection(db, { officeId: office.id });
    const candidates = [];
    for (const [name, slug] of [
      ['Fixture Candidate One', 'fixture-candidate-one'],
      ['Fixture Candidate Two', 'fixture-candidate-two'],
    ] as const) {
      const c = await insertFundedPerson(db, {
        name,
        slug,
        officeId: office.id,
        holder: false,
        campaign: campaign(`${name} Committee`),
        cycle: {
          role: 'candidate',
          electionId: election.id,
          officeId: office.id,
          candidateIdsChecked: true,
        },
      });
      await insertCandidacy(db, { personId: c.person.id, electionId: election.id });
      candidates.push(c);
    }
    const [first, second] = candidates;
    if (first === undefined || second === undefined) {
      throw new Error('no candidates');
    }
    await insertDirect(db, w.aipac, first.link.fecCommitteeId ?? '', 500_000);
    await on();
    const lines = async () => [
      lineOf(await record(first.person.id), issue(ISSUE_A)).status,
      lineOf(await record(second.person.id), issue(ISSUE_A)).status,
    ];
    expect(await lines()).toEqual(['names', 'none']);
    await db.execute(
      sql`update money_person_cycles set coverage = 'race_pending' where id = ${first.cycle.id}::uuid`,
    );
    expect(await lines()).toEqual(['race_pending', 'race_pending']);
  });

  it('a campaign that files no report by law has no line, never a none line', async () => {
    const person = await member('Fixture Exempt', 'fixture-exempt');
    await on();
    const status = async () => lineOf(await record(person.person.id), issue(ISSUE_A)).status;
    expect(await status()).toBe('none');
    await db.execute(
      sql`update money_person_cycles set coverage = 'no_report', no_report_reason = 'office_exempt',
                 no_report_url = 'https://law.example.test/exempt'
          where id = ${person.cycle.id}::uuid`,
    );
    expect(await status()).toBe('not_live');
  });

  it('unchecked candidate ids read under review and log funding.ids_unchecked', async () => {
    const g = await gottheimer(false);
    await on();
    const body = await record(g.person.id);
    expect(new Set(statuses(body))).toEqual(new Set(['under_review']));
    const logged = testApp.logs.filter((line) => line.parsed['event'] === 'funding.ids_unchecked');
    expect(logged).toHaveLength(1);
    expect(logged[0]?.parsed['level']).toBe('error');
    expect(logged[0]?.parsed['personKey']).toBe(g.person.sourceKey);
  });

  it('a window period not loaded is window_gap', async () => {
    const g = await gottheimer();
    await insertCoveredCycle(db, g.ref, {
      cycle: 2022,
      windowFirstCycle: 2022,
      candidateIdsChecked: true,
      through: '2022-12-31',
    });
    await on();
    expect(new Set(statuses(await record(g.person.id)))).toEqual(new Set(['window_gap']));
  });

  it('no campaign link in a period is no_link', async () => {
    const official = await insertOfficial(db, 'Fixture Nolink', 'fixture-nolink');
    await insertOfficeholder(db, { personId: official.person.id, officeId: official.officeId });
    await insertCandidateLink(db, official.ref, 'H9ZZ00099');
    await insertCoveredCycle(db, official.ref, { candidateIdsChecked: true });
    await on();
    expect(new Set(statuses(await record(official.person.id)))).toEqual(new Set(['no_link']));
  });

  it('all topics or none', async () => {
    const g = await gottheimer();
    await insertPersonQuote(db, {
      person: { id: g.person.id, sourceKey: g.person.sourceKey },
      issueId: issue(ISSUE_A),
    });
    await on();
    const live = await record(g.person.id);
    // Every issue with a listed committee is a topic with a line.
    expect(live.topics.map((topic) => topic.issueId).sort()).toEqual(
      [issue(ISSUE_A), issue(ISSUE_B)].sort(),
    );
    expect(statuses(live).every((status) => status === 'names' || status === 'none')).toBe(true);
    await db.execute(sql`update money_scopes set topic_lines_live = false where scope = 'federal'`);
    resetRecordContextCache();
    const off = await record(g.person.id);
    expect(off.topics.map((topic) => topic.issueId)).toEqual([issue(ISSUE_A)]);
    expect(statuses(off)).toEqual(['not_live']);
  });

  it('funding off makes every line not_live', async () => {
    const g = await gottheimer();
    await insertPersonQuote(db, {
      person: { id: g.person.id, sourceKey: g.person.sourceKey },
      issueId: issue(ISSUE_A),
    });
    await on();
    await turnRecordSwitches(db, testApp.deps.clock, { funding: false });
    resetRecordContextCache();
    const body = await record(g.person.id);
    expect(statuses(body)).toEqual(['not_live']);
    expect(body.topics[0]?.reportTarget).toBeNull();
  });

  it('a topic line has no amount, count or median', async () => {
    const g = await gottheimer();
    await on();
    const body = await record(g.person.id);
    for (const topic of body.topics) {
      const keys = [...keysOf(topic.moneyLine)];
      expect(keys.filter((key) => key.endsWith('Cents'))).toEqual([]);
      expect(keys).not.toContain('count');
      expect(keys).not.toContain('median');
      expect(keys).not.toContain('amount');
    }
  });

  it('a queued or rejected link names no committee', async () => {
    const g = await gottheimer();
    await listed(w.aipac, issue(ISSUE_D), 'queued');
    await listed(w.norpac, issue(ISSUE_D), 'rejected');
    await on();
    const body = await record(g.person.id);
    expect(body.topics.map((topic) => topic.issueId)).not.toContain(issue(ISSUE_D));
    for (const topic of body.topics) {
      if (topic.issueId !== issue(ISSUE_A)) {
        expect(topic.moneyLine.committees).toEqual([]);
      }
    }
  });

  it('a state official gets not_live lines', async () => {
    const wa = await insertJurisdiction(db, { state: 'WA' });
    await insertRecordBody(db, {
      tier: 'state',
      scope: 'WA',
      state: 'WA',
      officeTypeIds: ['state-house'],
      sourceKey: 'wa-house',
      stage: 'listed',
      listedOn: '2026-06-01',
      asOf: '2026-11-01',
    });
    const office = await insertOffice(db, { jurisdictionId: wa.id, officeTypeId: 'state-house' });
    const official = await insertPerson(db);
    await insertOfficeholder(db, { personId: official.id, officeId: office.id });
    const officialRef: PersonRef = { id: official.id, sourceKey: official.sourceKey };
    await insertPersonQuote(db, { person: officialRef, issueId: issue(ISSUE_A) });
    await on();
    const body = await record(official.id);
    expect(body.topics.map((topic) => topic.issueId)).toEqual([issue(ISSUE_A)]);
    expect(statuses(body)).toEqual(['not_live']);
  });
});

describe('topic lines of a state official (TEST-topic-lines, INV-78)', () => {
  let m: M16FundingFixture;

  beforeEach(async () => {
    m = await insertM16FundingFixture(db);
  });

  async function liveState(scope: string, live = true): Promise<void> {
    await db.execute(
      sql`update money_scopes set topic_lines_live = ${live},
            topics_matched_on = ${live ? '2026-11-01' : null}
          where scope = ${scope}`,
    );
    resetRecordContextCache();
  }

  async function listState(entity: DonorEntityRow, issueId: string): Promise<void> {
    await insertEntityTopicLink(db, {
      entity: { id: entity.id, sourceKey: entity.sourceKey },
      issueId,
      status: 'listed',
    });
  }

  function refOf(p: { id: string; key: string }): PersonRef {
    return { id: p.id, sourceKey: p.key };
  }

  it("a state official's lines are not live while the state scope is not", async () => {
    await insertPersonQuote(db, { person: refOf(m.waLegislator), issueId: issue(ISSUE_A) });
    await on();
    const body = await record(m.waLegislator.id);
    expect(body.topics.length).toBeGreaterThan(0);
    expect(new Set(statuses(body))).toEqual(new Set(['not_live']));
  });

  it('a live fixture state scope gives every topic with a listed state donor a line', async () => {
    await listState(m.zzGuild, issue(ISSUE_C));
    await listState(m.zzGuild, issue(ISSUE_D));
    await db.execute(sql`delete from money_receipts where source_key = ${m.keys.zzGuildB}`);
    await liveState('ZZ');
    await on();
    const a = await record(m.race.candidateA.id);
    const b = await record(m.race.candidateB.id);
    for (const issueId of [issue(ISSUE_C), issue(ISSUE_D)]) {
      expect(lineOf(a, issueId)).toMatchObject({
        status: 'names',
        committees: [{ key: 'state:ZZ:fixture-zz-guild', name: 'Fixture ZZ Guild' }],
        window: { fromCycle: 2024, toCycle: 2024 },
      });
      expect(lineOf(b, issueId)).toMatchObject({
        status: 'none',
        committees: [],
        checked: 1,
        unchecked: 0,
        through: '2024-12-31',
      });
    }
    // The federal placements are not this scope's givers.
    expect(a.topics.map((t) => t.issueId).sort()).toEqual([issue(ISSUE_C), issue(ISSUE_D)].sort());
  });

  it('a state spending row never names a donor', async () => {
    const spender = await insertDonorEntity(db, {
      sourceKey: 'state:ZZ:fixture-zz-spender',
      kind: 'organisation',
      entityType: 'state_donor',
      scope: 'ZZ',
      fecCommitteeId: null,
      nameAsFiled: 'FIXTURE ZZ SPENDER',
    });
    await insertMoneyReceipt(db, {
      entity: { id: spender.id, sourceKey: spender.sourceKey, fecCommitteeId: null },
      sourceKey: 'ZZ:2024:FIXTURE-ZZ-A:state:ZZ:fixture-zz-spender:state_ie:support',
      scope: 'ZZ',
      cycle: 2024,
      channel: 'state_ie',
      committeeId: null,
      recipientCommitteeId: null,
      stateFilerId: 'FIXTURE-ZZ-A',
      recipientKind: null,
      position: 'support',
      electionYear: 2024,
      amountNetCents: 900_000,
      grossCents: 900_000,
      count: null,
      countKind: 'none',
      builtFrom: 'state_file',
      sourceFiles: null,
      sourceUrl: 'https://cf.example.test/fixture-report/9',
    });
    await listState(spender, issue(ISSUE_C));
    await liveState('ZZ');
    await on();
    const line = lineOf(await record(m.race.candidateA.id), issue(ISSUE_C));
    expect(line.status).toBe('none');
    expect(JSON.stringify(line)).not.toContain('FIXTURE ZZ SPENDER');
  });

  it('all topics or none on a state scope', async () => {
    await listState(m.zzGuild, issue(ISSUE_C));
    await listState(m.zzBuilders, issue(ISSUE_D));
    await insertPersonQuote(db, { person: refOf(m.race.candidateA), issueId: issue(ISSUE_C) });
    await liveState('ZZ');
    await on();
    const live = await record(m.race.candidateA.id);
    expect(live.topics.map((t) => t.issueId).sort()).toEqual(
      [issue(ISSUE_C), issue(ISSUE_D)].sort(),
    );
    expect(statuses(live).every((status) => status === 'names' || status === 'none')).toBe(true);
    await liveState('ZZ', false);
    const off = await record(m.race.candidateA.id);
    expect(off.topics.map((t) => t.issueId)).toEqual([issue(ISSUE_C)]);
    expect(statuses(off)).toEqual(['not_live']);
  });

  it('a state official with federal person-cycles uses the federal scope', async () => {
    await insertCoveredCycle(db, refOf(m.waLegislator), { candidateIdsChecked: true });
    await on();
    const body = await record(m.waLegislator.id);
    // The federal scope is live in this file; the WA scope is not.
    expect(body.topics.map((t) => t.issueId).sort()).toEqual(
      [issue(ISSUE_A), issue(ISSUE_B)].sort(),
    );
    expect(statuses(body)).not.toContain('not_live');
  });

  it('a state official with no state person-cycle gets not-live lines', async () => {
    const official = await insertPerson(db);
    await insertOfficeholder(db, { personId: official.id, officeId: m.waOfficeId });
    const officialRef: PersonRef = { id: official.id, sourceKey: official.sourceKey };
    await insertPersonQuote(db, { person: officialRef, issueId: issue(ISSUE_A) });
    await liveState('WA');
    await on();
    const body = await record(official.id);
    expect(body.topics.map((topic) => topic.issueId)).toEqual([issue(ISSUE_A)]);
    expect(statuses(body)).toEqual(['not_live']);
  });

  it('two members of one body shown off differ by the earlier votes alone', async () => {
    const issueId = issue(ISSUE_A);
    const senator = await member('Fixture Former Senator', 'fixture-former-senator');
    const colleague = await member('Fixture Colleague', 'fixture-colleague');
    const senate = await insertRecordBody(db, {
      stage: 'listed',
      listedOn: '2026-06-01',
      asOf: '2026-11-01',
    });
    await db.execute(
      sql`insert into record_scope_rules (scope, lists, directions)
          values (${senate.scope}, 'on', 'off')
          on conflict (scope) do update set lists = 'on', directions = 'off'`,
    );
    await insertRecordBodyMember(db, {
      body: { id: senate.id, sourceKey: senate.sourceKey },
      person: senator.ref,
      firstDay: '2019-01-14',
      lastDay: '2022-12-31',
      isCurrent: false,
    });
    await db.execute(
      sql`insert into state_rules (state, candidate_tools)
          select distinct state, true from offices where state is not null
          on conflict (state) do update set candidate_tools = true`,
    );
    const owners = new Map<string, TestAuth>();
    for (const [index, person] of [senator, colleague].entries()) {
      await insertDirect(db, w.aipac, person.link.fecCommitteeId ?? '', 1_000_000);
      await insertPersonQuote(db, { person: person.ref, issueId, pageDate: '2026-02-01' });
      const viewer = await viewerAuth(testApp);
      owners.set(person.person.id, viewer.auth);
      await db.execute(
        sql`update people set claimed_by = ${viewer.userId}::uuid
            where id = ${person.person.id}::uuid`,
      );
      await insertPersonReply(db, { person: person.ref, issueId, authorId: viewer.userId });
      await db.execute(
        sql`insert into executive_actions (
              id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
              title, action_date, action_text, source_url, checked_at)
            values (${newId()}::uuid, ${`exec:US:executive_order:9400${String(index)}`},
              'executive_order', 'US', ${person.officeId}::uuid, ${person.person.id}::uuid,
              'term_dates', false, 'Fixture act', '2025-02-01', 'Fixture words',
              'https://fixture.example.gov/actions/', '2026-12-01T12:00:00Z')`,
      );
    }
    await on();
    const read = (id: string, path: string) => testApp.request.get(`/v1/people/${id}${path}`);
    const reply = (id: string) => {
      const auth = owners.get(id);
      return testApp.request.put(`/v1/people/${id}/replies/${issueId}`, {
        body: { text: 'Fixture reply.' },
        ...(auth === undefined ? {} : { auth }),
      });
    };
    const topicLine = (person: PersonRef) =>
      resolveRecordContext(testApp.deps, testApp.deps.clock.now()).then((ctx) =>
        resolveRecordTarget(db, ctx, {
          targetType: 'topic_line',
          targetKey: topicLineKey(person.sourceKey, issueId),
        }),
      );
    // While the House shows, both have every part.
    for (const { person, ref: key } of [senator, colleague]) {
      const body = await record(person.id);
      const topic = body.topics.find((item) => item.issueId === issueId);
      expect(topic?.ownWords).not.toBeNull();
      expect(topic?.reply).not.toBeNull();
      expect(topic?.moneyLine.status).toBe('names');
      expect(body.executive?.total).toBe(1);
      expect((await read(person.id, '/quotes')).status).toBe(200);
      expect((await reply(person.id)).status).toBe(200);
      expect((await topicLine(key))?.shows).toBe(true);
    }
    // The House is shown off; its scope's lists stay on.
    await db.execute(sql`update record_bodies set stage = 'off' where source_key = 'us-house'`);
    const body = await record(senator.person.id);
    expect(body.coverage).toBe('prior_office_only');
    expect(body.bodies.map((item) => [item.bodyKey, item.relation])).toEqual([
      [senate.sourceKey, 'prior_office'],
    ]);
    expect(body.topics).toEqual([]);
    expect(body.executive).toBeNull();
    expect((await read(colleague.person.id, '/record')).status).toBe(404);
    const details = [];
    for (const { person, ref: key } of [senator, colleague]) {
      expect((await read(person.id, '/quotes')).status).toBe(404);
      expect((await reply(person.id)).status).toBe(404);
      expect((await topicLine(key))?.shows).toBe(false);
      details.push(PersonDetailSchema.parse(await (await read(person.id, '')).json()));
    }
    expect(details.map((detail) => detail.positions)).toEqual([null, null]);
    // The colleague's votes are on file and not shown: nothing is said of them.
    expect(details.map((detail) => detail.trackRecord.votes.status)).toEqual(['known', 'off']);
  });

  it('a former member and a rival in one uncovered race get the same kinds of lines', async () => {
    const former = await member('Fixture Former Member', 'fixture-former-member');
    const rival = await member('Fixture Rival', 'fixture-rival');
    for (const person of [former, rival]) {
      await insertDirect(db, w.aipac, person.link.fecCommitteeId ?? '', 1_000_000);
      await insertPersonQuote(db, {
        person: person.ref,
        issueId: issue(ISSUE_A),
        pageDate: '2026-02-01',
      });
    }
    await on();
    // In their House seats both have own words and a topic line that names a committee.
    for (const person of [former, rival]) {
      const topic = (await record(person.person.id)).topics.find(
        (item) => item.issueId === issue(ISSUE_A),
      );
      expect(topic?.ownWords).not.toBeNull();
      expect(topic?.moneyLine.status).toBe('names');
    }
    // Both leave and run for mayor; only one has an ended membership on file.
    await db.execute(sql`update officeholders set until = '2026-01-03'`);
    const [house] = await db.execute<{ id: string; source_key: string }>(
      sql`select id, source_key from record_bodies`,
      'objects',
    );
    await insertRecordBodyMember(db, {
      body: { id: house?.id ?? '', sourceKey: house?.source_key ?? '' },
      person: former.ref,
      firstDay: '2023-01-03',
      lastDay: '2026-01-03',
      isCurrent: false,
    });
    const office = await insertOffice(db, { officeTypeId: 'mayor' });
    const election = await insertElection(db, { officeId: office.id });
    for (const person of [former, rival]) {
      await insertCandidacy(db, { personId: person.person.id, electionId: election.id });
    }
    // The former member's Record is the earlier votes alone: no topic by own words or by money.
    const body = await record(former.person.id);
    expect(body.bodies.map((item) => item.relation)).toEqual(['prior_office']);
    expect(body.topics).toEqual([]);
    expect(body.executive).toBeNull();
    const rivalRecord = await testApp.request.get(`/v1/people/${rival.person.id}/record`);
    expect(rivalRecord.status).toBe(404);
    for (const person of [former, rival]) {
      const base = `/v1/people/${person.person.id}`;
      expect((await testApp.request.get(`${base}/quotes`)).status).toBe(404);
      const response = await testApp.request.get(base);
      expect(response.status).toBe(200);
      const detail = PersonDetailSchema.parse(await response.json());
      expect(detail.positions).toBeNull();
    }
    const page = OfficeDetailSchema.parse(
      await okBody(await testApp.request.get(`/v1/offices/${office.id}`)),
    );
    expect(page.candidates.map((item) => item.positions)).toEqual([null, null]);
    expect(page.candidates.map((item) => item.recordPointer)).toEqual([null, null]);
    // The one thing that differs is the votes themselves, in the same shape for both.
    const votes = new Map(page.candidates.map((item) => [item.person.id, item.trackRecord.votes]));
    expect(votes.get(former.person.id)).toMatchObject({
      status: 'known',
      bodies: [{ relation: 'prior_office', years: { from: 2023, to: 2026 } }],
    });
    expect(votes.get(rival.person.id)).toEqual({ status: 'not_known', bodies: [] });
  });
});
