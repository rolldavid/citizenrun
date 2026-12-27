import { insertOffice, insertResult } from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import { expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';

// The results on an office page (PB-38), where one day has a contest for each of several seats.

it('lists the seats of one day after each other in their order, below the whole office', async () => {
  const testApp = await createTestApp();
  const { db } = testApp.deps;
  const { id } = await insertOffice(db, { seats: 12 });
  const winner = async (name: string, seat: string | null, electionDate = '2025-11-04') => {
    await insertResult(db, {
      officeId: id,
      electionDate,
      seat,
      candidates: [{ name, party: null, votes: 1, winner: true }],
    });
  };
  await winner('Ward Ten', 'ward-10');
  await winner('Ward Two', 'ward-2');
  await winner('Whole Office', null);
  await winner('Ward One', 'ward-1');
  await winner('Earlier Day', 'ward-1', '2023-11-07');
  await winner('Later Day', 'ward-9', '2026-11-03');
  const response = await testApp.request.get(`/v1/offices/${id}`);
  const { results } = OfficeDetailSchema.parse(await response.json());
  expect(results.map((result) => result.candidates?.[0]?.name)).toEqual([
    'Later Day',
    'Whole Office',
    'Ward One',
    'Ward Two',
    'Ward Ten',
    'Earlier Day',
  ]);
});
