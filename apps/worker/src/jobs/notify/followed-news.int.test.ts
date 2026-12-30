import {
  getTestDb,
  insertCandidacy,
  insertDataBundle,
  insertElection,
  insertJurisdiction,
  insertOffice,
  insertPerson,
} from '@citizenrun/db/testing';
import type { CandidacyStatus } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import type { JobContext } from '../../context.ts';
import { readFollowedNews } from './followed-news.ts';

// What an event about a candidacy says at the moment it is read (D-1180).

const NOW = new Date('2027-03-02T16:00:00.000Z');
const db = () => getTestDb();
const ctx = () => ({ db: db(), now: () => NOW }) as unknown as JobContext;

async function scene(steps: readonly CandidacyStatus[], electionDate = '2027-11-02') {
  const place = await insertJurisdiction(db(), { state: 'ZZ' });
  const office = await insertOffice(db(), { jurisdictionId: place.id });
  const election = await insertElection(db(), { officeId: office.id, electionDate });
  const person = await insertPerson(db());
  const candidacy = await insertCandidacy(db(), {
    personId: person.id,
    electionId: election.id,
    status: steps.at(-1) ?? 'filed',
    statusHistory: steps.map((status) => ({ status, on: '2027-03-01', source_url: null })),
  });
  const { id: bundleId } = await insertDataBundle(db(), { kind: 'filings', status: 'loaded' });
  const about = { candidacyId: candidacy.id, bundleId };
  return {
    office,
    person,
    filed: { event: 'new_candidacy', ...about },
    withdrawn: { event: 'candidacy_changed', ...about, news: 'withdrawn', step: 1 },
  } as const;
}

describe('readFollowedNews', () => {
  it('of a filing and of a withdrawal is a row about the office and the person', async () => {
    const { office, person, filed, withdrawn } = await scene(['filed', 'withdrawn']);
    expect(await readFollowedNews(ctx(), withdrawn)).toMatchObject({
      news: {
        row: {
          type: 'candidacy_changed',
          target: { office_id: office.id, person_id: person.id, news: 'withdrawn' },
        },
        officeHears: true,
      },
    });
    // Who has withdrawn is no longer told as somebody who filed.
    expect(await readFollowedNews(ctx(), filed)).toHaveProperty('dropped');
    const standing = await scene(['filed']);
    expect(await readFollowedNews(ctx(), standing.filed)).toMatchObject({
      news: { row: { type: 'new_filing', target: { id: standing.office.id } }, officeHears: true },
    });
  });

  it('says nothing of a change that no longer stands', async () => {
    const { withdrawn } = await scene(['filed']);
    expect(await readFollowedNews(ctx(), withdrawn)).toEqual({ dropped: 'undone' });
  });

  it('says nothing of a contest that is over or of a candidacy that is gone', async () => {
    const over = await scene(['filed', 'withdrawn'], '2027-02-02');
    expect(await readFollowedNews(ctx(), over.withdrawn)).toEqual({ dropped: 'not_notifiable' });
    const { withdrawn } = await scene(['filed', 'withdrawn']);
    await db().execute(sql`delete from candidacies where id = ${withdrawn.candidacyId}::uuid`);
    expect(await readFollowedNews(ctx(), withdrawn)).toEqual({ dropped: 'gone' });
  });
});
