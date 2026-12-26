import type { Db } from '@citizenrun/db';
import { personLabelledVotes } from '@citizenrun/db/records';
import {
  insertDonorEntity,
  insertEntityLink,
  insertFinanceFilerLink,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertEntityTopicLink,
  insertPerson,
  insertPositionClaim,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import type { EntityRef, PersonRef } from '@citizenrun/db/testing';
import { FEC_HOSTS, fundingNoneKey, hostAllowed, topicLineKey } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  resolveItemUrl,
  resolveMoneyTarget,
  resolveRecordTarget,
  resolveTarget,
} from './targets.ts';
import { listPersonQuotes } from './quotes.ts';
import { resolveRecordSection } from './section-gate.ts';
import { insertRecordFixture } from './testing/record-fixture.ts';
import { insertM16FundingFixture } from '../funding/testing/m16-funding-fixture.ts';
import { turnFundingOn } from '../funding/testing/worked-examples.ts';
import { earlyInMinute, expectEnvelope } from '../funding/testing/routes.ts';
import { signIn } from '../../testing/auth.ts';
import { insertUser } from '@citizenrun/db/testing';
import { PersonMoneySchema } from '@citizenrun/shared';
import type { RecordFixture } from './testing/record-fixture.ts';

/** The record fields a money target carries empty. */
const NO_RECORD_FIELDS = {
  issueId: null,
  measureId: null,
  measureKey: null,
  measureSlug: null,
  measureIdentifier: null,
  bodyId: null,
  evidenceMeasureKeys: [],
  clockBodyId: null,
};

const ORIGIN = 'https://app.example.test';
const ON: RecordContext = {
  switches: { fundingOn: true, recordsOn: false, topicLinesOn: false },
  scopeRules: new Map(),
  moneyScopes: new Map([['federal', { loadedCycles: [2024, 2026], topicLinesLive: false }]]),
};
const OFF: RecordContext = {
  ...ON,
  switches: { fundingOn: false, recordsOn: false, topicLinesOn: false },
};
const SHA = 'a'.repeat(64);
/** A committee with a page: rule M's independent spending in 2026. */
const MAJOR = {
  isMajor: true,
  majorChannel: 'independent',
  majorCycle: 2026,
  majorAmountCents: 100000000,
} as const;

let testApp: TestApp;
let db: Db;

beforeEach(async () => {
  testApp = await createTestApp();
  db = testApp.deps.db;
});

let committeeSeq = 0;

/** A reviewed campaign committee link of a person in 2026, keyed by its committee id. */
async function campaignLink(person: PersonRef, committeeId?: string) {
  committeeSeq += 1;
  const id = committeeId ?? `C9999987${String(committeeSeq % 10)}`;
  return insertFinanceFilerLink(db, {
    person,
    filerKind: 'fec_committee',
    fecCommitteeId: id,
    committeeName: 'FIXTURE CAMPAIGN',
    fecCommitteeType: 'H',
    fecDesignation: 'P',
    linkKind: 'campaign',
    sourceKey: `${person.sourceKey}|${id}|2026`,
  });
}

/** A 2026 independent expenditure for the candidate by `entity`. */
async function spendingRow(entity: EntityRef, candidateId: string) {
  return insertMoneyReceipt(db, {
    entity,
    channel: 'ie_support',
    candidateId,
    recipientCommitteeId: null,
    recipientKind: null,
    election: 'general',
    electionYear: 2026,
    count: null,
    countKind: 'none',
    builtFrom: 'ie_file',
    sourceKey: `fec:2026:${candidateId}:${entity.fecCommitteeId ?? ''}:ie_support:general`,
  });
}

async function resolve(targetType: string, targetKey: string, ctx: RecordContext = ON) {
  return resolveMoneyTarget(db, ctx, { targetType, targetKey });
}

describe('resolveMoneyTarget', () => {
  it('resolves a money row to the people its recipient committee links to', async () => {
    const person = await insertPerson(db);
    const link = await campaignLink(person);
    const giver = await insertDonorEntity(db);
    const row = await insertMoneyReceipt(db, {
      entity: giver,
      recipientCommitteeId: link.fecCommitteeId,
    });
    expect(await resolve('money_row', row.sourceKey)).toEqual({
      ...NO_RECORD_FIELDS,
      targetType: 'money_row',
      targetKey: row.sourceKey,
      targetId: row.id,
      personId: person.id,
      personIds: [person.id],
      personSlug: person.slug,
      entityId: giver.id,
      committeeFecId: giver.fecCommitteeId,
      cycle: 2026,
      exists: true,
      shows: true,
      allowedHosts: [...FEC_HOSTS],
      clockPersonIds: [person.id],
      itemUrl: `/c/${person.slug}/funding?row=${encodeURIComponent(row.sourceKey)}`,
    });
  });

  it('reaches a spending row through its candidate, never a recipient', async () => {
    const person = await insertPerson(db);
    const link = await insertFinanceFilerLink(db, { person });
    const spender = await insertDonorEntity(db);
    const row = await spendingRow(spender, link.fecCandidateId ?? '');
    const resolved = await resolve('money_row', row.sourceKey);
    expect(resolved).toMatchObject({ exists: true, shows: true, personIds: [person.id] });
  });

  it('a joint fundraising row sits on both participants and names no single person', async () => {
    const first = await insertPerson(db, { sourceKey: 'fixture:joint:a' });
    const second = await insertPerson(db, { sourceKey: 'fixture:joint:b' });
    await campaignLink(second, 'C99999860');
    await campaignLink(first, 'C99999860');
    const row = await insertMoneyReceipt(db, { recipientCommitteeId: 'C99999860' });
    const resolved = await resolve('money_row', row.sourceKey);
    expect(resolved).toMatchObject({
      personIds: [first.id, second.id],
      personId: null,
      personSlug: first.slug,
      clockPersonIds: [first.id, second.id],
      shows: true,
    });
  });

  it('a row no link reaches does not show', async () => {
    const person = await insertPerson(db);
    // A link of another period does not reach a 2026 row.
    await insertFinanceFilerLink(db, {
      person,
      cycle: 2024,
      filerKind: 'fec_committee',
      fecCommitteeId: 'C99999861',
      committeeName: 'FIXTURE CAMPAIGN',
      fecCommitteeType: 'H',
      fecDesignation: 'P',
      linkKind: 'campaign',
      sourceKey: `${person.sourceKey}|C99999861|2024`,
    });
    const row = await insertMoneyReceipt(db, { recipientCommitteeId: 'C99999861' });
    expect(await resolve('money_row', row.sourceKey)).toMatchObject({
      exists: true,
      shows: false,
      personIds: [],
      personId: null,
      personSlug: null,
      itemUrl: null,
    });
  });

  it('a withdrawn row does not show and a held one does', async () => {
    const person = await insertPerson(db);
    const link = await campaignLink(person);
    const giver = await insertDonorEntity(db);
    const held = await insertMoneyReceipt(db, {
      entity: giver,
      recipientCommitteeId: link.fecCommitteeId,
      channel: 'direct',
    });
    await insertRecordHold(db, { targetKey: held.sourceKey, targetId: held.id });
    expect((await resolve('money_row', held.sourceKey))?.shows).toBe(true);

    await insertRecordOverride(db, { targetKey: held.sourceKey, targetId: held.id });
    expect((await resolve('money_row', held.sourceKey))?.shows).toBe(false);
  });

  it("a platform's rows and a row whose every link is withdrawn do not show", async () => {
    const person = await insertPerson(db);
    const link = await campaignLink(person);
    const platform = await insertDonorEntity(db);
    const row = await insertMoneyReceipt(db, {
      entity: platform,
      recipientCommitteeId: link.fecCommitteeId,
    });
    expect((await resolve('money_row', row.sourceKey))?.shows).toBe(true);
    await insertRecordOverride(db, {
      targetType: 'entity_platform',
      targetKey: platform.sourceKey,
      targetId: platform.id,
      action: 'set_platform',
      value: { target_type: 'entity_platform', action: 'set_platform' },
    });
    expect((await resolve('money_row', row.sourceKey))?.shows).toBe(false);

    const other = await insertMoneyReceipt(db, { recipientCommitteeId: link.fecCommitteeId });
    expect((await resolve('money_row', other.sourceKey))?.shows).toBe(true);
    await insertRecordOverride(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: person.id,
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    expect((await resolve('money_row', other.sourceKey))?.shows).toBe(false);
  });

  it('resolves a fact to its committee, its hosts and the people it spends on', async () => {
    const committee = await insertDonorEntity(db, MAJOR);
    const other = await insertDonorEntity(db);
    const fact = await insertEntityLink(db, { from: committee, to: other });
    const candidate = await insertPerson(db);
    const candidateLink = await insertFinanceFilerLink(db, { person: candidate });
    await insertMoneyScope(db);
    await spendingRow(committee, candidateLink.fecCandidateId ?? '');
    expect(await resolve('entity_link', fact.sourceKey)).toEqual({
      ...NO_RECORD_FIELDS,
      targetType: 'entity_link',
      targetKey: fact.sourceKey,
      targetId: fact.id,
      personId: null,
      personIds: [],
      personSlug: null,
      entityId: committee.id,
      committeeFecId: committee.fecCommitteeId,
      cycle: null,
      exists: true,
      shows: true,
      allowedHosts: [...FEC_HOSTS],
      clockPersonIds: [candidate.id],
      itemUrl: `/committees/${committee.fecCommitteeId ?? ''}?fact=${encodeURIComponent(fact.sourceKey)}`,
    });
  });

  it('a fact of a committee without a page does not show', async () => {
    const fact = await insertEntityLink(db);
    expect(await resolve('entity_link', fact.sourceKey)).toMatchObject({
      exists: true,
      shows: false,
    });
    const retired = await insertDonorEntity(db, { ...MAJOR, retiredAt: new Date() });
    const retiredFact = await insertEntityLink(db, { from: retired });
    expect((await resolve('entity_link', retiredFact.sourceKey))?.shows).toBe(false);
  });

  it('a withdrawn fact does not show', async () => {
    const committee = await insertDonorEntity(db, MAJOR);
    const fact = await insertEntityLink(db, { from: committee });
    await insertRecordOverride(db, {
      targetType: 'entity_link',
      targetKey: fact.sourceKey,
      targetId: fact.id,
      value: { target_type: 'entity_link', action: 'withdraw' },
    });
    expect((await resolve('entity_link', fact.sourceKey))?.shows).toBe(false);
  });

  it("a committee's own quote hosts are allowed for its facts", async () => {
    const committee = await insertDonorEntity(db, MAJOR);
    const other = await insertDonorEntity(db);
    await insertEntityLink(db, {
      from: committee,
      to: other,
      linkType: 'own_words',
      quote: 'Fixture quote',
      quoteUrl: 'https://WWW.Committee.example.test/about',
      quoteReadOn: '2026-10-01',
      savedCopySha256: SHA,
    });
    const fact = await insertEntityLink(db, { from: committee });
    const resolved = await resolve('entity_link', fact.sourceKey);
    expect(resolved?.allowedHosts).toEqual([...FEC_HOSTS, 'www.committee.example.test']);
    const platform = await resolve('entity_platform', committee.sourceKey);
    expect(platform?.allowedHosts).toEqual([...FEC_HOSTS, 'www.committee.example.test']);
  });

  it('resolves a committee platform status', async () => {
    const committee = await insertDonorEntity(db, MAJOR);
    expect(await resolve('entity_platform', committee.sourceKey)).toMatchObject({
      targetId: committee.id,
      entityId: committee.id,
      committeeFecId: committee.fecCommitteeId,
      exists: true,
      shows: true,
      personIds: [],
      clockPersonIds: [],
      itemUrl: `/committees/${committee.fecCommitteeId ?? ''}?platform=1`,
    });
    const noPage = await insertDonorEntity(db);
    expect((await resolve('entity_platform', noPage.sourceKey))?.shows).toBe(false);
  });

  it('resolves a finance link to its person', async () => {
    const person = await insertPerson(db);
    const link = await insertFinanceFilerLink(db, { person });
    expect(await resolve('finance_link', link.sourceKey)).toEqual({
      ...NO_RECORD_FIELDS,
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: person.id,
      personIds: [person.id],
      personSlug: person.slug,
      entityId: null,
      committeeFecId: null,
      cycle: 2026,
      exists: true,
      shows: true,
      allowedHosts: [...FEC_HOSTS],
      clockPersonIds: [person.id],
      itemUrl: `/c/${person.slug}/funding?link=${encodeURIComponent(link.sourceKey)}`,
    });
    await insertRecordOverride(db, {
      targetType: 'finance_link',
      targetKey: link.sourceKey,
      targetId: link.id,
      personId: person.id,
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    expect((await resolve('finance_link', link.sourceKey))?.shows).toBe(false);
  });

  it('resolves a none line of a covered period', async () => {
    const person = await insertPerson(db);
    await insertMoneyPersonCycle(db, { person, coverage: 'covered' });
    const key = `${person.sourceKey}|federal|2026|ie_none`;
    expect(await resolve('funding_none', key)).toEqual({
      ...NO_RECORD_FIELDS,
      targetType: 'funding_none',
      targetKey: key,
      targetId: null,
      personId: person.id,
      personIds: [person.id],
      personSlug: person.slug,
      entityId: null,
      committeeFecId: null,
      cycle: 2026,
      exists: true,
      shows: true,
      allowedHosts: [...FEC_HOSTS],
      clockPersonIds: [person.id],
      itemUrl: `/c/${person.slug}/funding?none=ie_none&cycle=2026`,
    });
    expect(
      (await resolve('funding_none', `${person.sourceKey}|federal|2024|ie_none`))?.exists,
    ).toBe(false);
    expect((await resolve('funding_none', `${person.sourceKey}|NC|2026|ie_none`))?.exists).toBe(
      false,
    );
  });

  it('a none line of an uncovered period does not show', async () => {
    const person = await insertPerson(db);
    await insertMoneyPersonCycle(db, { person, coverage: 'window_gap' });
    expect(
      await resolve('funding_none', `${person.sourceKey}|federal|2026|no_committee_money`),
    ).toMatchObject({ exists: true, shows: false });
  });

  it('everything is hidden with the switch off', async () => {
    const person = await insertPerson(db);
    const link = await campaignLink(person);
    const row = await insertMoneyReceipt(db, { recipientCommitteeId: link.fecCommitteeId });
    const committee = await insertDonorEntity(db, MAJOR);
    const fact = await insertEntityLink(db, { from: committee });
    await insertMoneyPersonCycle(db, { person, coverage: 'covered' });
    const targets: Array<[string, string]> = [
      ['money_row', row.sourceKey],
      ['finance_link', link.sourceKey],
      ['entity_link', fact.sourceKey],
      ['entity_platform', committee.sourceKey],
      ['funding_none', `${person.sourceKey}|federal|2026|ie_none`],
    ];
    const unloaded: RecordContext = { ...ON, moneyScopes: new Map() };
    for (const [targetType, targetKey] of targets) {
      expect((await resolve(targetType, targetKey, ON))?.shows).toBe(true);
      const off = await resolve(targetType, targetKey, OFF);
      expect(off).toMatchObject({ exists: true, shows: false });
      expect((await resolve(targetType, targetKey, unloaded))?.shows).toBe(false);
    }
  });

  it('a key that does not parse or names nothing does not exist', async () => {
    for (const targetType of [
      'money_row',
      'finance_link',
      'entity_link',
      'entity_platform',
      'funding_none',
    ]) {
      expect(await resolve(targetType, 'not a key')).toMatchObject({
        exists: false,
        shows: false,
        targetId: null,
        personIds: [],
        itemUrl: null,
      });
    }
    expect((await resolve('money_row', 'fec:2026:C99999801:C99999901:direct'))?.exists).toBe(false);
  });

  it('a record target is not a money target', async () => {
    expect(await resolve('member_vote', 'x')).toBeNull();
    expect(await resolve('topic_line', 'x')).toBeNull();
  });
});

describe('resolveItemUrl', () => {
  it('resolves the item link of a row on its person', async () => {
    const person = await insertPerson(db);
    const link = await campaignLink(person);
    const row = await insertMoneyReceipt(db, { recipientCommitteeId: link.fecCommitteeId });
    const resolved = await resolveItemUrl(
      db,
      ON,
      `${ORIGIN}/c/${person.slug}/funding?row=${encodeURIComponent(row.sourceKey)}`,
      ORIGIN,
    );
    expect(resolved?.targetId).toBe(row.id);
    const factOwner = await insertDonorEntity(db, MAJOR);
    const fact = await insertEntityLink(db, { from: factOwner });
    const factUrl = `${ORIGIN}/committees/${factOwner.fecCommitteeId ?? ''}?fact=${encodeURIComponent(fact.sourceKey)}`;
    expect((await resolveItemUrl(db, ON, factUrl, ORIGIN))?.targetId).toBe(fact.id);
  });

  it("an item link of another person's row resolves to nothing", async () => {
    const owner = await insertPerson(db);
    const stranger = await insertPerson(db);
    const link = await campaignLink(owner);
    const row = await insertMoneyReceipt(db, { recipientCommitteeId: link.fecCommitteeId });
    expect(
      await resolveItemUrl(
        db,
        ON,
        `${ORIGIN}/c/${stranger.slug}/funding?row=${encodeURIComponent(row.sourceKey)}`,
        ORIGIN,
      ),
    ).toBeNull();
    expect(
      await resolveItemUrl(
        db,
        ON,
        `${ORIGIN}/c/${stranger.slug}/funding?link=${encodeURIComponent(link.sourceKey)}`,
        ORIGIN,
      ),
    ).toBeNull();
    const committee = await insertDonorEntity(db, MAJOR);
    const otherCommittee = await insertDonorEntity(db, MAJOR);
    const fact = await insertEntityLink(db, { from: committee });
    expect(
      await resolveItemUrl(
        db,
        ON,
        `${ORIGIN}/committees/${otherCommittee.fecCommitteeId ?? ''}?fact=${encodeURIComponent(fact.sourceKey)}`,
        ORIGIN,
      ),
    ).toBeNull();
  });

  it('an item link of a none line builds its key', async () => {
    const person = await insertPerson(db);
    await insertMoneyPersonCycle(db, { person, coverage: 'covered' });
    const resolved = await resolveItemUrl(
      db,
      ON,
      `${ORIGIN}/c/${person.slug}/funding?none=no_committee_money&cycle=2026`,
      ORIGIN,
    );
    expect(resolved).toMatchObject({
      targetType: 'funding_none',
      targetKey: `${person.sourceKey}|federal|2026|no_committee_money`,
      personId: person.id,
      shows: true,
    });
  });

  it('a merged person resolves to the survivor', async () => {
    const survivor = await insertPerson(db);
    const merged = await insertPerson(db, { mergedInto: survivor.id });
    await insertMoneyPersonCycle(db, { person: survivor, coverage: 'covered' });
    const resolved = await resolveItemUrl(
      db,
      ON,
      `${ORIGIN}/c/${merged.slug}/funding?none=ie_none&cycle=2026`,
      ORIGIN,
    );
    expect(resolved?.personId).toBe(survivor.id);
  });

  it('an item link from another origin resolves to nothing', async () => {
    const committee = await insertDonorEntity(db, MAJOR);
    const path = `/committees/${committee.fecCommitteeId ?? ''}?platform=1`;
    expect((await resolveItemUrl(db, ON, `${ORIGIN}${path}`, ORIGIN))?.entityId).toBe(committee.id);
    expect(
      await resolveItemUrl(db, ON, `https://app.example.test.evil.test${path}`, ORIGIN),
    ).toBeNull();
    expect(await resolveItemUrl(db, ON, `http://app.example.test${path}`, ORIGIN)).toBeNull();
    expect(
      await resolveItemUrl(
        db,
        ON,
        `${ORIGIN}/c/no-such-person/funding?none=ie_none&cycle=2026`,
        ORIGIN,
      ),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------------
// The record targets, on the shared record fixture.

const RECORD_ON: RecordContext = {
  switches: { fundingOn: true, recordsOn: true, topicLinesOn: true },
  scopeRules: new Map([['US', { lists: 'on', directions: 'on' }]]),
  moneyScopes: new Map([['federal', { loadedCycles: [2026], topicLinesLive: true }]]),
};
const HOUSE_HOSTS = ['clerk.house.gov', 'www.congress.gov', 'www.govinfo.gov'];

describe('resolveRecordTarget', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(db);
  });

  function measure(index: number) {
    const found = f.measures[index];
    if (found === undefined) {
      throw new Error('no such fixture measure');
    }
    return found;
  }

  async function idOf(table: 'roll_calls' | 'position_claims' | 'person_quotes', key: string) {
    const [row] = await db.execute<{ id: string }>(
      sql`select id from ${sql.identifier(table)} where source_key = ${key}`,
      'objects',
    );
    return row?.id ?? null;
  }

  function record(targetType: string, targetKey: string, ctx: RecordContext = RECORD_ON) {
    return resolveRecordTarget(db, ctx, { targetType, targetKey });
  }

  it('resolves a member vote to its roll call, voter, measure and body', async () => {
    const m0 = measure(0);
    const key = `${m0.rollCallKey}|${f.member.key}`;
    expect(await record('member_vote', key)).toEqual({
      targetType: 'member_vote',
      targetKey: key,
      targetId: await idOf('roll_calls', m0.rollCallKey),
      personId: f.member.id,
      personIds: [f.member.id],
      personSlug: f.member.slug,
      entityId: null,
      committeeFecId: null,
      cycle: null,
      exists: true,
      shows: true,
      allowedHosts: HOUSE_HOSTS,
      clockPersonIds: [f.member.id],
      itemUrl: `/c/${f.member.slug}/record/${f.issueId}?vote=${encodeURIComponent(m0.rollCallKey)}`,
      issueId: f.issueId,
      measureId: m0.id,
      measureKey: m0.key,
      measureSlug: m0.slug,
      measureIdentifier: expect.stringMatching(/^H\.R\. \d+$/),
      bodyId: f.bodyId,
      evidenceMeasureKeys: [],
      clockBodyId: null,
    });
    // Worked out from the result, the vote is under no topic: its page is the one of all votes.
    const basis = async (value: string | null) => {
      await db.execute(
        sql`update roll_calls set vote_basis = ${value} where source_key = ${m0.rollCallKey}`,
      );
    };
    await basis('tally_derived');
    expect(await record('member_vote', `${m0.rollCallKey}|${f.member.key}`)).toMatchObject({
      shows: true,
      itemUrl: `/c/${f.member.slug}/record/votes?vote=${encodeURIComponent(m0.rollCallKey)}`,
    });
    await basis(null);
    // A vote the person did not cast does not exist. A title-only measure's vote is under no topic:
    // it shows among all votes, and only while its measure has a title of its own.
    expect((await record('member_vote', `${measure(6).rollCallKey}|${f.member.key}`))?.exists).toBe(
      false,
    );
    const [titleRollCall] = await db.execute<{ source_key: string }>(
      sql`select rc.source_key from roll_calls rc join measures m on m.id = rc.measure_id
          where m.source_key = ${f.titleOnlyMeasureKey}`,
      'objects',
    );
    const rollCallKey = titleRollCall?.source_key ?? '';
    const titleKey = `${rollCallKey}|${f.member.key}`;
    const allVotes = `/c/${f.member.slug}/record/votes?vote=${encodeURIComponent(rollCallKey)}`;
    expect(await record('member_vote', titleKey)).toMatchObject({
      exists: true,
      shows: true,
      itemUrl: allVotes,
    });
    expect((await resolveItemUrl(db, RECORD_ON, `${ORIGIN}${allVotes}`, ORIGIN))?.targetKey).toBe(
      titleKey,
    );
    await db.execute(
      sql`update measures set title = identifier where source_key = ${f.titleOnlyMeasureKey}`,
    );
    expect(await record('member_vote', titleKey)).toMatchObject({ exists: true, shows: false });
  });

  it('resolves a measure label to its measure, body hosts and body clock', async () => {
    const m0 = measure(0);
    const resolved = await record('measure_label', m0.key);
    expect(resolved).toMatchObject({
      targetType: 'measure_label',
      targetKey: m0.key,
      targetId: m0.id,
      personId: null,
      personIds: [],
      exists: true,
      shows: true,
      allowedHosts: HOUSE_HOSTS,
      clockPersonIds: [],
      itemUrl: `/measures/${m0.slug}?label=1`,
      issueId: f.issueId,
      measureId: m0.id,
      measureKey: m0.key,
      measureSlug: m0.slug,
      bodyId: f.bodyId,
      clockBodyId: f.bodyId,
    });
    await db.execute(sql`update measures set retired_at = now() where id = ${m0.id}::uuid`);
    expect((await record('measure_label', m0.key))?.exists).toBe(false);
  });

  it('resolves a claim to its person, issue and evidence measures', async () => {
    const resolved = await record('claim', f.claimKeys.member);
    const advancing = f.measures.slice(0, 6).map((m) => m.key);
    expect(resolved).toMatchObject({
      targetType: 'claim',
      targetId: await idOf('position_claims', f.claimKeys.member),
      personId: f.member.id,
      personIds: [f.member.id],
      exists: true,
      shows: true,
      allowedHosts: HOUSE_HOSTS,
      clockPersonIds: [f.member.id],
      issueId: f.issueId,
      bodyId: f.bodyId,
      measureId: null,
      itemUrl: `/c/${f.member.slug}/record/${f.issueId}?family=${encodeURIComponent(f.familyKey)}&body=us-house`,
    });
    expect([...(resolved?.evidenceMeasureKeys ?? [])].sort()).toEqual([...advancing].sort());
    // A claim shows only on a directed body.
    const listed: RecordContext = {
      ...RECORD_ON,
      scopeRules: new Map([['US', { lists: 'on', directions: 'off' }]]),
    };
    expect((await record('claim', f.claimKeys.member, listed))?.shows).toBe(false);
  });

  it("resolves a quote to its person and the hosts of the person's pages", async () => {
    await db.execute(
      sql`update people set website = 'https://www.Member-Site.example.test/about'
          where id = ${f.member.id}::uuid`,
    );
    expect(await record('person_quote', f.quoteKey)).toMatchObject({
      targetType: 'person_quote',
      targetId: await idOf('person_quotes', f.quoteKey),
      personId: f.member.id,
      issueId: f.issueId,
      exists: true,
      shows: true,
      allowedHosts: ['www.member-site.example.test', 'fixture.example.test'],
      clockPersonIds: [f.member.id],
      itemUrl: `/c/${f.member.slug}/record/${f.issueId}?quote=${encodeURIComponent(f.quoteKey)}`,
    });
  });

  it("resolves a topic line to the person's line on the issue", async () => {
    const key = topicLineKey(f.member.key, f.issueId);
    // A person whose lines read no money scope (no person-cycle) has no line to report.
    expect(await record('topic_line', key)).toMatchObject({ exists: true, shows: false });
    await insertMoneyPersonCycle(db, {
      person: { id: f.member.id, sourceKey: f.member.key },
      coverage: 'covered',
    });
    expect(await record('topic_line', key)).toMatchObject({
      targetType: 'topic_line',
      targetId: null,
      personId: f.member.id,
      issueId: f.issueId,
      exists: true,
      shows: true,
      allowedHosts: [...FEC_HOSTS],
      clockPersonIds: [f.member.id],
      itemUrl: `/c/${f.member.slug}/record/${f.issueId}?topicLine=1`,
    });
    const linesOff: RecordContext = {
      ...RECORD_ON,
      switches: { fundingOn: true, recordsOn: true, topicLinesOn: false },
    };
    expect(await record('topic_line', key, linesOff)).toMatchObject({ exists: true, shows: false });
    expect((await record('topic_line', `${f.member.key}|no-such-issue`))?.exists).toBe(false);
  });

  it("resolves a placement to its committee, the committee's pages and its spending clock", async () => {
    const committee = await insertDonorEntity(db, MAJOR);
    await insertEntityTopicLink(db, {
      entity: committee,
      issueId: f.issueId,
      basis: 'own_statement',
      term: null,
      quote: 'Fixture own words',
      quoteUrl: 'https://committee.example.test/about',
      quoteReadOn: '2026-10-01',
      savedCopySha256: SHA,
    });
    const key = `${committee.sourceKey}|${f.issueId}`;
    expect(await record('entity_topic_link', key)).toMatchObject({
      targetType: 'entity_topic_link',
      entityId: committee.id,
      committeeFecId: committee.fecCommitteeId,
      issueId: f.issueId,
      personId: null,
      exists: true,
      shows: true,
      allowedHosts: [...FEC_HOSTS, 'committee.example.test'],
      clockPersonIds: [],
      itemUrl: `/committees/${committee.fecCommitteeId ?? ''}?topic=${f.issueId}`,
    });
  });

  it('a vote on a body shown off does not show', async () => {
    const key = `${measure(0).rollCallKey}|${f.member.key}`;
    const off: RecordContext = {
      ...RECORD_ON,
      scopeRules: new Map([['US', { lists: 'off', directions: 'on' }]]),
    };
    expect(await record('member_vote', key, off)).toMatchObject({ exists: true, shows: false });
    await db.execute(sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`);
    expect(await record('member_vote', key)).toMatchObject({ exists: true, shows: false });
    expect(await record('measure_label', measure(0).key)).toMatchObject({
      exists: true,
      shows: false,
    });
  });

  it('a withdrawn quote does not show and a held one does', async () => {
    const quoteId = await idOf('person_quotes', f.quoteKey);
    await insertRecordHold(db, {
      targetType: 'person_quote',
      targetKey: f.quoteKey,
      targetId: quoteId,
      personId: f.member.id,
    });
    expect((await record('person_quote', f.quoteKey))?.shows).toBe(true);
    await insertRecordOverride(db, {
      targetType: 'person_quote',
      targetKey: f.quoteKey,
      targetId: quoteId,
      personId: f.member.id,
      value: { target_type: 'person_quote', action: 'withdraw' },
    });
    expect(await record('person_quote', f.quoteKey)).toMatchObject({ exists: true, shows: false });
  });

  it('of a person whose Record is an earlier office alone a vote shows and a quote does not', async () => {
    const key = `${measure(0).rollCallKey}|${f.member.key}`;
    await db.execute(
      sql`update officeholders set until = '2026-01-03' where person_id = ${f.member.id}::uuid`,
    );
    expect(await record('member_vote', key)).toMatchObject({ exists: true, shows: false });
    expect(await record('person_quote', f.quoteKey)).toMatchObject({ exists: true, shows: false });
    await db.execute(
      sql`update record_body_members set is_current = false, last_day = '2026-01-03'
          where person_id = ${f.member.id}::uuid`,
    );
    expect(await record('member_vote', key)).toMatchObject({ exists: true, shows: true });
    expect(await record('person_quote', f.quoteKey)).toMatchObject({ exists: true, shows: false });
  });

  it('of an ended membership a vote shows on exactly the days the Record lists it', async () => {
    const key = `${measure(0).rollCallKey}|${f.member.key}`;
    await db.execute(
      sql`update officeholders set until = '2026-01-03' where person_id = ${f.member.id}::uuid`,
    );
    await db.execute(
      sql`update record_body_members set is_current = false, first_day = '2025-01-03',
                                         last_day = '2026-01-03'
          where person_id = ${f.member.id}::uuid`,
    );
    const shown: [string, boolean][] = [];
    for (const day of ['2025-01-02', '2025-01-03', '2025-07-01', '2026-01-03', '2026-01-04']) {
      await db.execute(
        sql`update roll_calls set vote_date = ${day}::date
            where source_key = ${measure(0).rollCallKey}`,
      );
      const listed = await personLabelledVotes(db, {
        personId: f.member.id,
        bodyIds: [f.bodyId],
        issueId: null,
      });
      const target = await record('member_vote', key);
      expect(target?.exists).toBe(true);
      expect(target?.shows, day).toBe(
        listed.some((vote) => vote.rollCallKey === measure(0).rollCallKey),
      );
      shown.push([day, target?.shows ?? false]);
    }
    expect(shown).toEqual([
      ['2025-01-02', false],
      ['2025-01-03', true],
      ['2025-07-01', true],
      ['2026-01-03', true],
      ['2026-01-04', false],
    ]);
  });

  it("a quote shows only while the Record lists it, not while its person's body is off", async () => {
    const listed = () =>
      listPersonQuotes(db, RECORD_ON, {
        personId: f.member.id,
        issueId: null,
        cursor: null,
        limit: 10,
      });
    expect(await listed()).toMatchObject({ items: [{ reportTarget: { targetKey: f.quoteKey } }] });
    expect(await record('person_quote', f.quoteKey)).toMatchObject({ exists: true, shows: true });
    await db.execute(sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`);
    expect(await resolveRecordSection(db, RECORD_ON, f.member.id)).toBe('not_found');
    expect(await listed()).toBe('not_found');
    expect(await record('person_quote', f.quoteKey)).toMatchObject({ exists: true, shows: false });
  });

  it('a placement while the lists are not published does not show', async () => {
    const committee = await insertDonorEntity(db, MAJOR);
    await insertEntityTopicLink(db, { entity: committee, issueId: f.issueId });
    const key = `${committee.sourceKey}|${f.issueId}`;
    const unpublished: RecordContext = {
      ...RECORD_ON,
      moneyScopes: new Map([['federal', { loadedCycles: [2026], topicLinesLive: false }]]),
    };
    expect(await record('entity_topic_link', key, unpublished)).toMatchObject({
      exists: true,
      shows: false,
    });
    expect((await record('entity_topic_link', key))?.shows).toBe(true);
  });

  it('records off shows no record target and a money type is not a record target', async () => {
    const off: RecordContext = {
      ...RECORD_ON,
      switches: { fundingOn: true, recordsOn: false, topicLinesOn: true },
    };
    expect((await record('measure_label', measure(0).key, off))?.shows).toBe(false);
    expect((await record('claim', f.claimKeys.member, off))?.shows).toBe(false);
    expect((await record('person_quote', f.quoteKey, off))?.shows).toBe(false);
    expect(await record('money_row', 'x')).toBeNull();
    expect(
      (await resolveTarget(db, RECORD_ON, { targetType: 'claim', targetKey: 'x' }))?.exists,
    ).toBe(false);
    expect(
      await resolveTarget(db, RECORD_ON, { targetType: 'nothing', targetKey: 'x' }),
    ).toBeNull();
  });

  it('an item link of a vote builds the member vote key from the slug', async () => {
    const m0 = measure(0);
    const url = `${ORIGIN}/c/${f.member.slug}/record/${f.issueId}?vote=${encodeURIComponent(m0.rollCallKey)}`;
    const resolved = await resolveItemUrl(db, RECORD_ON, url, ORIGIN);
    expect(resolved?.targetType).toBe('member_vote');
    expect(resolved?.targetKey).toBe(`${m0.rollCallKey}|${f.member.key}`);
    const label = await resolveItemUrl(
      db,
      RECORD_ON,
      `${ORIGIN}/measures/${m0.slug}?label=1`,
      ORIGIN,
    );
    expect(label?.targetKey).toBe(m0.key);
    const line = await resolveItemUrl(
      db,
      RECORD_ON,
      `${ORIGIN}/c/${f.member.slug}/record/${f.issueId}?topicLine=1`,
      ORIGIN,
    );
    expect(line?.targetKey).toBe(topicLineKey(f.member.key, f.issueId));
  });

  it('a sponsorship claim shows in a current body and not in an earlier one', async () => {
    const [family] = await db.execute<{ id: string }>(
      sql`select id from issue_families where source_key = ${f.familyKey}`,
      'objects',
    );
    const sponsored = await insertPositionClaim(db, {
      person: { id: f.member.id, sourceKey: f.member.key },
      body: { id: f.bodyId, sourceKey: 'us-house' },
      family: { id: family?.id ?? '', sourceKey: f.familyKey, issueId: f.issueId },
      kind: 'sponsorship',
    });
    expect((await record('claim', sponsored.sourceKey))?.shows).toBe(true);
    await db.execute(
      sql`update officeholders set until = '2026-01-03' where person_id = ${f.member.id}::uuid`,
    );
    await db.execute(
      sql`update record_body_members set is_current = false, last_day = '2026-01-03'
          where person_id = ${f.member.id}::uuid`,
    );
    expect(await record('claim', sponsored.sourceKey)).toMatchObject({
      exists: true,
      shows: false,
    });
    expect((await record('claim', f.claimKeys.member))?.shows).toBe(true);
  });

  it('an item link of a claim finds the votes claim, then the sponsorship claim', async () => {
    const path = `/record/${f.issueId}?family=${encodeURIComponent(f.familyKey)}&body=us-house`;
    const votes = await resolveItemUrl(
      db,
      RECORD_ON,
      `${ORIGIN}/c/${f.member.slug}${path}`,
      ORIGIN,
    );
    expect(votes?.targetKey).toBe(f.claimKeys.member);
    const [family] = await db.execute<{ id: string }>(
      sql`select id from issue_families where source_key = ${f.familyKey}`,
      'objects',
    );
    const sponsored = await insertPositionClaim(db, {
      person: { id: f.candidate.id, sourceKey: f.candidate.key },
      body: { id: f.bodyId, sourceKey: 'us-house' },
      family: { id: family?.id ?? '', sourceKey: f.familyKey, issueId: f.issueId },
      kind: 'sponsorship',
    });
    const candidate = await resolveItemUrl(
      db,
      RECORD_ON,
      `${ORIGIN}/c/${f.candidate.slug}${path}`,
      ORIGIN,
    );
    expect(candidate?.targetKey).toBe(sponsored.sourceKey);
    expect(candidate?.exists).toBe(true);
  });

  it("an item link of another person's quote resolves to nothing", async () => {
    const own = `${ORIGIN}/c/${f.member.slug}/record/${f.issueId}?quote=${encodeURIComponent(f.quoteKey)}`;
    expect((await resolveItemUrl(db, RECORD_ON, own, ORIGIN))?.targetKey).toBe(f.quoteKey);
    const other = `${ORIGIN}/c/${f.other.slug}/record/${f.issueId}?quote=${encodeURIComponent(f.quoteKey)}`;
    expect(await resolveItemUrl(db, RECORD_ON, other, ORIGIN)).toBeNull();
  });

  it('a record item link from another origin resolves to nothing', async () => {
    const path = `/measures/${measure(0).slug}?label=1`;
    expect((await resolveItemUrl(db, RECORD_ON, `${ORIGIN}${path}`, ORIGIN))?.exists).toBe(true);
    expect(
      await resolveItemUrl(db, RECORD_ON, `https://app.example.test.evil.test${path}`, ORIGIN),
    ).toBeNull();
    expect(
      await resolveItemUrl(db, RECORD_ON, `https://evil.test/?u=${ORIGIN}${path}`, ORIGIN),
    ).toBeNull();
  });
});

describe('resolveMoneyTarget, state targets', () => {
  const STATE_ON: RecordContext = {
    switches: { fundingOn: true, recordsOn: true, topicLinesOn: true },
    scopeRules: new Map([['WA', { lists: 'on', directions: 'off' }]]),
    moneyScopes: new Map([
      ['federal', { loadedCycles: [2024, 2026], topicLinesLive: false }],
      ['WA', { loadedCycles: [2025, 2026], topicLinesLive: false }],
      ['LA', { loadedCycles: [2024], topicLinesLive: false }],
    ]),
  };
  const WA_HOSTS = [...FEC_HOSTS, 'data.wa.gov'];

  it("a state row accepts its state's host and an FEC host and refuses another", async () => {
    const m = await insertM16FundingFixture(db);
    const row = await resolve('money_row', m.keys.waBuilders, STATE_ON);
    expect(row).toMatchObject({
      exists: true,
      shows: true,
      personIds: [m.waLegislator.id],
      allowedHosts: WA_HOSTS,
    });
    const hosts = row?.allowedHosts ?? [];
    expect(hostAllowed('https://data.wa.gov/fixture-report/1', hosts)).toBe(true);
    expect(hostAllowed('https://www.fec.gov/data/', hosts)).toBe(true);
    expect(hostAllowed('https://www.ethics.la.gov/fixture-report/1', hosts)).toBe(false);
    // The row shows only while its own scope is loaded.
    const federalOnly: RecordContext = {
      ...STATE_ON,
      moneyScopes: new Map([['federal', { loadedCycles: [2026], topicLinesLive: false }]]),
    };
    expect((await resolve('money_row', m.keys.waBuilders, federalOnly))?.shows).toBe(false);
  });

  it('a federal row refuses a state host', async () => {
    const m = await insertM16FundingFixture(db);
    const row = await resolve('money_row', m.keys.bundled, STATE_ON);
    expect(row).toMatchObject({ exists: true, shows: true, allowedHosts: [...FEC_HOSTS] });
    expect(hostAllowed('https://data.wa.gov/fixture-report/1', row?.allowedHosts ?? [])).toBe(
      false,
    );
  });

  it("a state finance link accepts its state's host", async () => {
    const m = await insertM16FundingFixture(db);
    expect(await resolve('finance_link', m.keys.waLink, STATE_ON)).toMatchObject({
      exists: true,
      shows: true,
      personId: m.waLegislator.id,
      allowedHosts: WA_HOSTS,
    });
    expect(await resolve('finance_link', m.keys.laLink, STATE_ON)).toMatchObject({
      allowedHosts: [...FEC_HOSTS, 'www.ethics.la.gov'],
    });
  });

  it('a none line on a state scope does not show', async () => {
    const m = await insertM16FundingFixture(db);
    const key = fundingNoneKey(m.waLegislator.key, 'WA', 2026, 'ie_none');
    expect(await resolve('funding_none', key, STATE_ON)).toMatchObject({
      shows: false,
      allowedHosts: [...FEC_HOSTS],
    });
  });

  it("a state official's topic line adds the state's hosts", async () => {
    const m = await insertM16FundingFixture(db);
    const key = topicLineKey(m.waLegislator.key, 'rent-housing');
    const resolved = await resolveRecordTarget(db, STATE_ON, {
      targetType: 'topic_line',
      targetKey: key,
    });
    expect(resolved).toMatchObject({ exists: true, shows: false, allowedHosts: WA_HOSTS });
  });

  it("a state row's report holds the row and E-FND-01 shows it under review", async () => {
    const m = await insertM16FundingFixture(db);
    earlyInMinute(testApp);
    await turnFundingOn(testApp);
    const createdAt = new Date(testApp.deps.clock.now().getTime() - 30 * 24 * 60 * 60 * 1000);
    const user = await insertUser(db, { createdAt, onboardedAt: createdAt });
    const auth = await signIn(db, user, 'bearer');
    const created = await testApp.request.post('/v1/record-reports', {
      auth,
      body: {
        targetType: 'money_row',
        targetKey: m.keys.waBuilders,
        sourceUrl: 'https://data.wa.gov/fixture-report/1',
        reason: 'wrong_value',
        note: 'Fixture note.',
      },
    });
    expect(created.status, await created.text()).toBe(201);
    const refused = await testApp.request.post('/v1/record-reports', {
      auth,
      body: {
        targetType: 'money_row',
        targetKey: m.keys.waGuild,
        sourceUrl: 'https://www.ethics.la.gov/fixture-report/1',
        reason: 'wrong_value',
        note: 'Fixture note.',
      },
    });
    expect(await expectEnvelope(refused, 'source_not_official')).toMatchObject({
      error: { fields: { sourceUrl: 'not_allowed' } },
    });
    const money = PersonMoneySchema.parse(
      await (await testApp.request.get(`/v1/people/${m.waLegislator.id}/money`)).json(),
    );
    const rows = money.periods.flatMap((p) => p.groups.flatMap((g) => g.rows));
    expect(rows.find((r) => r.key === m.keys.waBuilders)).toMatchObject({
      underReview: true,
      line: { template: 'money.under_review', values: {} },
    });
  });
});
