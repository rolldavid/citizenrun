import type { NewOfficeRow } from '@citizenrun/db';
import {
  insertJurisdiction,
  insertOffice,
  insertOfficeholder,
  insertPerson,
} from '@citizenrun/db/testing';
import { OfficeDetailSchema, PersonDetailSchema } from '@citizenrun/shared';
import type { OfficeDetail, PersonDetail } from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// The proof of a holder's name (D-1140), from the stored rows to the answers and the public
// pages. Every name, address and number is invented.

const NOW = '2027-01-05T17:00:00.000Z';
const ROSTER = 'https://alder.example.test/council';
const ROUND_THE_NAME = 'Dale Pike, 12 Fixture Lane, (555) 555-0100';
const NAME_META = {
  source_url: ROSTER,
  quote: ROUND_THE_NAME,
  confidence: 'high',
  checked_at: '2027-01-04T09:00:00.000Z',
} as const;

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(new Date(NOW));
});

async function city(): Promise<string> {
  const { id } = await insertJurisdiction(testApp.deps.db, {
    kind: 'city',
    name: 'Fixture Alder',
    state: 'SC',
    timezone: 'America/New_York',
  });
  return id;
}

async function council(jurisdictionId: string, values: Partial<NewOfficeRow>) {
  return insertOffice(testApp.deps.db, {
    jurisdictionId,
    officeTypeId: 'city-council',
    seatsKnown: true,
    bodySize: null,
    ...values,
  });
}

async function hold(
  officeId: string,
  values: { fieldMeta?: Record<string, unknown>; until?: string; termEndedOn?: string } = {},
): Promise<string> {
  const { db } = testApp.deps;
  const { id, slug } = await insertPerson(db, { name: 'Dale Pike' });
  await insertOfficeholder(db, { officeId, personId: id, since: '2023-01-02', ...values });
  return slug;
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

describe("the proof of a holder's name", () => {
  it('is sent on both pages with its page, day and confidence, and its quote nowhere', async () => {
    const office = await council(await city(), { seats: 1 });
    const slug = await hold(office.id, { fieldMeta: { person: NAME_META } });
    const proof = {
      sourceUrl: ROSTER,
      confidence: 'high',
      checkedAt: '2027-01-04T09:00:00.000Z',
      stale: false,
    };
    expect((await officeAt(office.id)).officeholders[0]?.nameProof).toEqual(proof);
    expect((await personAt(slug)).seats[0]?.nameProof).toEqual(proof);
    for (const path of [
      `/v1/offices/${office.id}`,
      `/v1/people/${slug}`,
      `/office/${office.slug}`,
      `/c/${slug}`,
    ]) {
      const body = await text(path);
      expect(body, path).toContain('Dale Pike');
      expect(body, path).not.toContain('Fixture Lane');
      expect(body, path).not.toContain('555-0100');
    }
  });

  it('is null where none is stored, and for a seat the person no longer holds', async () => {
    const office = await council(await city(), { seats: 1 });
    const bare = await hold(office.id);
    expect((await officeAt(office.id)).officeholders[0]?.nameProof).toBeNull();
    expect((await personAt(bare)).seats[0]?.nameProof).toBeNull();
    const left = await council(await city(), { seats: 1 });
    const slug = await hold(left.id, { until: '2026-01-05', fieldMeta: { person: NAME_META } });
    expect((await personAt(slug)).seats[0]).toMatchObject({ current: false, nameProof: null });
  });
});
