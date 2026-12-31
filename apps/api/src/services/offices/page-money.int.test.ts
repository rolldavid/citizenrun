import {
  insertCandidacy,
  insertElection,
  insertFinanceFilerLink,
  insertMoneyPersonCycle,
  insertOfficeholder,
  insertPerson,
  insertRecordOverride,
} from '@citizenrun/db/testing';
import {
  CandidacyViewPageSchema,
  OfficeDetailSchema,
  PersonDetailSchema,
  RaceOutsideMoneySchema,
} from '@citizenrun/shared';
import type { OfficeDetail, TrackRecord } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import {
  insertCandidateLink,
  insertSpending,
  insertWorkedExamples,
  turnFundingOff,
  turnFundingOn,
} from '../funding/testing/worked-examples.ts';
import type { WorkedExamples } from '../funding/testing/worked-examples.ts';
import { earlyInMinute } from '../funding/testing/routes.ts';
import { resetRecordContextCache } from '../records/context.ts';
import { listRaceCandidates } from './list-candidates.ts';

// The campaign money of the people an office lists, and outside spending in their race (D-1117), as
// the office page, the candidate list and the person page answer it: one read for everyone, and an
// answer with any of it is never kept by a cache (PC12C-01).

let testApp: TestApp;
let w: WorkedExamples;

beforeEach(async () => {
  resetRecordContextCache();
  testApp = await createTestApp();
  earlyInMinute(testApp);
  w = await insertWorkedExamples(testApp.deps.db);
});

async function office(): Promise<{ detail: OfficeDetail; cache: string | null }> {
  const response = await testApp.request.get(`/v1/offices/${w.offices.ky4.id}`);
  expect(response.status).toBe(200);
  return {
    detail: OfficeDetailSchema.parse(await response.json()),
    cache: response.headers.get('cache-control'),
  };
}

async function candidates() {
  const response = await testApp.request.get(`/v1/offices/${w.offices.ky4.id}/candidates?limit=50`);
  return {
    items: CandidacyViewPageSchema.parse(await response.json()).items,
    cache: response.headers.get('cache-control'),
  };
}

/** A person with a covered period that names no link. */
async function funded(name: string, cycle = 2026) {
  const row = await insertPerson(testApp.deps.db, { name });
  const person = { id: row.id, sourceKey: row.sourceKey };
  await insertMoneyPersonCycle(testApp.deps.db, {
    person,
    cycle,
    officeId: w.offices.ky4.id,
    coverage: 'covered',
    campaignReportFiled: true,
    totalReceiptsCents: 777_000,
  });
  return person;
}

/** What no person answers, so a row that is missing fails its test. */
const NONE: TrackRecord = {
  votes: { status: 'off', bodies: [] },
  funding: { status: 'off', period: null },
};

const moneyOf = (record: TrackRecord) => [
  record.funding.status,
  record.funding.period?.raisedCents ?? null,
];

describe('money on the office, candidate list and person answers', () => {
  it('is off for everyone while the switch is off, and a browser may keep the answer', async () => {
    await turnFundingOff(testApp);
    const { detail, cache } = await office();
    expect(detail.candidates.map((c) => moneyOf(c.trackRecord))).toEqual([
      ['off', null],
      ['off', null],
    ]);
    expect(detail.raceOutside).toEqual({
      status: 'off',
      candidates: [],
      support: null,
      oppose: null,
      counted: null,
      sourceUrl: null,
    });
    expect(cache).toBe('private, no-cache');
    expect((await candidates()).cache).toBe('private, no-cache');
  });

  it('gives every person one, and the race in the order of the candidate list', async () => {
    await turnFundingOn(testApp);
    const holder = await funded('Fixture Holder');
    await insertOfficeholder(testApp.deps.db, {
      officeId: w.offices.ky4.id,
      personId: holder.id,
    });
    const { detail } = await office();
    const seated = detail.officeholders.find((h) => h.person.id === holder.id);
    expect(moneyOf(seated?.trackRecord ?? NONE)).toEqual(['known', 777_000]);
    expect(detail.candidates.map((c) => c.trackRecord.funding.status)).toEqual(['known', 'known']);
    expect(detail.raceOutside.candidates.map((c) => c.personId)).toEqual(
      detail.candidates.map((c) => c.person.id),
    );
    expect([detail.raceOutside.support?.cents, detail.raceOutside.oppose?.cents]).toEqual([
      w.rows.gallreinSupport.amountNetCents,
      w.rows.massieOppose.amountNetCents,
    ]);
    const list = await candidates();
    expect(list.items.map((item) => item.trackRecord)).toEqual(
      detail.candidates.map((item) => item.trackRecord),
    );
    const person = PersonDetailSchema.parse(
      await (await testApp.request.get(`/v1/people/${holder.id}`)).json(),
    );
    expect(person.trackRecord).toEqual(seated?.trackRecord);
  });

  it("links the race's spending to the page of the election at the FEC", async () => {
    await turnFundingOn(testApp);
    // A district with no census code has no page to link.
    expect((await office()).detail.raceOutside.sourceUrl).toBeNull();
    await testApp.deps.db.execute(
      sql`update districts set source_key = 'tiger:cd:2104'
          where id = (select district_id from offices where id = ${w.offices.ky4.id}::uuid)`,
    );
    const { detail } = await office();
    const year = Number(w.offices.primary.electionDate.slice(0, 4));
    expect(detail.raceOutside.sourceUrl).toBe(
      `https://www.fec.gov/data/elections/house/${detail.state}/04/${String(year + (year % 2))}/#independent-expenditures`,
    );
  });

  it('a person on a board roster only has no money, as their Funding is not found', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    const holder = await funded('Fixture Director');
    await insertOfficeholder(db, { officeId: w.offices.ky4.id, personId: holder.id });
    await db.execute(sql`update people set roster_only = true where id = ${holder.id}::uuid`);
    const { detail } = await office();
    const seated = detail.officeholders.find((h) => h.person.id === holder.id);
    expect(moneyOf(seated?.trackRecord ?? NONE)).toEqual(['not_known', null]);
    expect((await testApp.request.get(`/v1/people/${holder.id}/money`)).status).toBe(404);
  });

  it('is never kept by a cache, and a withdrawn link is out of the next answer', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    // With no holder the win path has no money, so it is not what decides the header.
    await db.execute(sql`delete from officeholders where office_id = ${w.offices.ky4.id}::uuid`);
    const before = await office();
    expect(before.detail.winPath.money.status).not.toBe('known');
    expect(before.cache).toBe('no-store');
    expect((await candidates()).cache).toBe('no-store');
    const { person } = w.people.massie;
    const page = await testApp.request.get(`/v1/people/${person.id}`);
    expect(page.headers.get('cache-control')).toBe('no-store');
    const [link] = await db.execute<{ key: string }>(
      sql`select source_key as key from finance_filer_links
          where person_id = ${person.id}::uuid and cycle = 2026 and filer_kind = 'fec_candidate'`,
      'objects',
    );
    await insertRecordOverride(db, {
      targetType: 'finance_link',
      targetKey: link?.key ?? '',
      value: { target_type: 'finance_link', action: 'withdraw' },
    });
    const after = await office();
    const row = after.detail.candidates.find((c) => c.person.id === person.id);
    expect(moneyOf(row?.trackRecord ?? NONE)).toEqual(['not_known', null]);
    expect(after.detail.raceOutside.oppose).toBeNull();
    expect(after.detail.raceOutside.counted?.template).toBe('money.race_outside_counted_review');
    expect(after.cache).toBe('no-store');
  });

  it('a race of which nothing is known but a line is not kept either', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    // No holder and no money of the candidate's own: the race alone decides the header.
    await db.execute(sql`delete from officeholders where office_id = ${w.offices.ky4.id}::uuid`);
    await db.execute(
      sql`delete from candidacies where election_id = ${w.offices.primary.id}::uuid`,
    );
    const newcomer = await insertPerson(db, { name: 'Fixture Newcomer' });
    await insertCandidacy(db, { personId: newcomer.id, electionId: w.offices.primary.id });
    const { detail, cache } = await office();
    expect(detail.raceOutside).toMatchObject({ status: 'not_known', support: null, oppose: null });
    expect(detail.raceOutside.candidates.map((c) => c.none?.template)).toEqual([
      'money.ie_unchecked',
    ]);
    expect(cache).toBe('no-store');
  });

  it('takes the same number of statements however many people are listed', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    const count = async () => {
      await office();
      testApp.resetStatementCount();
      await office();
      return testApp.statementCount();
    };
    const few = await count();
    for (let n = 0; n < 8; n += 1) {
      const candidate = await funded(`Fixture Candidate ${String(n)}`);
      await insertFinanceFilerLink(db, {
        person: candidate,
        cycle: 2026,
        fecCandidateId: `H6KY041${String(n).padStart(2, '0')}`,
      });
      await insertCandidacy(db, { personId: candidate.id, electionId: w.offices.primary.id });
    }
    expect(await count()).toBe(few);
    const { detail } = await office();
    expect(RaceOutsideMoneySchema.parse(detail.raceOutside).candidates).toHaveLength(10);
  });
});

describe('the race on the office page', () => {
  /** A person whose period and spending file prove what was spent, filed for each election given. */
  async function filed(n: number, name: string, elections: readonly string[]) {
    const { db } = testApp.deps;
    const row = await insertPerson(db, { name });
    const person = { id: row.id, sourceKey: row.sourceKey };
    const fecId = `H6ZZ0${String(100 + n)}0`;
    await insertMoneyPersonCycle(db, {
      person,
      cycle: 2026,
      officeId: w.offices.ky4.id,
      coverage: 'covered',
      campaignReportFiled: true,
      candidateIds: [fecId],
    });
    await insertCandidateLink(db, person, fecId);
    for (const electionId of elections) {
      await insertCandidacy(db, { personId: person.id, electionId });
    }
    return { ...person, slug: row.slug, fecId };
  }
  const OPPOSED = 360_000_000;
  /** The worked example's spending against the first candidate. */
  const MASSIE_OPPOSED = 357_696_600;

  beforeEach(async () => {
    // Before the primary of the money's own year.
    testApp.deps.clock.set(new Date('2026-03-02T17:00:05Z'));
    await testApp.deps.db.execute(sql`update elections set election_date = '2026-05-19'
                                      where id = ${w.offices.primary.id}::uuid`);
  });

  it('counts everyone in the race, the last by name of more than the page lists too', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    for (let n = 0; n < 20; n += 1) {
      await filed(n, `Fixture ${String(n).padStart(2, '0')}`, [w.offices.primary.id]);
    }
    const last = await filed(20, 'Zz Fixture Last', [w.offices.primary.id]);
    await insertSpending(db, w.committees.udp, last.fecId, 'ie_oppose', OPPOSED);
    const { detail } = await office();
    expect(detail.candidates).toHaveLength(20);
    expect(detail.candidates.map((c) => c.person.id)).not.toContain(last.id);
    const race = detail.raceOutside;
    expect(race.oppose?.cents).toBe(MASSIE_OPPOSED + OPPOSED);
    // The whole race, in the order of the whole list, each with a name and a page.
    const { items } = await candidates();
    expect(items).toHaveLength(23);
    expect(race.candidates.map((c) => [c.personId, c.name, c.slug])).toEqual(
      items.map((item) => [item.person.id, item.person.name, item.person.slug]),
    );
    expect(race.counted).toBeNull();
  });

  it('counts a person in the primary and the general election once, and one in either', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    const general = await insertElection(db, {
      officeId: w.offices.ky4.id,
      kind: 'general',
      electionDate: '2026-11-03',
    });
    const both = [];
    for (let n = 0; n < 12; n += 1) {
      const name = `Fixture ${String(n).padStart(2, '0')}`;
      both.push(await filed(n, name, [w.offices.primary.id, general.id]));
    }
    const only = await filed(12, 'Zz Fixture Independent', [general.id]);
    await insertSpending(db, w.committees.udp, both[0]?.fecId ?? '', 'ie_oppose', 1_000);
    await insertSpending(db, w.committees.udp, only.fecId, 'ie_oppose', OPPOSED);
    const { raceOutside } = (await office()).detail;
    const ids = raceOutside.candidates.map((c) => c.personId);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(15);
    expect(ids.at(-1)).toBe(only.id);
    expect(raceOutside.oppose?.cents).toBe(MASSIE_OPPOSED + 1_000 + OPPOSED);
    expect(raceOutside.counted).toBeNull();
  });

  it("leaves a later year's candidate on the page out of the race, and names the year", async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    const later = await insertElection(db, {
      officeId: w.offices.ky4.id,
      kind: 'primary',
      electionDate: '2028-05-16',
    });
    const next = await filed(0, 'Fixture Later', [later.id]);
    await insertSpending(db, w.committees.udp, next.fecId, 'ie_oppose', OPPOSED);
    const { detail } = await office();
    expect(detail.candidates.map((c) => c.person.id)).toContain(next.id);
    expect(detail.raceOutside.candidates.map((c) => c.personId)).not.toContain(next.id);
    expect(detail.raceOutside.oppose).toEqual({
      cents: MASSIE_OPPOSED,
      line: {
        template: 'money.race_outside_oppose',
        values: { amountCents: MASSIE_OPPOSED, year: 2026, cycle: 2026 },
      },
    });
  });

  it('leaves out who runs only in an election after the last day of the government', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    const late = await insertElection(db, {
      officeId: w.offices.ky4.id,
      kind: 'general_runoff',
      electionDate: '2026-12-29',
    });
    const last = await filed(0, 'Fixture Late', [late.id]);
    expect((await office()).detail.raceOutside.candidates.map((c) => c.personId)).toContain(
      last.id,
    );
    await db.execute(sql`update jurisdictions set ended_on = '2026-12-28'
                         where id = (select jurisdiction_id from offices
                                     where id = ${w.offices.ky4.id}::uuid)`);
    const { raceOutside } = (await office()).detail;
    expect(raceOutside.candidates.length).toBeGreaterThan(0);
    expect(raceOutside.candidates.map((c) => c.personId)).not.toContain(last.id);
  });

  it('shows whom the candidate list shows: a merged person as one, no roster-only person', async () => {
    await turnFundingOn(testApp);
    const { db } = testApp.deps;
    const primary = w.offices.primary.id;
    for (let n = 0; n < 20; n += 1) {
      await filed(n, `Fixture ${String(n).padStart(2, '0')}`, [primary]);
    }
    const kept = await filed(20, 'Zz Fixture Kept', [primary]);
    const merged = await filed(21, 'Zz Fixture Merged', [primary]);
    const hidden = await filed(22, 'Zz Fixture Hidden', [primary]);
    await db.execute(sql`update people set merged_into = ${kept.id}::uuid
                         where id = ${merged.id}::uuid`);
    await db.execute(sql`update people set roster_only = true where id = ${hidden.id}::uuid`);
    const { raceOutside } = (await office()).detail;
    const shown = (await candidates()).items.map((item) => item.person.id);
    expect(raceOutside.candidates.map((c) => c.personId)).toEqual([...new Set(shown)]);
    expect(raceOutside.candidates.at(-1)).toMatchObject({
      personId: kept.id,
      name: 'Zz Fixture Kept',
      slug: kept.slug,
    });
  });

  it('says how many people of a race are past those it reads, and is empty with none', async () => {
    const { db } = testApp.deps;
    const race = (officeId: string, limit: number) =>
      listRaceCandidates(db, { officeId, today: '2026-01-01', limit });
    const all = await race(w.offices.ky4.id, 200);
    expect(all.unread).toBe(0);
    expect(all.election?.id).toBe(w.offices.primary.id);
    expect(all.candidates.map((c) => c.name)).toEqual(['Ed Gallrein', 'Thomas Massie']);
    expect(await race(w.offices.ky4.id, 1)).toEqual({
      ...all,
      candidates: all.candidates.slice(0, 1),
      unread: 1,
    });
    await db.execute(
      sql`delete from candidacies where election_id = ${w.offices.primary.id}::uuid`,
    );
    expect(await race(w.offices.ky4.id, 200)).toEqual({
      election: null,
      candidates: [],
      unread: 0,
    });
  });
});
