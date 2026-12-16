import {
  fixtureEnqueue,
  fixtureVersion,
  getTestDb,
  insertDataBundle,
} from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { olderFilingsLoading, pendingMatchesBefore, versionTime } from './match-order.ts';

// The order of loads and filing matches (J-bundle.load step 3, J-filings.match step 1).

const NOW = new Date('2027-01-15T08:00:00Z');

function at(time: string, kind: 'full' | 'filings'): string {
  return fixtureVersion(`2027-01-15T${time}Z`, kind);
}

async function loaded(
  version: string,
  options: { kind?: 'full' | 'filings'; matched?: boolean; job?: 'open' | 'dead' | 'none' } = {},
): Promise<string> {
  const row = await insertDataBundle(getTestDb(), {
    version,
    kind: options.kind ?? 'full',
    status: 'loaded',
    loadedAt: NOW,
    stats: options.matched === true ? { matched_at: NOW.toISOString() } : null,
  });
  const job = options.job ?? 'open';
  if (job !== 'none') {
    const id = await (
      await fixtureEnqueue()
    )('filings.match', {
      bundleId: row.id,
      approved: false,
    });
    if (job === 'dead') {
      await getTestDb().execute(
        sql`update pgboss.job set state = 'failed'::pgboss.job_state where id = ${id}::uuid`,
      );
    }
  }
  return row.id;
}

describe('the order of loads and filing matches', () => {
  it('the version time is the first 16 characters', () => {
    expect(versionTime('20270115T060000Z-full')).toBe('20270115T060000Z');
    expect(versionTime('20270115T060000Z-filings')).toBe('20270115T060000Z');
  });

  it('an older loaded bundle with an open match job is pending', async () => {
    const pending = await loaded(at('06:00:00', 'full'));
    const filingsPending = await loaded(at('06:30:00', 'filings'), { kind: 'filings' });
    await loaded(at('06:10:00', 'full'), { matched: true });
    await loaded(at('06:20:00', 'full'), { job: 'none' });
    await loaded(at('06:40:00', 'full'), { job: 'dead' });
    await loaded(at('09:00:00', 'full'));
    await insertDataBundle(getTestDb(), {
      version: 'sample-20270101T000000Z-full',
      status: 'loaded',
      loadedAt: NOW,
    });
    const self = { id: '0190a000-0000-7000-8000-000000000001', version: at('07:00:00', 'full') };
    expect(await pendingMatchesBefore(getTestDb(), self)).toEqual([pending, filingsPending]);
  });

  it('a bundle is never pending before itself', async () => {
    const version = at('06:00:00', 'full');
    const id = await loaded(version);
    expect(await pendingMatchesBefore(getTestDb(), { id, version })).toEqual([]);
  });

  it('an older filings bundle still loading holds a filings bundle back', async () => {
    const db = getTestDb();
    const self = { id: '0190a000-0000-7000-8000-000000000002', version: at('07:00:00', 'filings') };
    expect(await olderFilingsLoading(db, self)).toBe(false);
    await insertDataBundle(db, {
      version: at('08:00:00', 'filings'),
      kind: 'filings',
      status: 'loading',
    });
    await insertDataBundle(db, { version: at('06:00:00', 'full'), status: 'loading' });
    await insertDataBundle(db, {
      version: at('05:00:00', 'filings'),
      kind: 'filings',
      status: 'loaded',
    });
    expect(await olderFilingsLoading(db, self)).toBe(false);
    await insertDataBundle(db, {
      version: at('06:30:00', 'filings'),
      kind: 'filings',
      status: 'loading',
    });
    expect(await olderFilingsLoading(db, self)).toBe(true);
  });
});
