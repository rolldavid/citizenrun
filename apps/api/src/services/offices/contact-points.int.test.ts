import { contactPoints } from '@citizenrun/db';
import type { NewContactPointRow } from '@citizenrun/db';
import { insertJurisdiction, insertOffice } from '@citizenrun/db/testing';
import { newId, OfficeDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { CONTACT_POINTS_PER_KIND } from './contact-points.ts';

// L-contact-points (D-1125): from the stored rows to the office's answer.

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
});

async function add(
  values: Partial<NewContactPointRow> &
    Pick<NewContactPointRow, 'ownerKind' | 'jurisdictionId' | 'officeId'>,
): Promise<void> {
  const id = newId();
  await testApp.deps.db.insert(contactPoints).values({
    id,
    sourceKey: `fixture-contact-${id}`,
    kind: 'phone',
    value: '(336) 555-2368',
    valueKeys: [],
    desk: 'main_office',
    sourceUrl: 'https://town.example.test/staff/jane-roe?phone=3365557009',
    sourcePage: 'https://town.example.test/contact',
    checkedAt: '2026-12-20',
    confirmation: 'confirmed',
    ...values,
  });
}

async function pointsOf(officeId: string): Promise<OfficeDetail['contactPoints']> {
  const response = await testApp.request.get(`/v1/offices/${officeId}`);
  const text = await response.text();
  expect(response.status, text.slice(0, 300)).toBe(200);
  // The source as the file gave it can name a person: only the page made of it is sent.
  expect(text).not.toContain('jane-roe');
  return OfficeDetailSchema.parse(JSON.parse(text)).contactPoints;
}

const shown = (points: OfficeDetail['contactPoints']): string[] | null =>
  points?.map((point) => `${point.ownerKind} ${point.kind} ${point.desk}: ${point.value}`) ?? null;

describe('the contact points on an office page', () => {
  it("are the office's own, then its body's, then its unit's, and nobody else's", async () => {
    const { db } = testApp.deps;
    const town = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Alder town' });
    const other = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Birch town' });
    const mayor = await insertOffice(db, {
      jurisdictionId: town.id,
      officeTypeId: 'mayor',
      title: 'Fixture Alder town Mayor',
    });
    const council = await insertOffice(db, {
      jurisdictionId: town.id,
      officeTypeId: 'city-council',
      title: 'Fixture Alder town Council',
    });
    expect(await pointsOf(council.id)).toEqual([]);

    const unit = { ownerKind: 'unit', jurisdictionId: town.id, officeId: null };
    const body = { ...unit, ownerKind: 'body' };
    await add({ ...unit, kind: 'hours', value: 'Monday - Friday 8:00 a.m. - 5:00 p.m.' });
    await add({ ...unit, value: '(336) 555-7000', desk: 'assessor' });
    await add(unit);
    await add({
      ...body,
      officeTypeId: 'city-council',
      value: '(336) 555-7001',
      desk: 'council_office',
    });
    await add({ ...body, officeTypeId: 'mayor', value: '(336) 555-7002', desk: 'mayor_office' });
    await add({
      ownerKind: 'office',
      jurisdictionId: null,
      officeId: council.id,
      kind: 'office_mailbox',
      value: 'council@town.example.test',
      desk: 'clerk',
    });
    await add({ ...unit, jurisdictionId: other.id, value: '(336) 555-7003' });
    await add({ ...unit, value: '(336) 555-7004', retiredAt: new Date('2026-12-21T00:00:00Z') });

    const points = await pointsOf(council.id);
    expect(shown(points)).toEqual([
      'office office_mailbox clerk: council@town.example.test',
      'body phone council_office: (336) 555-7001',
      'unit phone main_office: (336) 555-2368',
      'unit phone assessor: (336) 555-7000',
      'unit hours main_office: Monday - Friday 8:00 a.m. - 5:00 p.m.',
    ]);
    expect(points?.[0]).toEqual({
      ownerKind: 'office',
      kind: 'office_mailbox',
      value: 'council@town.example.test',
      desk: 'clerk',
      alsoElections: false,
      sourceUrl: 'https://town.example.test/contact',
      checkedOn: '2026-12-20',
    });
    expect(shown(await pointsOf(mayor.id))?.[0]).toBe('body phone mayor_office: (336) 555-7002');
  });

  it('stand by use: the main office, the desk of this office, the clerk, elections, the rest', async () => {
    const { db } = testApp.deps;
    const county = await insertJurisdiction(db, { kind: 'county', name: 'Fixture County' });
    const unit = { ownerKind: 'unit', jurisdictionId: county.id, officeId: null };
    const desks = [
      'airport',
      'assessor',
      'budget',
      'clerk',
      'elections',
      'treasurer',
      'main_office',
    ];
    for (const [at, desk] of desks.entries()) {
      await add({ ...unit, desk, value: `(336) 555-${String(3000 + at)}` });
    }
    const cases = {
      'county-treasurer': ['main_office', 'treasurer', 'clerk', 'elections', 'airport'],
      'county-assessor': ['main_office', 'assessor', 'clerk', 'elections', 'airport'],
      'county-clerk': ['main_office', 'clerk', 'elections', 'airport', 'assessor'],
      // A type that stands for several offices has no desk of its own.
      'county-row-other': ['main_office', 'clerk', 'elections', 'airport', 'assessor'],
    };
    for (const [officeTypeId, expected] of Object.entries(cases)) {
      const office = await insertOffice(db, { jurisdictionId: county.id, officeTypeId });
      const points = await pointsOf(office.id);
      expect(
        points?.map((point) => point.desk),
        officeTypeId,
      ).toEqual(expected);
    }
  });

  it('keep the elections desk however many lines the main office has', async () => {
    const { db } = testApp.deps;
    const county = await insertJurisdiction(db, { kind: 'county', name: 'Fixture County' });
    const office = await insertOffice(db, {
      jurisdictionId: county.id,
      officeTypeId: 'county-treasurer',
    });
    const unit = { ownerKind: 'unit', jurisdictionId: county.id, officeId: null };
    for (let at = 0; at < CONTACT_POINTS_PER_KIND + 2; at += 1) {
      await add({ ...unit, value: `(336) 555-${String(3000 + at)}` });
    }
    await add({ ...unit, desk: 'elections', value: '(336) 555-4000' });
    const points = await pointsOf(office.id);
    expect(points).toHaveLength(CONTACT_POINTS_PER_KIND);
    expect(points?.at(-1)?.desk).toBe('elections');
  });

  it('name the elections office with the clerk whose number it shares', async () => {
    const { db } = testApp.deps;
    const county = await insertJurisdiction(db, { kind: 'county', name: 'Fixture County' });
    const office = await insertOffice(db, {
      jurisdictionId: county.id,
      officeTypeId: 'county-treasurer',
    });
    const unit = { ownerKind: 'unit', jurisdictionId: county.id, officeId: null };
    await add(unit);
    await add({ ...unit, desk: 'clerk', value: '(336) 555-3001' });
    await add({ ...unit, desk: 'elections', value: '(336) 555-3001' });
    const points = await pointsOf(office.id);
    expect(points?.map((point) => [point.desk, point.alsoElections])).toEqual([
      ['main_office', false],
      ['clerk', true],
    ]);
  });

  it('held back for personal data take no place, and name no elections office', async () => {
    const { db } = testApp.deps;
    const county = await insertJurisdiction(db, { kind: 'county', name: 'Fixture County' });
    const office = await insertOffice(db, {
      jurisdictionId: county.id,
      officeTypeId: 'county-treasurer',
    });
    const unit = { ownerKind: 'unit', jurisdictionId: county.id, officeId: null };
    const held = { ...unit, sourcePage: 'https://county.example.test/?by=dale%40alder.example' };
    // More of the main office held back than a page shows, then the desks behind them.
    for (let at = 0; at < CONTACT_POINTS_PER_KIND + 1; at += 1) {
      await add({ ...held, value: `(336) 555-${String(3000 + at)}` });
    }
    await add({ ...unit, desk: 'clerk', value: '(336) 555-4000' });
    // The elections office shares the clerk's number by a row that is held back.
    await add({ ...held, desk: 'elections', value: '(336) 555-4000' });
    const desks = async () =>
      (await pointsOf(office.id))?.map((point) => [point.desk, point.alsoElections]);
    expect(await desks()).toEqual([['clerk', false]]);

    // Its next row is read in its place, behind as many other desks as a page shows.
    for (const [at, desk] of ['airport', 'assessor', 'budget', 'finance', 'roads'].entries()) {
      await add({ ...unit, desk: 'main_office', value: `(336) 555-${String(5000 + at)}` });
      await add({ ...unit, desk, value: `(336) 555-${String(6000 + at)}` });
    }
    // Of its own numbers one is kept, so the others push out no main office.
    for (let at = 0; at < 3; at += 1) {
      await add({ ...unit, desk: 'elections', value: `(336) 555-${String(7000 + at)}` });
    }
    expect(await desks()).toEqual([
      ...Array.from({ length: CONTACT_POINTS_PER_KIND - 1 }, () => ['main_office', false]),
      ['elections', false],
    ]);
  });

  it("a unit's many desks leave room for its other contacts", async () => {
    const { db } = testApp.deps;
    const town = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Alder town' });
    const office = await insertOffice(db, { jurisdictionId: town.id, officeTypeId: 'mayor' });
    const unit = { ownerKind: 'unit', jurisdictionId: town.id, officeId: null };
    for (let at = 0; at < CONTACT_POINTS_PER_KIND + 2; at += 1) {
      await add({ ...unit, value: `(336) 555-${String(3000 + at)}` });
    }
    await add({ ...unit, kind: 'postal_address', value: 'PO Box 12, Fixture, NC 27000' });
    const points = await pointsOf(office.id);
    expect(points).toHaveLength(CONTACT_POINTS_PER_KIND + 1);
    expect(points?.at(-1)?.kind).toBe('postal_address');
  });

  it('are withheld for a judge and a prosecutor', async () => {
    const { db } = testApp.deps;
    const town = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Alder town' });
    await add({ ownerKind: 'unit', jurisdictionId: town.id, officeId: null });
    for (const officeTypeId of ['trial-judge', 'district-attorney']) {
      const office = await insertOffice(db, { jurisdictionId: town.id, officeTypeId });
      expect(await pointsOf(office.id), officeTypeId).toBeNull();
    }
  });

  it('are gone from the last day of the government on', async () => {
    const { db } = testApp.deps;
    const day = 24 * 60 * 60 * 1000;
    const on = (days: number) => new Date(Date.now() + days * day).toISOString().slice(0, 10);
    for (const [endedOn, count] of [
      [on(-2), null],
      [on(2), 1],
    ] as const) {
      const town = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Town', endedOn });
      const office = await insertOffice(db, { jurisdictionId: town.id, officeTypeId: 'mayor' });
      await add({ ownerKind: 'unit', jurisdictionId: town.id, officeId: null });
      expect((await pointsOf(office.id))?.length ?? null, endedOn).toBe(count);
    }
  });

  it('log no value', async () => {
    const { db } = testApp.deps;
    const town = await insertJurisdiction(db, { kind: 'city', name: 'Fixture Alder town' });
    const office = await insertOffice(db, { jurisdictionId: town.id, officeTypeId: 'mayor' });
    await add({ ownerKind: 'unit', jurisdictionId: town.id, officeId: null });
    await pointsOf(office.id);
    expect(JSON.stringify(testApp.logs)).not.toContain('555-2368');
  });
});
