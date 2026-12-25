import { civicId } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureBundleInput, FixtureRows } from '../testing/index.ts';
import { refreshOfficeSearch } from '../sql/office-search.ts';
import { revertBundle } from './revert.ts';

// TEST-bundle-loader: PIPE-loader-completeness on fixture ZZ bundles. Twenty
// offices, so one track or office fewer stays inside the shrink gate: the first is built complete,
// the second partial, the third and the rest minimal (only a low deadline), the fourth a placeholder.

const DEADLINE = '2027-03-04';
const DAY_MS = 24 * 60 * 60 * 1000;
/** The fixture day whose bundle closes every track on DEADLINE (zzBundle: election today + 200, close 100 days before). */
const TODAY = new Date(Date.parse(`${DEADLINE}T00:00:00Z`) - 100 * DAY_MS)
  .toISOString()
  .slice(0, 10);
const NOW = new Date(`${TODAY}T06:00:00Z`);
const LATER = new Date(Date.parse(`${TODAY}T06:00:00Z`) + DAY_MS);
const LAST = new Date(Date.parse(`${TODAY}T06:00:00Z`) + 2 * DAY_MS);
const CHECKED = '2026-11-20T00:00:00.000Z';
const SOURCE = 'https://example.test/fixture-office-proof';

const COMPLETE = 'zz-fixture-seat-001';
const PARTIAL = 'zz-fixture-seat-002';
const MINIMAL = 'zz-fixture-seat-003';
const PLACEHOLDER = 'zz-fixture-seat-004';

type Row = Record<string, unknown>;

function proof(confidence: 'high' | 'medium' | 'low') {
  return { source_url: SOURCE, quote: 'Fixture proof quote', confidence, checked_at: CHECKED };
}

function rowsOf(files: FixtureRows, file: keyof FixtureRows): Row[] {
  const found = files[file];
  if (found === undefined) throw new Error(`No ${file} rows.`);
  return found;
}

function officeRow(files: FixtureRows, slug: string): Row {
  const found = rowsOf(files, 'offices').find((row) => row.slug === slug);
  if (found === undefined) throw new Error(`No office ${slug}.`);
  return found;
}

/** The track of the office's one election. */
function trackOf(files: FixtureRows, slug: string): Row {
  const election = rowsOf(files, 'elections').find((row) => row.office_key === slug);
  const found = rowsOf(files, 'filing_tracks').find(
    (row) => row.election_key === election?.source_key,
  );
  if (found === undefined) throw new Error(`No track of ${slug}.`);
  return found;
}

/** Twenty ZZ offices in the zone `zone`, the first four shaped as the header says. */
function bundle(zone: string | null = null): FixtureRows {
  const files = zzBundle({ today: TODAY, offices: 20, electionsPerOffice: 1 });
  for (const row of rowsOf(files, 'jurisdictions')) row.timezone = zone;
  Object.assign(officeRow(files, COMPLETE), {
    filing_fee_cents: 0, // a real zero is known
    signatures_required: 100,
    where_to_file: 'Fixture County Clerk',
    pay_annual_cents: 1_200_000,
    field_meta: {
      filing_fee_cents: proof('high'),
      signatures_required: proof('medium'),
      where_to_file: proof('high'),
      pay_annual_cents: proof('medium'),
    },
  });
  Object.assign(trackOf(files, COMPLETE), { confidence: 'high', quote: 'Fixture rule quote' });
  Object.assign(officeRow(files, PARTIAL), {
    filing_fee_cents: 5000,
    pay_amount_cents: 30_000,
    pay_period: 'meeting',
    field_meta: { filing_fee_cents: proof('high'), pay_amount_cents: proof('high') },
  });
  officeRow(files, PLACEHOLDER).placeholder = true;
  return files;
}

function version(minute: number): string {
  return fixtureVersion(`${TODAY}T06:${String(minute).padStart(2, '0')}:00Z`, 'full');
}

function input(minute: number, files: FixtureRows): FixtureBundleInput {
  return { version: version(minute), files: structuredClone(files), geometry: zzGeometry() };
}

async function load(minute: number, files: FixtureRows, now: Date): Promise<string> {
  const { bundleId, result } = await loadFixture(getTestDb(), input(minute, files), { now });
  expect(result.status).toBe('loaded');
  return bundleId;
}

async function labels(): Promise<Record<string, string | null>> {
  const rows = await getTestDb().execute<{ slug: string; completeness: string | null }>(
    sql`select slug, completeness from offices order by slug`,
    'objects',
  );
  return Object.fromEntries(rows.map((row) => [row.slug, row.completeness]));
}

async function label(slug: string): Promise<string | null> {
  return (await labels())[slug] ?? null;
}

/** The completeness rows of a load's bundle_changes, by office slug. */
async function labelChanges(bundleId: string): Promise<{ slug: string; before: unknown }[]> {
  return getTestDb().execute(
    sql`select o.slug, c.before from bundle_changes c join offices o on o.id = (c.row_key ->> 'id')::uuid
        where c.bundle_id = ${bundleId}::uuid and c.table_name = 'offices' and c.before ? 'completeness'
        order by o.slug`,
    'objects',
  );
}

async function nullLabels(): Promise<number> {
  const [row] = await getTestDb().execute<{ n: number }>(
    sql`select count(*)::int as n from offices where retired_at is null and completeness is null`,
    'objects',
  );
  return row?.n ?? -1;
}

/** Every office row as JSON, by slug. */
async function officeRows(): Promise<Record<string, Row>> {
  const rows = await getTestDb().execute<{ slug: string; row: Row }>(
    sql`select o.slug, to_jsonb(o) - 'search' as row from offices o order by o.slug`,
    'objects',
  );
  return Object.fromEntries(rows.map((row) => [row.slug, row.row]));
}

beforeEach(async () => {
  await resetStorage();
});

describe('the completeness step', () => {
  it('every office gets a label on the first revision 5 load', async () => {
    const bundleId = await load(0, bundle(), NOW);
    const found = await labels();
    expect(found[COMPLETE]).toBe('complete');
    expect(found[PARTIAL]).toBe('partial');
    expect(found[MINIMAL]).toBe('minimal');
    expect(found[PLACEHOLDER]).toBe('minimal');
    expect(await nullLabels()).toBe(0);
    // One change row per office labelled, each holding only the old (null) label.
    const changes = await labelChanges(bundleId);
    expect(changes).toHaveLength(20);
    expect(
      changes.every((change) => JSON.stringify(change.before) === '{"completeness":null}'),
    ).toBe(true);
  });

  it('a changed track recomputes its office', async () => {
    const files = bundle();
    await load(0, files, NOW);
    const before = await officeRows();
    const second = structuredClone(files);
    Object.assign(trackOf(second, COMPLETE), { confidence: 'low' });
    const bundleId = await load(1, second, LATER);
    expect(await label(COMPLETE)).toBe('partial');
    expect(await labelChanges(bundleId)).toEqual([
      { slug: COMPLETE, before: { completeness: 'complete' } },
    ]);
    const after = await officeRows();
    for (const slug of [PARTIAL, MINIMAL, PLACEHOLDER]) {
      expect(after[slug], slug).toEqual(before[slug]);
    }
  });

  it("a load and an administrator's title correction never wait for each other in a circle", async () => {
    const db = getTestDb();
    const files = bundle();
    await load(0, files, NOW);
    // The load writes a new word, and later the label of another office.
    const second = structuredClone(files);
    Object.assign(officeRow(second, MINIMAL), { title: 'Fixture Quillfeather Warden' });
    Object.assign(trackOf(second, COMPLETE), { confidence: 'low' });
    const waits = async (): Promise<boolean> => {
      const [row] = await db.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`,
        'objects',
      );
      return (row?.n ?? 0) > 0;
    };
    const loading = await db.transaction(async (tx) => {
      const [office] = await tx.execute<{ id: string }>(
        sql`select id from offices where slug = ${COMPLETE} for update`,
        'objects',
      );
      const running = load(1, second, LATER);
      running.catch(() => undefined);
      await expect.poll(waits, { timeout: 30_000 }).toBe(true);
      await tx.execute(
        sql`update offices set title = 'Fixture Quillfeather Keeper' where slug = ${COMPLETE}`,
      );
      await refreshOfficeSearch(tx, [office?.id ?? '']);
      // As a function: a promise returned from here would be waited for before the commit.
      return () => running;
    });
    await loading();
    const words = await db.execute<{ word: string }>(
      sql`select word from search_words where word in ('quillfeath', 'warden', 'keeper') order by word`,
      'objects',
    );
    expect(words.map((row) => row.word)).toEqual(['keeper', 'quillfeath', 'warden']);
  });

  it('a deleted track recomputes its office', async () => {
    const files = bundle();
    await load(0, files, NOW);
    const second = structuredClone(files);
    const gone = trackOf(second, COMPLETE);
    second.filing_tracks = rowsOf(second, 'filing_tracks').filter((row) => row !== gone);
    const bundleId = await load(1, second, LATER);
    // The election keeps a future date with no deadline: the deadline is not known.
    expect(await label(COMPLETE)).toBe('partial');
    expect((await labelChanges(bundleId)).map((change) => change.slug)).toEqual([COMPLETE]);
  });

  it('the same bundle twice writes nothing', async () => {
    const files = bundle();
    await load(0, files, NOW);
    const before = await officeRows();
    const bundleId = await load(1, files, LATER);
    expect(await labelChanges(bundleId)).toEqual([]);
    expect(await officeRows()).toEqual(before);
  });

  it('retired offices are skipped', async () => {
    const files = bundle();
    await load(0, files, NOW);
    const second = structuredClone(files);
    const elections = rowsOf(second, 'elections')
      .filter((row) => row.office_key === COMPLETE)
      .map((row) => row.source_key);
    second.offices = rowsOf(second, 'offices').filter((row) => row.slug !== COMPLETE);
    second.office_powers = rowsOf(second, 'office_powers').filter(
      (row) => row.office_key !== COMPLETE,
    );
    second.elections = rowsOf(second, 'elections').filter((row) => row.office_key !== COMPLETE);
    second.filing_tracks = rowsOf(second, 'filing_tracks').filter(
      (row) => !elections.includes(row.election_key),
    );
    second.officeholders = rowsOf(second, 'officeholders').filter(
      (row) => row.office_key !== COMPLETE,
    );
    const bundleId = await load(1, second, LATER);
    const [office] = await getTestDb().execute<{
      retired_at: string | null;
      completeness: string | null;
    }>(
      sql`select retired_at::text as retired_at, completeness from offices where slug = ${COMPLETE}`,
      'objects',
    );
    expect(office?.retired_at).not.toBeNull();
    expect(office?.completeness).toBe('complete');
    expect(await labelChanges(bundleId)).toEqual([]);
  });

  it("today is the jurisdiction's day", async () => {
    const files = bundle('America/New_York');
    // 23:59:59 on the deadline in New York: filing is still open.
    await load(0, files, new Date('2027-03-05T04:59:59Z'));
    expect(await label(COMPLETE)).toBe('complete');
    const second = structuredClone(files);
    Object.assign(trackOf(second, COMPLETE), { checked_at: '2027-03-05T00:00:00.000Z' });
    // Midnight in New York: the deadline has passed and no later election has a known one.
    await load(1, second, new Date('2027-03-05T05:00:00Z'));
    expect(await label(COMPLETE)).toBe('partial');
  });

  it('a deadline or an election day that passed relabels an office no row of which was written', async () => {
    const files = bundle('America/New_York');
    await load(0, files, NOW);
    // Two days on, one office's election has no deadline on file: it is fileable until its day.
    const second = structuredClone(files);
    const general = rowsOf(second, 'elections').find((row) => row.office_key === PARTIAL);
    second.filing_tracks = rowsOf(second, 'filing_tracks').filter(
      (row) => row.election_key !== general?.source_key,
    );
    await load(1, second, LATER);
    expect(await label(COMPLETE)).toBe('complete');
    // The day of the deadline: still open.
    await load(2, second, new Date('2027-03-04T18:00:00Z'));
    expect(await label(COMPLETE)).toBe('complete');
    const bundleId = await load(3, second, new Date('2027-03-05T18:00:00Z'));
    expect(await label(COMPLETE)).toBe('partial');
    expect(await labelChanges(bundleId)).toEqual([
      { slug: COMPLETE, before: { completeness: 'complete' } },
    ]);
    const [written] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from bundle_changes
          where bundle_id = ${bundleId}::uuid and not (before ? 'completeness')`,
      'objects',
    );
    expect(written?.n).toBe(0);
    await revertBundle(getTestDb(), bundleId, new Date('2027-03-05T19:00:00Z'));
    expect(await label(COMPLETE)).toBe('complete');
    // The load before the reverted one is the last whose rows are in place, a day and more ago.
    await load(4, second, new Date('2027-03-09T18:00:00Z'));
    expect(await label(COMPLETE)).toBe('partial');
  });

  it('a pause of weeks between two loads leaves no label of a passed deadline', async () => {
    const files = bundle();
    await load(0, files, NOW);
    await load(1, files, new Date('2027-05-20T18:00:00Z'));
    expect(await label(COMPLETE)).toBe('partial');
  });

  it('an election that moves to another office relabels the office it left', async () => {
    const files = bundle();
    const own = rowsOf(files, 'elections').find((row) => row.office_key === COMPLETE);
    if (own === undefined) throw new Error('No election.');
    own.election_date = '2027-06-30';
    await load(0, files, NOW);
    expect(await label(COMPLETE)).toBe('complete');
    const second = structuredClone(files);
    const moved = rowsOf(second, 'elections').find((row) => row.source_key === own.source_key);
    Object.assign(moved ?? {}, { office_key: PARTIAL });
    const bundleId = await load(1, second, LATER);
    expect(await label(COMPLETE)).toBe('partial');
    await revertBundle(getTestDb(), bundleId, LAST);
    expect(await label(COMPLETE)).toBe('complete');
  });

  it('the label does not move changed_at', async () => {
    const files = bundle();
    await load(0, files, NOW);
    const id = civicId('offices', PARTIAL);
    // An office loaded before revision 5 has no label.
    await getTestDb().execute(sql`update offices set completeness = null where id = ${id}::uuid`);
    const before = await officeRows();
    await load(1, files, LATER);
    const after = await officeRows();
    expect(after[PARTIAL]?.completeness).toBe('partial');
    expect(after[PARTIAL]?.changed_at).toEqual(before[PARTIAL]?.changed_at);
    for (const slug of Object.keys(before)) {
      if (slug !== PARTIAL) {
        expect(after[slug], slug).toEqual(before[slug]);
      }
    }
  });

  it('revert restores the labels', async () => {
    const files = bundle();
    await load(0, files, NOW);
    const second = structuredClone(files);
    Object.assign(trackOf(second, COMPLETE), { confidence: 'low' });
    const bundleId = await load(1, second, LATER);
    expect(await label(COMPLETE)).toBe('partial');
    await revertBundle(getTestDb(), bundleId, LAST);
    expect(await label(COMPLETE)).toBe('complete');
    expect(await nullLabels()).toBe(0);
  });

  it('a revert of the first load puts every label back to null', async () => {
    const bundleId = await load(0, bundle(), NOW);
    await revertBundle(getTestDb(), bundleId, LATER);
    const [row] = await getTestDb().execute<{ n: number }>(
      sql`select count(*)::int as n from offices where completeness is not null`,
      'objects',
    );
    expect(row?.n).toBe(0);
  });
});
