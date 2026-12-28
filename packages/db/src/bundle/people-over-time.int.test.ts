import {
  LOADER_SCHEMA_REVISION,
  newId,
  pastHolderKey,
  pastTermKey,
  personFactKey,
} from '@citizenrun/shared';
import type { BHolderRole, BOfficePastTerm, BPersonFact } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import type { SQL } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  fixtureVersion,
  getTestDb,
  loadFixture,
  resetStorage,
  zzBundle,
  zzGeometry,
} from '../testing/index.ts';
import type { FixtureRows } from '../testing/index.ts';
import { revertBundle } from './revert.ts';
import { clearStaging } from './stage.ts';
import { takeDown } from './takedown.ts';

// The facts about a person, the past terms of an office and the roles of a holder through loadBundle
// (T-person_facts, T-office_past_terms, T-officeholders). A wrong item never costs the edition.

const TODAY = '2027-01-15';
const AT = '2027-01-14T06:10:00.000Z';
const SEAT = 'zz-fixture-seat-001';

type Change = {
  facts?: Record<string, unknown>[];
  terms?: Record<string, unknown>[];
  /** Roles by the number of the seat. */
  roles?: Record<number, unknown>;
};

const at = (minute: number): Date => new Date(Date.UTC(2027, 0, 15, 6, minute));

async function load(minute: number, change: Change) {
  const files: FixtureRows = zzBundle({ today: TODAY, offices: 4, electionsPerOffice: 1 });
  for (const [seat, roles] of Object.entries(change.roles ?? {})) {
    const holder = files.officeholders?.[Number(seat) - 1];
    if (holder !== undefined) {
      holder.roles = roles;
    }
  }
  if (change.facts !== undefined) {
    files.person_facts = change.facts;
  }
  if (change.terms !== undefined) {
    files.office_past_terms = change.terms;
  }
  return loadFixture(
    getTestDb(),
    {
      version: fixtureVersion(at(minute).toISOString(), 'full'),
      files,
      geometry: zzGeometry(),
      manifest: { schema_revision: LOADER_SCHEMA_REVISION },
    },
    { now: at(minute), approved: true },
  );
}

const filingOf = (name: string): string =>
  `ZZ|zz-fixture-list|2027-08-03|fixture county commission|Fixture ${name}`;

/** The key of the holder of a fixture seat. */
function holderKey(seat: number): string {
  const row = zzBundle({ today: TODAY, offices: 4 }).people?.[seat - 1];
  return String(row?.source_key);
}

function fact(subject: string, over: Partial<BPersonFact> = {}): Record<string, unknown> {
  const row = {
    subject_key: subject,
    kind: 'job',
    values: ['Farmer'],
    issuer: null,
    year: null,
    stated_by: 'dataset',
    source_url: 'https://example.test/facts',
    quote: 'occupation: Farmer',
    confidence: 'medium',
    checked_at: AT,
    ...over,
  } as const;
  return {
    source_key: personFactKey(row.subject_key, row.kind, row.year, row.source_url),
    ...row,
  };
}

function term(name: string, over: Partial<BOfficePastTerm> = {}): Record<string, unknown> {
  const row = {
    office_key: SEAT,
    person_key: null,
    name,
    seat_label: null,
    first_listed: '2001',
    last_listed: '2003',
    next_listed: '2005',
    basis: 'list_editions',
    chosen: null,
    source_url: 'https://example.test/list-2003',
    next_source_url: 'https://example.test/list-2005',
    quote: `Commissioner ${name}`,
    checked_at: AT,
    ...over,
  };
  return { source_key: pastTermKey(row.office_key, row.name, row.last_listed), ...row };
}

const role = (over: Partial<BHolderRole> = {}): BHolderRole => ({
  role: 'presiding',
  role_as_written: 'Chair of the board',
  chosen_by: null,
  since: null,
  until: null,
  pay_annual_cents: null,
  field_meta: {
    role: {
      source_url: 'https://example.test/board',
      quote: 'Chair',
      confidence: 'medium',
      checked_at: AT,
    },
  },
  ...over,
});

async function rows<T extends Record<string, unknown>>(query: SQL): Promise<T[]> {
  return getTestDb().execute<T>(query, 'objects');
}

const liveFacts = () =>
  rows<{ person: string; kind: string; values: string[] }>(
    sql`select p.source_key as person, f.kind, f.values from person_facts f
        join people p on p.id = f.person_id where f.retired_at is null order by 1, 2`,
  );

const terms = () =>
  rows<{ name: string; last: string; person: string | null }>(
    sql`select t.name, t.last_listed as last, p.source_key as person from office_past_terms t
        left join people p on p.id = t.person_id order by 1, 2`,
  );

beforeEach(async () => {
  await resetStorage();
  await clearStaging(getTestDb());
});

describe('facts about a person', () => {
  it('stand on their person, change, and go with the file', async () => {
    const one = holderKey(1);
    const first = await load(0, {
      facts: [fact(one), fact(one, { kind: 'education', values: ['Fixture State University'] })],
    });
    expect(first.result.status).toBe('loaded');
    expect(first.result.stats.counts.person_facts).toEqual({
      rows: 2,
      inserted: 2,
      updated: 0,
      retired: 0,
    });
    expect(await liveFacts()).toEqual([
      { person: one, kind: 'education', values: ['Fixture State University'] },
      { person: one, kind: 'job', values: ['Farmer'] },
    ]);
    const second = await load(1, { facts: [fact(one, { values: ['Farmer', 'Teacher'] })] });
    expect(second.result.stats.counts.person_facts).toEqual({
      rows: 1,
      inserted: 0,
      updated: 1,
      retired: 1,
    });
    expect(await liveFacts()).toEqual([
      { person: one, kind: 'job', values: ['Farmer', 'Teacher'] },
    ]);
    // An edition without the file leaves them as they are.
    await load(2, {});
    expect(await liveFacts()).toHaveLength(1);
    await revertBundle(getTestDb(), second.bundleId, at(3));
    expect(await liveFacts()).toEqual([
      { person: one, kind: 'education', values: ['Fixture State University'] },
      { person: one, kind: 'job', values: ['Farmer'] },
    ]);
  });

  it('are left out and counted when they are wrong, and the edition is taken', async () => {
    const one = holderKey(1);
    const { result } = await load(0, {
      facts: [
        fact(one),
        fact(one),
        fact(one, { kind: 'education', values: [] }),
        fact(one, { kind: 'public_service', quote: 'Married with two children' }),
        fact(one, { kind: 'military_service', quote: 'Call 555-867-5309' }),
        fact('list:nobody'),
        fact(`filing:${filingOf('nobody')}`),
      ],
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows?.person_facts).toEqual({
      repeated: 1,
      row_not_valid: 1,
      private_life: 1,
      personal_data: 1,
      unknown_person: 1,
      unknown_filing: 1,
    });
    expect(await liveFacts()).toHaveLength(1);
  });

  it('of a candidate go with the filing, and stay while they hold an office', async () => {
    const db = getTestDb();
    const [one, two] = [holderKey(1), holderKey(2)];
    await load(0, {});
    // The second leaves office and stands again; the first holds a seat and has withdrawn.
    for (const [key, status] of [
      [one, 'withdrawn'],
      [two, 'filed'],
    ] as const) {
      await db.execute(
        sql`insert into candidacies (id, filing_key, source, person_id, election_id, status, raw_name)
            select ${newId()}::uuid, ${filingOf(status)}, 'zz-fixture-list', p.id,
                   (select id from elections order by source_key limit 1), ${status}, 'Fixture Candidate'
            from people p where p.source_key = ${key}`,
      );
    }
    const facts = [fact(one), fact(`filing:${filingOf('filed')}`)];
    await db.execute(
      sql`insert into candidacy_filings (filing_key, candidacy_id, source, status)
          select filing_key, id, source, status from candidacies`,
    );
    const left = async (minute: number) => {
      const files = zzBundle({ today: TODAY, offices: 4, electionsPerOffice: 1 });
      const holder = files.officeholders?.[1];
      if (holder !== undefined) {
        holder.until = '2027-01-01';
      }
      files.person_facts = facts;
      return loadFixture(
        db,
        {
          version: fixtureVersion(at(minute).toISOString(), 'full'),
          files,
          geometry: zzGeometry(),
          manifest: { schema_revision: LOADER_SCHEMA_REVISION },
        },
        { now: at(minute), approved: true },
      );
    };
    await left(1);
    expect((await liveFacts()).map((row) => row.person)).toEqual([one, two].sort());
    await db.execute(sql`update candidacies set status = 'withdrawn'`);
    const { result } = await left(2);
    expect(result.stats.counts.person_facts).toMatchObject({ retired: 1 });
    expect((await liveFacts()).map((row) => row.person)).toEqual([one]);
  });
});

describe('the past terms of an office', () => {
  it('are kept as the sources say, with a page only for somebody on file', async () => {
    const two = holderKey(2);
    const first = await load(0, {
      terms: [
        term('Alex Example'),
        term('Bo Sample', { last_listed: '2007-05', next_listed: '2009', person_key: two }),
        term('Cy Instance', {
          last_listed: '2011-05-01',
          next_listed: '2012',
          person_key: 'list:x',
        }),
      ],
    });
    expect(first.result.status).toBe('loaded');
    expect(first.result.stats.left_out_items?.office_past_terms).toEqual({ unknown_person: 1 });
    expect(await terms()).toEqual([
      { name: 'Alex Example', last: '2003', person: null },
      { name: 'Bo Sample', last: '2007-05', person: two },
      { name: 'Cy Instance', last: '2011-05-01', person: null },
    ]);
    // A newer list moves the last day: the row is another, and the old one goes.
    const second = await load(1, {
      terms: [
        term('Alex Example', { last_listed: '2004', next_listed: '2005' }),
        term('Bo Sample', { last_listed: '2007-05', next_listed: '2009', person_key: two }),
        term('Cy Instance', { last_listed: '2011-05-01', next_listed: '2012' }),
      ],
    });
    expect((await terms())[0]).toEqual({ name: 'Alex Example', last: '2004', person: null });
    await revertBundle(getTestDb(), second.bundleId, at(2));
    expect(await terms()).toHaveLength(3);
    expect((await terms())[0]).toEqual({ name: 'Alex Example', last: '2003', person: null });
  });

  it('never name whoever holds the office, an office that is not on file, or one person twice', async () => {
    const { result } = await load(0, {
      terms: [
        term('Fixture Holder 001'),
        term('Holder Of Another', { person_key: holderKey(1) }),
        term('Fixture Holder 002'),
        term('Alex Example', { office_key: 'zz-no-such-seat' }),
        term('Alex Example'),
        term('Alex Example'),
        term('Bo Sample', { next_listed: null, next_source_url: null }),
        term('Cy Instance', { quote: 'Home: 12 Example Street' }),
      ],
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.refused_rows?.office_past_terms).toEqual({
      holds_the_office: 2,
      unknown_office: 1,
      repeated: 1,
      row_not_valid: 1,
      personal_data: 1,
    });
    expect((await terms()).map((row) => row.name)).toEqual(['Alex Example', 'Fixture Holder 002']);
  });

  it('never name by key somebody a takedown keeps out, whatever name they give', async () => {
    const db = getTestDb();
    const [gone, before, seat] = [holderKey(2), holderKey(3), holderKey(4)];
    await load(0, {});
    // One page was joined to the page that was taken down, and one lost the seat alone.
    await db.execute(
      sql`update people set merged_into = (select id from people where source_key = ${gone})
          where source_key = ${before}`,
    );
    for (const [table, key] of [
      ['people', gone],
      ['officeholders', `${SEAT}|${seat}|2001-01-01`],
    ] as const) {
      await db.execute(
        sql`insert into suppressions (id, target_table, target_key, reason)
            values (${newId()}::uuid, ${table}, ${key}, 'other')`,
      );
    }
    const others = { office_key: 'zz-fixture-seat-002', person_key: seat };
    const { result } = await load(1, {
      terms: [
        term('Bo Sample', { person_key: gone }),
        term('Cy Instance', { person_key: before }),
        term('Di Specimen', { person_key: seat }),
        term('Di Specimen', others),
        term('Alex Example'),
      ],
    });
    expect(result.stats.refused_rows?.office_past_terms).toEqual({ taken_down: 3 });
    expect(await terms()).toEqual([
      { name: 'Alex Example', last: '2003', person: null },
      { name: 'Di Specimen', last: '2003', person: seat },
    ]);
  });

  it('stop an edition that has lost many of them', async () => {
    const many = Array.from({ length: 30 }, (_, n) =>
      term('Alex Example', {
        last_listed: String(1950 + n),
        first_listed: null,
        next_listed: '1990',
      }),
    );
    await load(0, { terms: many });
    const { result } = await load(1, { terms: many.slice(0, 25) });
    expect(result.status).toBe('rejected');
    expect(result.stats.gates.filter((gate) => !gate.passed)).toEqual([
      { name: 'shrink:office_past_terms', passed: false, detail: 'rows 25 of live 30' },
    ]);
    expect(await terms()).toHaveLength(30);
  });

  it('are taken down by office and name, whatever the last day, and stay down', async () => {
    const db = getTestDb();
    const others = [term('Bo Sample'), term('Alex Example', { office_key: 'zz-fixture-seat-002' })];
    const first = await load(0, { terms: [term('Alex Example'), ...others] });
    const key = pastHolderKey(SEAT, 'Alex Example');
    await db.execute(
      sql`insert into suppressions (id, target_table, target_key, reason)
          values (${newId()}::uuid, 'office_past_terms', ${key}, 'other')`,
    );
    const down = await db.transaction((tx) =>
      takeDown(tx, { table: 'office_past_terms', keys: [key], now: at(1) }),
    );
    expect(down).toMatchObject({ office_past_terms: 1 });
    const kept = await terms();
    expect(kept).toHaveLength(2);
    await load(2, {
      terms: [term('Alex Example', { last_listed: '2004', next_listed: '2005' }), ...others],
    });
    expect(await terms()).toEqual(kept);
    await revertBundle(db, first.bundleId, at(3));
    expect(await terms()).toEqual([]);
  });
});

describe('the roles of a holder', () => {
  const stored = () =>
    rows<{ seat: string; roles: BHolderRole[] | null }>(
      sql`select o.source_key as seat, h.roles from officeholders h join offices o on o.id = h.office_id
          order by 1`,
    );

  it('are stored on the row, and a new one has no office scored', async () => {
    const db = getTestDb();
    await load(0, {});
    await db.execute(sql`delete from offices_to_score`);
    const { result } = await load(1, { roles: { 1: [role()] } });
    expect(result.stats.counts.officeholders).toMatchObject({ inserted: 0, updated: 1 });
    expect((await stored()).map((row) => row.roles)).toEqual([[role()], null, null, null]);
    expect(await rows(sql`select * from offices_to_score`)).toEqual([]);
    const again = await load(2, { roles: { 1: [role()] } });
    expect(again.result.stats.counts.officeholders).toMatchObject({ inserted: 0, updated: 0 });
    await load(3, {});
    expect((await stored())[0]?.roles).toBeNull();
  });

  it('of two who preside over one body at once are both left out', async () => {
    // Seats 1 and 3 are of one county and one type; seat 2 is of another county.
    const { result } = await load(0, {
      roles: {
        1: [role(), role({ role: 'other', role_as_written: 'Treasurer' })],
        2: [role()],
        3: [role(), role({ until: '2020', role_as_written: 'Chair before' })],
        4: [{ ...role(), field_meta: {} }],
      },
    });
    expect(result.status).toBe('loaded');
    expect(result.stats.left_out_items?.officeholders).toEqual({ two_presiding: 2, not_valid: 1 });
    expect((await stored()).map((row) => row.roles?.map((one) => one.role_as_written))).toEqual([
      ['Treasurer'],
      ['Chair of the board'],
      ['Chair before'],
      undefined,
    ]);
    expect(
      result.stats.gates.filter((gate) => gate.detail?.startsWith('warning') === true),
    ).toEqual([
      {
        name: 'roles_valid',
        passed: true,
        detail: 'warning: left out not_valid 1, two_presiding 2',
      },
    ]);
  });
});
