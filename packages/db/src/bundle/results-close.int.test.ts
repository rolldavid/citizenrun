import { civicId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../client.ts';
import {
  getTestDb,
  insertBundleChange,
  insertCandidacy,
  insertDataBundle,
  insertDeclaration,
  insertPerson,
  insertResult,
} from '../testing/index.ts';
import { stageResult, zzElection } from './match.fixtures.ts';
import type { ZzElection } from './match.fixtures.ts';
import { closeFromResults } from './results-close.ts';

// PIPE-loader-results-close: certified results this bundle inserted or changed
// close the election's candidacies and end the office's declarations.

const TODAY = '2027-01-15';
const NOW = new Date('2027-01-15T18:00:00Z');
const ELECTION_DATE = '2026-11-03';
const RESULTS_URL = 'https://example.test/zz-results';

type Entry = { name: string; party: string | null; votes: number; winner: boolean };

let db: Db;
let zz: ZzElection;
let line = 0;

beforeEach(async () => {
  db = getTestDb();
  line = 0;
  zz = await zzElection(db, { today: TODAY, electionDate: ELECTION_DATE, window: 'none' });
});

async function candidate(name: string): Promise<string> {
  const [first = null, last = null] = name.split(' ');
  const person = await insertPerson(db, { name, firstName: first, lastName: last });
  const candidacy = await insertCandidacy(db, { personId: person.id, electionId: zz.electionId });
  return candidacy.id;
}

/**
 * A result of the fixture election staged in a new bundle, recorded as inserted by it unless
 * `recorded` is false. Returns the bundle id and the result's source key.
 */
async function resultBundle(
  entries: readonly Entry[],
  options: {
    certified?: boolean;
    recorded?: boolean;
    kind?: 'general' | 'primary';
    electionId?: string;
    seat?: string;
    sourceKey?: string;
  } = {},
): Promise<{ bundleId: string; sourceKey: string }> {
  const bundle = await insertDataBundle(db);
  const kind = options.kind ?? 'general';
  const result = await insertResult(db, {
    officeId: zz.officeId,
    electionId: options.electionId ?? zz.electionId,
    electionDate: ELECTION_DATE,
    kind,
    seat: options.seat ?? null,
    ...(options.sourceKey === undefined ? {} : { sourceKey: options.sourceKey }),
    certified: options.certified ?? true,
    candidates: [...entries],
    sourceUrl: RESULTS_URL,
  });
  line += 1;
  await stageResult(db, bundle.id, line, result.id, {
    source_key: result.sourceKey,
    office_key: zz.officeSlug,
    election_date: ELECTION_DATE,
    kind,
    candidates: [...entries],
    certified: options.certified ?? true,
  });
  if (options.recorded ?? true) {
    await insertBundleChange(db, {
      bundleId: bundle.id,
      tableName: 'results',
      rowKey: { id: result.id },
      op: 'insert',
      before: null,
    });
  }
  return { bundleId: bundle.id, sourceKey: result.sourceKey };
}

async function statusOf(candidacyId: string) {
  const [row] = await db.execute<{ status: string; status_history: unknown }>(
    sql`select status, status_history from candidacies where id = ${candidacyId}::uuid`,
    'objects',
  );
  return row;
}

async function changeCount(bundleId: string, table: string): Promise<number> {
  const [row] = await db.execute<{ n: number }>(
    sql`select count(*)::int as n from bundle_changes
        where bundle_id = ${bundleId}::uuid and table_name = ${table}`,
    'objects',
  );
  return row?.n ?? -1;
}

describe('closeFromResults', () => {
  it('a certified result sets won and lost and counts results_closed', async () => {
    const winner = await candidate('Jane Winner');
    const loser = await candidate('John Loser');
    const { bundleId } = await resultBundle([
      { name: 'WINNER, JANE', party: null, votes: 900, winner: true },
      { name: 'John Loser', party: null, votes: 400, winner: false },
    ]);
    expect(await closeFromResults(db, bundleId, { now: NOW, today: TODAY })).toBe(2);
    expect(await statusOf(winner)).toEqual({
      status: 'won',
      status_history: [{ status: 'won', on: ELECTION_DATE, source_url: RESULTS_URL }],
    });
    expect(await statusOf(loser)).toEqual({
      status: 'lost',
      status_history: [{ status: 'lost', on: ELECTION_DATE, source_url: RESULTS_URL }],
    });
    expect(await changeCount(bundleId, 'candidacies')).toBe(2);
  });

  it('a result of someone the lists had lost takes that withdrawal out of their history', async () => {
    const step = (status: string, more = {}) => ({
      status,
      on: '2026-08-01',
      source_url: null,
      ...more,
    });
    const absent = await candidate('Jane Winner');
    const withdrew = await candidate('John Loser');
    const set = (id: string, history: readonly unknown[]) =>
      db.execute(
        sql`update candidacies set status = 'withdrawn', status_history = ${JSON.stringify(history)}::jsonb
            where id = ${id}::uuid`,
      );
    await set(absent, [step('filed'), step('withdrawn', { absent: true })]);
    await set(withdrew, [step('filed'), step('withdrawn')]);
    const { bundleId } = await resultBundle([
      { name: 'Jane Winner', party: null, votes: 900, winner: true },
      { name: 'John Loser', party: null, votes: 4, winner: false },
    ]);
    expect(await closeFromResults(db, bundleId, { now: NOW, today: TODAY })).toBe(2);
    const result = (status: string) => ({ status, on: ELECTION_DATE, source_url: RESULTS_URL });
    expect((await statusOf(absent))?.status_history).toEqual([step('filed'), result('won')]);
    expect((await statusOf(withdrew))?.status_history).toEqual([
      step('filed'),
      step('withdrawn'),
      result('lost'),
    ]);
  });

  it('two seats of one day close the candidacies of both, and who won either has won', async () => {
    const both = await candidate('Jane Winner');
    const other = await candidate('Rosa Second');
    const neither = await candidate('John Loser');
    const votes = (name: string, winner: boolean): Entry => ({
      name,
      party: null,
      votes: winner ? 900 : 400,
      winner,
    });
    const full = await resultBundle([votes('Jane Winner', true), votes('John Loser', false)], {
      seat: 'seat-1',
    });
    const short = await resultBundle(
      [votes('Rosa Second', true), votes('Jane Winner', false), votes('John Loser', false)],
      { seat: 'short-term' },
    );
    expect(await closeFromResults(db, full.bundleId, { now: NOW, today: TODAY })).toBe(2);
    expect(await closeFromResults(db, short.bundleId, { now: NOW, today: TODAY })).toBe(1);
    expect((await statusOf(both))?.status).toBe('won');
    expect((await statusOf(other))?.status).toBe('won');
    expect((await statusOf(neither))?.status).toBe('lost');
    // Corrected: the other contest no longer names them, so the loss stands.
    await db.execute(
      sql`update results set candidates = '[]' where source_key = ${full.sourceKey}`,
      'objects',
    );
    expect(await closeFromResults(db, short.bundleId, { now: NOW, today: TODAY })).toBe(1);
    expect((await statusOf(both))?.status).toBe('lost');
  });

  it('a contest that comes back by seat closes nothing twice and asks about no name again', async () => {
    const winner = await candidate('Jane Winner');
    const entries: Entry[] = [
      { name: 'Jane Winner', party: null, votes: 900, winner: true },
      { name: 'Zed Nobody', party: null, votes: 12, winner: false },
    ];
    const ended = await insertDeclaration(db, {
      officeId: zz.officeId,
      electionId: zz.electionId,
    });
    const before = await resultBundle(entries, { sourceKey: 'fixture-board|2026-11-03|general|' });
    await closeFromResults(db, before.bundleId, { now: NOW, today: TODAY });
    const read = () =>
      db.execute(
        sql`select (select count(*)::int from unmatched_filings) as asked,
                   (select ended_at from declarations where id = ${ended.id}::uuid) as ended,
                   (select jsonb_array_length(status_history) from candidacies
                    where id = ${winner}::uuid) as steps`,
        'objects',
      );
    const first = await read();
    expect(first).toMatchObject([{ asked: 1, steps: 1 }]);
    await db.execute(sql`delete from results where source_key = ${before.sourceKey}`);
    const after = await resultBundle(entries, {
      sourceKey: `${before.sourceKey}|ward-1`,
      seat: 'ward-1',
    });
    const later = new Date('2027-01-16T18:00:00Z');
    expect(await closeFromResults(db, after.bundleId, { now: later, today: TODAY })).toBe(0);
    expect(await read()).toEqual(first);
  });

  it('an unofficial result changes nothing', async () => {
    const winner = await candidate('Jane Winner');
    const { bundleId } = await resultBundle(
      [{ name: 'Jane Winner', party: null, votes: 900, winner: true }],
      { certified: false },
    );
    const declaration = await insertDeclaration(db, {
      officeId: zz.officeId,
      electionId: zz.electionId,
    });
    expect(await closeFromResults(db, bundleId, { now: NOW, today: TODAY })).toBe(0);
    expect((await statusOf(winner))?.status).toBe('filed');
    const [open] = await db.execute<{ open: boolean }>(
      sql`select ended_at is null as open from declarations where id = ${declaration.id}::uuid`,
      'objects',
    );
    expect(open?.open).toBe(true);
  });

  it('an unmatched name writes one result row with the result| key, once', async () => {
    await candidate('Jane Winner');
    const entries = [{ name: 'Zed Nobody', party: 'green', votes: 12, winner: false }];
    const first = await resultBundle(entries);
    expect(await closeFromResults(db, first.bundleId, { now: NOW, today: TODAY })).toBe(0);
    const key = `result|${first.sourceKey}|Zed Nobody`;
    const rows = await db.execute(
      sql`select id, filing_key, kind, source, state, raw, reason from unmatched_filings`,
      'objects',
    );
    expect(rows).toEqual([
      {
        id: civicId('unmatched_filings', key),
        filing_key: key,
        kind: 'result',
        source: 'results',
        state: 'ZZ',
        raw: {
          name: 'Zed Nobody',
          party: 'green',
          votes: 12,
          winner: false,
          office_key: zz.officeSlug,
          election_date: ELECTION_DATE,
          kind: 'general',
          source_url: RESULTS_URL,
        },
        reason: null,
      },
    ]);
    expect(await changeCount(first.bundleId, 'unmatched_filings')).toBe(1);
    // The same result read again by another bundle leaves the key as it is.
    const again = (await insertDataBundle(db)).id;
    await stageResult(db, again, 99, civicId('results', first.sourceKey), {
      source_key: first.sourceKey,
      office_key: zz.officeSlug,
    });
    await insertBundleChange(db, {
      bundleId: again,
      tableName: 'results',
      rowKey: { id: civicId('results', first.sourceKey) },
      op: 'update',
      before: { certified: false },
    });
    expect(await closeFromResults(db, again, { now: NOW, today: TODAY })).toBe(0);
    const [count] = await db.execute<{ n: number }>(
      sql`select count(*)::int as n from unmatched_filings`,
      'objects',
    );
    expect(count?.n).toBe(1);
    expect(await changeCount(again, 'unmatched_filings')).toBe(0);
  });

  it('declarations of the election end, and null-election declarations end only for a general', async () => {
    const sameElection = await insertDeclaration(db, {
      officeId: zz.officeId,
      electionId: zz.electionId,
    });
    const noElection = await insertDeclaration(db, {
      officeId: zz.officeId,
      createdAt: new Date('2026-06-01T12:00:00Z'),
    });
    const otherOffice = await zzElection(db, {
      today: TODAY,
      electionDate: ELECTION_DATE,
      window: 'none',
    });
    const elsewhere = await insertDeclaration(db, { officeId: otherOffice.officeId });
    const { bundleId } = await resultBundle([]);
    await closeFromResults(db, bundleId, { now: NOW, today: TODAY });
    const ended = await db.execute<{ id: string; ended: boolean }>(
      sql`select id, ended_at is not null as ended from declarations`,
      'objects',
    );
    const endedOf = (id: string): boolean | undefined => ended.find((d) => d.id === id)?.ended;
    expect(endedOf(sameElection.id)).toBe(true);
    expect(endedOf(noElection.id)).toBe(true);
    expect(endedOf(elsewhere.id)).toBe(false);
    const declarationChanges = await db.execute<{ row_key: unknown; before: unknown }>(
      sql`select row_key, before from bundle_changes
          where bundle_id = ${bundleId}::uuid and table_name = 'declarations' order by id`,
      'objects',
    );
    expect(declarationChanges).toHaveLength(2);
    for (const change of declarationChanges) {
      expect(change.before).toEqual({ ended_at: null });
    }

    const primary = await zzElection(db, {
      today: TODAY,
      officeId: zz.officeId,
      jurisdictionId: zz.jurisdictionId,
      districtId: zz.districtId,
      electionDate: '2026-08-04',
      kind: 'primary',
      window: 'none',
    });
    await db.execute(sql`update declarations set ended_at = null`);
    const primaryResult = await insertResult(db, {
      officeId: zz.officeId,
      electionId: primary.electionId,
      electionDate: '2026-08-04',
      kind: 'primary',
      certified: true,
      candidates: [],
    });
    const primaryBundle = await insertDataBundle(db);
    await stageResult(db, primaryBundle.id, 1, primaryResult.id, {
      source_key: primaryResult.sourceKey,
      office_key: zz.officeSlug,
    });
    await insertBundleChange(db, {
      bundleId: primaryBundle.id,
      tableName: 'results',
      rowKey: { id: primaryResult.id },
      op: 'insert',
      before: null,
    });
    await closeFromResults(db, primaryBundle.id, { now: NOW, today: TODAY });
    const afterPrimary = await db.execute<{ id: string; ended: boolean }>(
      sql`select id, ended_at is not null as ended from declarations`,
      'objects',
    );
    expect(afterPrimary.every((d) => !d.ended)).toBe(true);
  });

  it('a changed result ends no declaration with no election made after the day of its vote', async () => {
    // The place keeps the time of Honolulu, where the day of the vote ends at 10:00 UTC.
    await db.execute(
      sql`update jurisdictions set timezone = 'Pacific/Honolulu' where id = ${zz.jurisdictionId}::uuid`,
    );
    const madeAt = async (at: string): Promise<string> =>
      (await insertDeclaration(db, { officeId: zz.officeId, createdAt: new Date(at) })).id;
    await madeAt('2026-06-01T12:00:00Z');
    await madeAt('2026-11-04T09:59:00Z');
    const nextDay = await madeAt('2026-11-04T10:00:00Z');
    const later = await madeAt('2026-12-20T12:00:00Z');
    const open = async (): Promise<string[]> =>
      (
        await db.execute<{ id: string }>(
          sql`select id from declarations where ended_at is null order by created_at`,
          'objects',
        )
      ).map(({ id }) => id);
    const { bundleId, sourceKey } = await resultBundle([]);
    await closeFromResults(db, bundleId, { now: NOW, today: TODAY });
    expect(await open()).toEqual([nextDay, later]);

    // The next edition corrects the same certified result.
    const again = (await insertDataBundle(db)).id;
    const id = civicId('results', sourceKey);
    await stageResult(db, again, 99, id, { source_key: sourceKey, office_key: zz.officeSlug });
    await insertBundleChange(db, {
      bundleId: again,
      tableName: 'results',
      rowKey: { id },
      op: 'update',
      before: { total_votes: 1 },
    });
    await closeFromResults(db, again, { now: NOW, today: TODAY });
    expect(await open()).toEqual([nextDay, later]);
    expect(await changeCount(again, 'declarations')).toBe(0);
  });

  it('a result not inserted or changed by this bundle is not read', async () => {
    const winner = await candidate('Jane Winner');
    const { bundleId } = await resultBundle(
      [{ name: 'Jane Winner', party: null, votes: 900, winner: true }],
      { recorded: false },
    );
    expect(await closeFromResults(db, bundleId, { now: NOW, today: TODAY })).toBe(0);
    expect((await statusOf(winner))?.status).toBe('filed');
  });

  it('an equal status writes nothing', async () => {
    const winner = await candidate('Jane Winner');
    await db.execute(
      sql`update candidacies set status = 'won', status_history = '[{"status":"won","on":"2026-11-03","source_url":null}]'
          where id = ${winner}::uuid`,
    );
    const { bundleId } = await resultBundle([
      { name: 'Jane Winner', party: null, votes: 900, winner: true },
    ]);
    expect(await closeFromResults(db, bundleId, { now: NOW, today: TODAY })).toBe(0);
    expect(await changeCount(bundleId, 'candidacies')).toBe(0);
    expect((await statusOf(winner))?.status_history).toHaveLength(1);
  });

  it('a person with two candidacies in the election closes the one of the entry party', async () => {
    const person = await insertPerson(db, {
      name: 'Jane Winner',
      firstName: 'Jane',
      lastName: 'Winner',
    });
    const dem = await insertCandidacy(db, {
      personId: person.id,
      electionId: zz.electionId,
      party: 'democratic',
    });
    const green = await insertCandidacy(db, {
      personId: person.id,
      electionId: zz.electionId,
      party: 'green',
    });
    const { bundleId } = await resultBundle([
      { name: 'Jane Winner', party: 'green', votes: 900, winner: true },
    ]);
    expect(await closeFromResults(db, bundleId, { now: NOW, today: TODAY })).toBe(1);
    expect((await statusOf(green.id))?.status).toBe('won');
    expect((await statusOf(dem.id))?.status).toBe('filed');
  });
});
