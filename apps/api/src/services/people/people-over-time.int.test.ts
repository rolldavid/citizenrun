import { people, personFacts } from '@citizenrun/db';
import type { NewPersonFactRow } from '@citizenrun/db';
import {
  insertCandidacy,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
  insertResult,
  insertSuppression,
} from '@citizenrun/db/testing';
import { newId, OfficeDetailSchema, PersonDetailSchema, personFactKey } from '@citizenrun/shared';
import type { BHolderRole, OfficeDetail, PersonDetail } from '@citizenrun/shared';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The roles and the facts of a person, and the page two records of one person became, from the stored
// rows to the answers and the public pages. Every name, address and number is invented.

const NOW = '2027-01-05T17:00:00.000Z';
const CHECKED = '2027-01-04T09:00:00.000Z';
const PAGE = 'https://alder.example.test/council';

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(new Date(NOW));
});

const proof = (quote: string) => ({
  source_url: PAGE,
  quote,
  confidence: 'high' as const,
  checked_at: CHECKED,
});

function role(values: Partial<BHolderRole> = {}): BHolderRole {
  return {
    role: 'presiding',
    role_as_written: 'President of the Council',
    chosen_by: 'the council',
    since: '2026-01',
    until: null,
    pay_annual_cents: null,
    field_meta: { role: proof('President of the Council: Dale Pike') },
    ...values,
  };
}

async function office(officeTypeId = 'city-council') {
  const { db } = testApp.deps;
  const { id } = await insertJurisdiction(db, { kind: 'city', timezone: 'America/Chicago' });
  return insertOffice(db, { jurisdictionId: id, officeTypeId, seats: 1, bodySize: null });
}

async function hold(
  officeId: string,
  roles: BHolderRole[] | null,
  values: { until?: string; termEndedOn?: string } = {},
) {
  const { db } = testApp.deps;
  const person = await insertPerson(db, { name: 'Dale Pike' });
  await insertOfficeholder(db, {
    officeId,
    personId: person.id,
    since: '2023-01-02',
    roles,
    ...values,
  });
  return person;
}

async function fact(personId: string, values: Partial<NewPersonFactRow> = {}): Promise<void> {
  const kind = values.kind ?? 'job';
  await testApp.deps.db.insert(personFacts).values({
    id: newId(),
    sourceKey: `${personFactKey(personId, 'job', values.year ?? null, PAGE)}|${kind}`,
    personId,
    kind,
    values: ['Farmer'],
    statedBy: 'official_page',
    sourceUrl: PAGE,
    quote: 'Occupation: farmer',
    confidence: 'high',
    checkedAt: new Date(CHECKED),
    ...values,
  });
}

async function text(path: string): Promise<string> {
  const response = await testApp.request.get(path);
  const body = await response.text();
  expect(response.status, `${path} ${body.slice(0, 300)}`).toBe(200);
  return body;
}

async function officeAt(id: string): Promise<OfficeDetail> {
  return OfficeDetailSchema.parse(JSON.parse(await text(`/v1/offices/${id}`)));
}

async function personAt(slug: string): Promise<PersonDetail> {
  return PersonDetailSchema.parse(JSON.parse(await text(`/v1/people/${slug}`)));
}

describe('the roles of a holder', () => {
  it('stand on the row of the holder and on the seat of the person, with their proof', async () => {
    const { id } = await office();
    const { slug } = await hold(id, [
      role({ role: 'other', role_as_written: 'Chair of the budget committee', since: null }),
      role({
        pay_annual_cents: 6_000_000,
        field_meta: { role: proof('President'), pay_annual_cents: proof('$60,000 a year') },
      }),
    ]);
    const expected = [
      {
        role: 'presiding',
        roleAsWritten: 'President of the Council',
        chosenBy: 'the council',
        since: '2026-01',
        until: null,
        meta: { sourceUrl: PAGE, quote: 'President', checkedAt: CHECKED },
        pay: { annualCents: 6_000_000, meta: { quote: '$60,000 a year' } },
      },
      { role: 'other', roleAsWritten: 'Chair of the budget committee', since: null, pay: null },
    ];
    expect((await officeAt(id)).officeholders[0]?.roles).toMatchObject(expected);
    expect((await personAt(slug)).seats[0]?.roles).toMatchObject(expected);
  });

  it.each([
    ['is over', role({ until: '2026-12-31' })],
    ['has not begun', role({ since: '2027-02-01' })],
  ])('are left out where the role %s', async (_, over) => {
    const { id } = await office();
    const { slug } = await hold(id, [over]);
    expect((await officeAt(id)).officeholders[0]?.roles).toEqual([]);
    expect((await personAt(slug)).seats[0]?.roles).toEqual([]);
  });

  it('of Congress end with the Congress that gave them', async () => {
    const { id } = await office('us-house');
    const { slug } = await hold(id, [role({ since: '2025-01-03' })]);
    testApp.deps.clock.set(new Date('2027-01-02T17:00:00.000Z'));
    expect((await personAt(slug)).seats[0]?.roles).toHaveLength(1);
    testApp.deps.clock.set(new Date(NOW));
    expect((await personAt(slug)).seats[0]?.roles).toEqual([]);
  });

  it('go with the seat, and with a term that ran out', async () => {
    const left = await hold((await office()).id, [role()], { until: '2026-12-31' });
    expect((await personAt(left.slug)).seats[0]).toMatchObject({ current: false, roles: [] });
    const ranOut = await office();
    const person = await hold(ranOut.id, [role()], { termEndedOn: '2026-12-31' });
    expect((await personAt(person.slug)).seats[0]).toMatchObject({ current: true, roles: [] });
    expect((await officeAt(ranOut.id)).officeholders[0]?.roles).toEqual([]);
  });

  it('are none where none is on file', async () => {
    const { id } = await office();
    const { slug } = await hold(id, null);
    expect((await officeAt(id)).officeholders[0]?.roles).toEqual([]);
    expect((await personAt(slug)).seats[0]?.roles).toEqual([]);
  });
});

describe('the facts about a person', () => {
  it('stand by kind and then the newest year first, each with its source', async () => {
    const { id, slug } = await hold((await office()).id, null);
    await fact(id, { kind: 'official_evaluation', year: 2020, issuer: 'Fixture commission' });
    await fact(id, { kind: 'education', year: 1999, issuer: 'Fixture College', values: ['BA'] });
    await fact(id, { kind: 'education', year: 2004, issuer: 'Fixture College', values: ['MA'] });
    await fact(id);
    await fact(id, { kind: 'military_service', retiredAt: new Date(CHECKED) });
    const { facts } = await personAt(slug);
    expect(facts.map((each) => [each.kind, each.year])).toEqual([
      ['job', null],
      ['education', 2004],
      ['education', 1999],
      ['official_evaluation', 2020],
    ]);
    expect(facts[0]).toEqual({
      kind: 'job',
      values: ['Farmer'],
      issuer: null,
      year: null,
      statedBy: 'official_page',
      sourceUrl: PAGE,
      sourceWithheld: false,
      quote: 'Occupation: farmer',
      confidence: 'high',
      checkedAt: CHECKED,
    });
  });

  it('go when a candidate withdraws and holds no office', async () => {
    const { db } = testApp.deps;
    const { id: officeId } = await office();
    const election = await insertElection(db, { officeId, electionDate: '2027-11-02' });
    const stands = await insertPerson(db);
    await insertCandidacy(db, { electionId: election.id, personId: stands.id, status: 'filed' });
    await fact(stands.id);
    expect((await personAt(stands.slug)).facts).toHaveLength(1);
    const gone = await insertPerson(db);
    await insertCandidacy(db, { electionId: election.id, personId: gone.id, status: 'withdrawn' });
    await fact(gone.id);
    expect((await personAt(gone.slug)).facts).toEqual([]);
  });

  /** What the count of the race says, by default of the very election they stand in. */
  type Count = {
    certified: boolean;
    takesOfficeOn?: string;
    party?: string;
    kind?: 'general_runoff';
  };
  it.each<[string, string, Count | null, number]>([
    ['filed', '2027-01-05', null, 1],
    // Between the vote and its certification nobody knows who won.
    ['on_ballot', '2027-01-04', null, 1],
    ['on_ballot', '2026-11-03', { certified: false }, 1],
    ['on_ballot', '2026-11-03', { certified: true }, 0],
    ['on_ballot', '2026-11-03', { certified: true, party: 'democratic' }, 0],
    ['on_ballot', '2026-11-03', { certified: true, party: 'republican' }, 1],
    ['on_ballot', '2026-11-03', { certified: true, kind: 'general_runoff' }, 1],
    ['on_ballot', '2026-09-27', null, 1],
    ['on_ballot', '2026-09-26', null, 0],
    ['withdrawn', '2027-01-04', null, 0],
    ['lost', '2027-01-05', null, 0],
    ['lost', '2022-11-08', null, 0],
    ['advanced', '2026-11-03', { certified: true }, 1],
    ['won', '2026-11-03', { certified: true }, 1],
    ['won', '2026-09-27', { certified: true }, 1],
    ['won', '2026-09-26', { certified: true }, 0],
    // Counted from the first day in office where it is known.
    ['won', '2026-06-02', { certified: true, takesOfficeOn: '2026-09-27' }, 1],
    ['won', '2026-06-02', { certified: true, takesOfficeOn: '2026-09-26' }, 0],
    ['won', '2026-06-02', { certified: true, takesOfficeOn: '2027-07-01' }, 1],
    ['won', '2022-11-08', null, 0],
  ])(
    'of somebody who %s in an election of %s, with the count %j, are %i',
    async (status, electionDate, count, facts) => {
      const { db } = testApp.deps;
      const { id: officeId } = await office();
      const election = await insertElection(db, { officeId, electionDate, kind: 'general' });
      const person = await insertPerson(db);
      await insertCandidacy(db, {
        electionId: election.id,
        personId: person.id,
        status,
        party: 'democratic',
      });
      if (count !== null) {
        const { takesOfficeOn, ...result } = count;
        await insertResult(db, {
          officeId,
          electionDate,
          kind: 'general',
          ...result,
          ...(takesOfficeOn === undefined
            ? {}
            : { takesOfficeOn, takesOfficeBasis: 'cited_term_start' }),
        });
      }
      await fact(person.id);
      expect((await personAt(person.slug)).facts).toHaveLength(facts);
    },
  );
});

describe('two pages of one person that were joined', () => {
  /** What a load leaves of the page that goes: retired, with the page that stands. */
  async function joined() {
    const { db } = testApp.deps;
    const { id: officeId } = await office();
    const stands = await hold(officeId, [role()]);
    await fact(stands.id);
    const before = await insertPerson(db, { name: 'Dale Pike' });
    await db
      .update(people)
      .set({ mergedInto: stands.id, retiredAt: new Date(CHECKED) })
      .where(eq(people.id, before.id));
    return { stands, before };
  }

  it('answer under the old address, by its word and by its id, with the page that stands', async () => {
    const { stands, before } = await joined();
    for (const address of [before.slug, before.id]) {
      expect(await personAt(address)).toMatchObject({
        id: stands.id,
        slug: stands.slug,
        facts: [{ kind: 'job' }],
      });
    }
  });

  it('send a browser on from the old address for good', async () => {
    const { stands, before } = await joined();
    for (const address of [before.slug, before.id]) {
      const response = await testApp.request.get(`/c/${address}`);
      expect(response.status).toBe(301);
      expect(response.headers.get('location')).toBe(`/c/${stands.slug}`);
    }
  });

  it('answer under neither address once the page that stands is taken down', async () => {
    const { stands, before } = await joined();
    await insertSuppression(testApp.deps.db, {
      targetTable: 'people',
      targetKey: stands.sourceKey,
      field: '*',
    });
    for (const address of [before.slug, stands.slug]) {
      expect((await testApp.request.get(`/v1/people/${address}`)).status).toBe(404);
      expect((await testApp.request.get(`/c/${address}`)).status).toBe(404);
    }
  });
});
