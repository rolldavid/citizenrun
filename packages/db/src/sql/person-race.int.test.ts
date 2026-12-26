import { CandidacyStatusSchema, currentRace } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { getTestDb } from '../testing/index.ts';
import { raceStoodInSql } from './person-race.ts';

const ELECTION_DAY = '2027-03-02';

describe('the race a person stands in now', () => {
  it('is the shared rule: both give one answer for every status, around the end of the election', async () => {
    const db = getTestDb();
    const moments = [
      '2027-03-01T12:00:00.000Z',
      '2027-03-03T11:59:59.000Z',
      '2027-03-03T12:00:00.000Z',
    ];
    const statuses = CandidacyStatusSchema.options;
    const seen = new Set<boolean>();
    for (const moment of moments) {
      const now = new Date(moment);
      const { rows } = await db.execute<{ status: (typeof statuses)[number]; stands: boolean }>(sql`
        select c.status, ${raceStoodInSql('c', 'e', now)} as stands
        from unnest(${sql.param([...statuses])}::text[]) as c(status),
             (select ${ELECTION_DAY}::date as election_date) e`);
      expect(rows).toHaveLength(statuses.length);
      for (const { status, stands } of rows) {
        const race = { status, electionDate: ELECTION_DAY };
        expect(stands, `${status} at ${moment}`).toBe(
          currentRace({ candidacies: [race] }, now) !== null,
        );
        seen.add(stands);
      }
    }
    expect(seen).toEqual(new Set([true, false]));
  });
});
