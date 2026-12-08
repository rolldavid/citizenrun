import type { Db } from '@citizenrun/db';
import {
  insertDonorEntity,
  insertEntityLink,
  insertFinanceFilerLink,
  insertMoneyPersonCycle,
  insertMoneyReceipt,
  insertMoneyScope,
  insertPerson,
  insertRecordHold,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import type { EntityRef, PersonRef } from '@citizenrun/db/testing';
import { FEC_HOSTS } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resolveItemUrl, resolveMoneyTarget } from './targets.ts';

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
