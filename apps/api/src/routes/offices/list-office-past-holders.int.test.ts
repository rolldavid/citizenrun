import { officePastTerms } from '@citizenrun/db';
import { insertJurisdiction, insertOffice } from '@citizenrun/db/testing';
import {
  ErrorEnvelopeSchema,
  newId,
  PastHolderViewPageSchema,
  pastTermKey,
} from '@citizenrun/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import type { TestResponse } from '../../testing/request.ts';

// The route alone: its pages, its limits, its errors and its headers. Who is on the list is tested in
// services/offices/past-holders.int.test.ts.

const NOW = new Date('2027-01-05T17:00:00.000Z');

let testApp: TestApp;
let officeId: string;

beforeEach(async () => {
  testApp = await createTestApp();
  testApp.deps.clock.set(NOW);
  const { db } = testApp.deps;
  const { id: jurisdictionId } = await insertJurisdiction(db, {
    kind: 'county',
    name: 'Fixture Alder County',
    timezone: 'America/Chicago',
  });
  const office = await insertOffice(db, { jurisdictionId, seats: 1, bodySize: 1 });
  officeId = office.id;
  await db.insert(officePastTerms).values(
    ['1991', '1995', '1999'].map((lastListed, index) => {
      const name = `Fixture Person ${String.fromCharCode(65 + index)}`;
      return {
        id: newId(),
        sourceKey: pastTermKey(office.sourceKey, name, lastListed),
        officeId,
        name,
        lastListed,
        basis: 'register',
        sourceUrl: 'https://archive.example.test/register',
        quote: name,
        checkedAt: NOW,
      };
    }),
  );
});

const get = (query = '', id = officeId) =>
  testApp.request.get(`/v1/offices/${id}/past-holders${query}`);

async function errorCode(response: TestResponse): Promise<string> {
  return ErrorEnvelopeSchema.parse(await response.json()).error.code;
}

describe('GET /v1/offices/:id/past-holders', () => {
  it('ok, the newest first, private to the browser of a reader without an account', async () => {
    const response = await get();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toMatch(/^private/u);
    const page = PastHolderViewPageSchema.parse(await response.json());
    expect(page.items.map((item) => item.lastListed)).toEqual(['1999', '1995', '1991']);
    expect(page.nextCursor).toBeNull();
  });

  it('goes on where a page ended', async () => {
    const first = PastHolderViewPageSchema.parse(await (await get('?limit=2')).json());
    expect(first.items).toHaveLength(2);
    expect(first.nextCursor).not.toBeNull();
    const rest = await get(`?limit=2&cursor=${String(first.nextCursor)}`);
    const second = PastHolderViewPageSchema.parse(await rest.json());
    expect(second.items.map((item) => item.lastListed)).toEqual(['1991']);
    expect(second.nextCursor).toBeNull();
  });

  it('invalid', async () => {
    for (const query of ['?limit=0', '?limit=1000', '?limit=x']) {
      const response = await get(query);
      expect(response.status, query).toBe(400);
      expect(await errorCode(response)).toBe('invalid_request');
    }
    const noId = await get('', 'not-an-id');
    expect(noId.status).toBe(400);
    const cursor = await get('?cursor=abc');
    expect(cursor.status).toBe(400);
    expect(await errorCode(cursor)).toBe('invalid_cursor');
  });

  it('not found', async () => {
    const response = await get('', newId());
    expect(response.status).toBe(404);
    expect(await errorCode(response)).toBe('not_found');
  });
});
