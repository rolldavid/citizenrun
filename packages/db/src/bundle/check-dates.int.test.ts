import {
  NEAR_DEADLINE_DAYS,
  STORED_CHECK_LAG_HOURS,
  createLogger,
  isNearDeadline,
} from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  captureLogs,
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { CHECK_SLOT_HOURS, mayStay, nearDeadline, slotStart } from './check-dates.ts';
import { KEY_COLUMNS, LOADER_COLUMNS, beforeObject, rowKeyObject } from './columns.ts';
import type { LoaderTable } from './columns.ts';
import { revertBundle } from './load.ts';
import { clearStaging } from './stage.ts';

// The check times of rows whose facts stay (D-1119).

const TODAY = '2027-01-15';
const START = Date.parse('2027-01-15T06:00:00.000Z');
const HOUR = 3_600_000;
const FIRST_CHECK = '2027-01-15T00:00:00.000Z';
const TABLES = ['offices', 'office_powers', 'elections', 'filing_tracks'] as const;

type Row = Record<string, unknown>;

function rowsOf(files: FixtureRows, file: keyof FixtureRows): Row[] {
  const found = files[file];
  if (found === undefined) {
    throw new Error(`No ${file} rows.`);
  }
  return found;
}

const proof = (checkedAt = FIRST_CHECK) => ({
  source_url: 'https://example.test/fixture-proof',
  quote: 'Fixture proof quote, "checked_at": "2020-01-01T00:00:00.000Z" as printed',
  confidence: 'high',
  checked_at: checkedAt,
});

/** The fixture bundle with a check on every office, power and election, and no track near its deadline. */
function edition(offices = 20): FixtureRows {
  const files = zzBundle({ today: TODAY, offices });
  for (const office of rowsOf(files, 'offices')) {
    Object.assign(office, { filing_fee_cents: 2500, field_meta: { filing_fee_cents: proof() } });
  }
  for (const power of rowsOf(files, 'office_powers')) {
    power.checked_at = FIRST_CHECK;
  }
  for (const election of rowsOf(files, 'elections')) {
    election.field_meta = { election_date: proof() };
  }
  for (const track of rowsOf(files, 'filing_tracks')) {
    Object.assign(track, { opens_on: '2026-02-01', closes_on: '2026-03-01' });
  }
  return files;
}

/** The same rows with every check time `hours` later. */
function checkedAgain(files: FixtureRows, hours: number): FixtureRows {
  return JSON.parse(
    JSON.stringify(files).replace(
      /"checked_at":"([^"]+)"/g,
      (_text, at: string) =>
        `"checked_at":"${new Date(Date.parse(at) + hours * HOUR).toISOString()}"`,
    ),
  ) as FixtureRows;
}

/** Loads `files` as the edition of `hours` after the first; the updates it made and the rows it left waiting. */
async function load(files: FixtureRows, hours: number) {
  const at = new Date(START + hours * HOUR);
  const logs = captureLogs();
  logs.clear();
  const { result, bundleId } = await loadFixture(
    getTestDb(),
    {
      version: fixtureVersion(at.toISOString(), 'full'),
      files: structuredClone(files),
      geometry: zzGeometry(),
    },
    {
      now: at,
      log: createLogger({ service: 'worker', level: 'info', sink: logs.sink }),
    },
  );
  expect(result.status).toBe('loaded');
  const rows = await getTestDb().execute<{ table_name: string; n: number }>(
    sql`select table_name, count(*)::int as n from bundle_changes
        where bundle_id = ${bundleId}::uuid and op = 'update' group by table_name`,
    'objects',
  );
  const progress = logs.lines
    .map((line) => line.parsed)
    .find((line) => line.step === 'check_dates_waiting');
  return {
    bundleId,
    updated: Object.fromEntries(rows.map((row) => [row.table_name, row.n])),
    waiting: Object.fromEntries(
      TABLES.flatMap((table) => {
        const n = progress?.[table];
        return n === undefined ? [] : [[table, n]];
      }),
    ),
  };
}

async function snapshot(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const table of Object.keys(LOADER_COLUMNS) as LoaderTable[]) {
    for (const row of await getTestDb().execute<{ key: Row; columns: unknown }>(
      sql`select ${rowKeyObject(table, 't')} as key, ${beforeObject(table, 't')} as columns
          from ${sql.identifier(table)} t`,
      'objects',
    )) {
      out[`${table} ${KEY_COLUMNS[table].map((key) => String(row.key[key])).join('|')}`] =
        row.columns;
    }
  }
  return out;
}

async function trackCheck(sourceKey: string): Promise<string | undefined> {
  const [row] = await getTestDb().execute<{ at: string }>(
    sql`select to_char(checked_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI') as at
        from filing_tracks where source_key = ${sourceKey}`,
    'objects',
  );
  return row?.at;
}

async function electionCheck(sourceKey: string): Promise<string | undefined> {
  const [row] = await getTestDb().execute<{ at: string }>(
    sql`select field_meta -> 'election_date' ->> 'checked_at' as at
        from elections where source_key = ${sourceKey}`,
    'objects',
  );
  return row?.at;
}

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('check times that moved alone', () => {
  it('are left as stored under the least limit, counted in the log, and all written at the greatest', async () => {
    const files = edition();
    await load(files, 0);
    const first = await snapshot();

    const under = await load(checkedAgain(files, CHECK_SLOT_HOURS - 1), 1);
    expect(under.updated).toEqual({});
    expect(under.waiting).toEqual({
      offices: 20,
      office_powers: 20,
      elections: 40,
      filing_tracks: 40,
    });
    expect(await snapshot()).toEqual(first);

    const past = await load(checkedAgain(files, STORED_CHECK_LAG_HOURS), 2);
    expect(past.updated).toEqual(under.waiting);
    expect(past.waiting).toEqual({});
    expect(await snapshot()).not.toEqual(first);

    // The first edition's rows come back as they were, and the load that left them reverts to nothing.
    await revertBundle(getTestDb(), past.bundleId, new Date(START + 3 * HOUR));
    expect(await snapshot()).toEqual(first);
  });

  it('a revert after a load that wrote a slice restores every row', async () => {
    const files = edition(60);
    await load(files, 0);
    const first = await snapshot();
    const slice = await load(checkedAgain(files, 72), 72);
    for (const table of TABLES) {
      const all = rowsOf(files, table).length;
      expect((slice.updated[table] ?? 0) + Number(slice.waiting[table] ?? 0), table).toBe(all);
      expect(slice.updated[table], table).toBeGreaterThan(0);
      expect(slice.waiting[table], table).toBeGreaterThan(0);
    }
    await revertBundle(getTestDb(), slice.bundleId, new Date(START + 73 * HOUR));
    expect(await snapshot()).toEqual(first);
  });

  it('a changed value, source address, quote or confidence writes its row with the new check time', async () => {
    const files = edition();
    await load(files, 0);
    const again = checkedAgain(files, 1);
    const [byValue, bySource, byQuote, byConfidence] = rowsOf(again, 'filing_tracks') as [
      Row,
      Row,
      Row,
      Row,
    ];
    byValue.fee_cents = 1000;
    bySource.source_url = 'https://example.test/fixture-other-rule';
    byQuote.quote = 'Fixture other quote';
    byConfidence.confidence = 'medium';
    byConfidence.quote = 'Fixture quote';
    const [office] = rowsOf(again, 'offices') as [Row];
    office.field_meta = {
      filing_fee_cents: { ...proof('2027-01-15T01:00:00.000Z'), quote: 'Fixture other fee quote' },
    };
    const next = await load(again, 1);
    expect(next.updated).toEqual({ filing_tracks: 4, offices: 1 });
    expect(next.waiting).toMatchObject({ filing_tracks: 36, offices: 19 });
    for (const row of [byValue, bySource, byQuote, byConfidence]) {
      expect(await trackCheck(String(row.source_key))).toBe('2027-01-15T01:00');
    }
    const [stored] = await getTestDb().execute<{ meta: unknown }>(
      sql`select field_meta as meta from offices where source_key = ${String(office.source_key)}`,
      'objects',
    );
    expect(stored?.meta).toEqual(office.field_meta);
  });

  it('a time inside a disagreement or a second field counts by its own lag', async () => {
    const files = edition();
    const [office, other] = rowsOf(files, 'offices') as [Row, Row];
    for (const row of [office, other]) {
      row.signatures_required = 100;
      row.field_meta = {
        filing_fee_cents: {
          ...proof(),
          conflict: [
            {
              value: '3000',
              source_url: 'https://example.test/fixture-second',
              quote: null,
              checked_at: FIRST_CHECK,
            },
          ],
        },
        signatures_required: proof(),
      };
    }
    await load(files, 0);
    const again = structuredClone(files);
    // One office: the disagreement alone was read again, long after. The other: a field moved an hour.
    const conflicted = rowsOf(again, 'offices')[0] as Row & {
      field_meta: { filing_fee_cents: { conflict: { checked_at: string }[] } };
    };
    for (const item of conflicted.field_meta.filing_fee_cents.conflict) {
      item.checked_at = new Date(
        Date.parse(FIRST_CHECK) + STORED_CHECK_LAG_HOURS * HOUR,
      ).toISOString();
    }
    const moved = rowsOf(again, 'offices')[1] as Row & {
      field_meta: { signatures_required: { checked_at: string } };
    };
    moved.field_meta.signatures_required.checked_at = '2027-01-15T01:00:00.000Z';
    const next = await load(again, 1);
    expect(next.updated).toEqual({ offices: 1 });
    expect(next.waiting).toEqual({ offices: 1 });
  });

  it('a track that is open or closes within 30 days, and its election, take every check', async () => {
    const files = edition();
    const tracks = rowsOf(files, 'filing_tracks') as [Row, Row, Row, Row, Row, Row];
    const [soon, open, openNoClose, later, closed] = tracks;
    Object.assign(soon, { opens_on: null, closes_on: '2027-02-14' });
    Object.assign(open, { opens_on: '2027-01-10', closes_on: '2027-06-01' });
    Object.assign(openNoClose, { opens_on: '2027-01-10', closes_on: null });
    Object.assign(later, { opens_on: '2027-02-20', closes_on: '2027-03-20' });
    Object.assign(closed, { opens_on: '2026-12-01', closes_on: '2027-01-13' });
    await load(files, 0);
    const next = await load(checkedAgain(files, 1), 1);
    expect(next.updated).toEqual({ filing_tracks: 3, elections: 3 });
    for (const row of [soon, open, openNoClose]) {
      expect(await trackCheck(String(row.source_key))).toBe('2027-01-15T01:00');
      expect(await electionCheck(String(row.election_key))).toBe('2027-01-15T01:00:00.000Z');
    }
    for (const row of [later, closed]) {
      expect(await trackCheck(String(row.source_key))).toBe('2027-01-15T00:00');
      expect(await electionCheck(String(row.election_key))).toBe(FIRST_CHECK);
    }
  });

  it('a stored check later than the incoming one gives way to it', async () => {
    const files = edition();
    await load(checkedAgain(files, 5), 0);
    const next = await load(files, 1);
    expect(next.updated).toEqual({
      offices: 20,
      office_powers: 20,
      elections: 40,
      filing_tracks: 40,
    });
    expect(next.waiting).toEqual({});
  });

  it('a result takes every check, for the match closes candidacies from the results a load wrote', async () => {
    const files = zzBundle({ today: TODAY, results: 1 });
    await load(files, 0);
    const next = await load(checkedAgain(files, 1), 1);
    expect(next.updated).toEqual({ results: 20 });
  });
});

describe('the slots of a row', () => {
  /** Loads at the given hours over rows all first checked at once; the share each wrote, and the lags of what it wrote. */
  async function pace(hours: readonly number[]): Promise<{ shares: number[]; lags: number[] }> {
    const count = 6000;
    const at = (hour: number) => sql`${new Date(START + hour * HOUR).toISOString()}::timestamptz`;
    return getTestDb().transaction(async (tx) => {
      await tx.execute(
        sql`create temp table paced (id uuid primary key, checked_at timestamptz not null) on commit drop`,
      );
      await tx.execute(
        sql`insert into paced select md5(n::text)::uuid, ${at(0)} from generate_series(1, ${count}::int) n`,
      );
      const shares: number[] = [];
      const lags: number[] = [];
      for (const hour of hours) {
        const rows = await tx.execute<{ lag: number }>(
          sql`with due as (
                select t.id, t.checked_at from paced t
                where not ${mayStay({ live: sql`t.checked_at`, next: at(hour) }, slotStart('offices', 't'))})
              update paced p set checked_at = ${at(hour)} from due where due.id = p.id
              returning extract(epoch from ${at(hour)} - due.checked_at)::float8 / 3600 as lag`,
          'objects',
        );
        shares.push(rows.length / count);
        // The least and the greatest lag among the rows this load wrote.
        const written = rows.map((row) => row.lag);
        if (written.length > 0) {
          lags.push(Math.min(...written), Math.max(...written));
        }
      }
      return { shares, lags };
    });
  }

  it('spread the rows, so that no load 12 hours apart writes over a third, for months', async () => {
    const { shares, lags } = await pace(Array.from({ length: 200 }, (_, n) => (n + 1) * 12));
    expect(Math.max(...shares)).toBeLessThan(1 / 3);
    expect(Math.min(...lags)).toBeGreaterThanOrEqual(CHECK_SLOT_HOURS);
    // A load late in its row's second slot writes it at the greatest lag there can be.
    expect(Math.max(...lags)).toBeLessThanOrEqual(STORED_CHECK_LAG_HOURS);
    // Over time a load writes about an eighth: each row once in 96 hours.
    const settled = shares.slice(-40);
    expect(settled.reduce((sum, share) => sum + share, 0) / settled.length).toBeCloseTo(0.125, 1);
  });

  it('write a row that was left at any pace, once its stored check is past the greatest lag', async () => {
    // The checks a load leaves behind are never older than the greatest lag.
    const { shares } = await pace([STORED_CHECK_LAG_HOURS]);
    expect(shares).toEqual([1]);
    const uneven = await pace([5, 29, 47, 71, 95, 96, 130, 200, 296]);
    expect(uneven.shares.slice(0, 3)).toEqual([0, 0, 0]);
    expect(uneven.shares.at(-1)).toBeGreaterThan(0);
  });

  it('do not hold back a track near its deadline, by its days', async () => {
    const day = (value: string | null) => sql`${value}::date`;
    const near = async (opens: string | null, closes: string | null) => {
      const [row] = await getTestDb().execute<{ near: boolean }>(
        sql`select ${nearDeadline(day(opens), day(closes), day(TODAY))} as near`,
        'objects',
      );
      return row?.near;
    };
    expect(await near(null, TODAY)).toBe(true);
    expect(await near(null, '2027-02-14')).toBe(true);
    expect(await near(null, '2027-02-16')).toBe(false);
    expect(await near('2027-01-01', '2027-12-01')).toBe(true);
    expect(await near('2027-01-01', null)).toBe(true);
    expect(await near('2027-01-01', '2027-01-14')).toBe(false);
    expect(await near('2027-01-17', '2027-12-01')).toBe(false);
    expect(await near(null, null)).toBe(false);
  });

  it('write every track that a reader takes as near its deadline until a day after the load', async () => {
    const dayAt = (offset: number): string =>
      new Date(Date.parse(`${TODAY}T00:00:00.000Z`) + offset * 24 * HOUR)
        .toISOString()
        .slice(0, 10);
    const offsets = [
      -2,
      -1,
      0,
      1,
      2,
      NEAR_DEADLINE_DAYS,
      NEAR_DEADLINE_DAYS + 1,
      NEAR_DEADLINE_DAYS + 2,
    ];
    const days = [null, ...offsets.map(dayAt)];
    const tracks = days.flatMap((opens) => days.map((closes) => ({ opens, closes })));
    const written = await getTestDb().execute<{ opens: string | null; closes: string | null }>(
      sql`select s.opens::text as opens, s.closes::text as closes
          from jsonb_to_recordset(${JSON.stringify(tracks)}::jsonb) as s(opens date, closes date)
          where ${nearDeadline(sql`s.opens`, sql`s.closes`, sql`${TODAY}::date`)}`,
      'objects',
    );
    const exact = new Set(written.map((row) => JSON.stringify([row.opens, row.closes])));
    // Noon UTC of a day is that day in the last place to reach it; a reader is at most a day later.
    for (const read of [TODAY, dayAt(1)]) {
      const now = new Date(`${read}T12:00:00.000Z`);
      const near = tracks.filter((t) =>
        isNearDeadline({ opensOn: t.opens, closesOn: t.closes }, now),
      );
      expect(near.length).toBeGreaterThan(0);
      expect(near.filter((t) => !exact.has(JSON.stringify([t.opens, t.closes])))).toEqual([]);
    }
  });
});
