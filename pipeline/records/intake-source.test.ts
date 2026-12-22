import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DumpTableMissing } from '../sources/openstates-dump/toc.ts';
import { ExtractMetaSchema } from './intake-schemas.ts';
import { readRestoreTables } from './intake-source.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'intake', 'zz-restore');
const DUMP_URL = 'https://data.openstates.org/postgres/monthly/2026-11-public.pgdump';

let work: string;
let restore: string;

function restoreCopy(into: string): string {
  mkdirSync(into, { recursive: true });
  for (const file of readdirSync(FIXTURES)) {
    copyFileSync(join(FIXTURES, file), join(into, file.replace(/^zz-/, '')));
  }
  return into;
}

const plain = { extractTo: null, withText: false, fetchedAt: null };

beforeEach(() => {
  work = mkdtempSync(join(tmpdir(), 'intake-source-'));
  restore = restoreCopy(join(work, 'restore'));
});

afterEach(() => {
  rmSync(work, { recursive: true, force: true });
});

describe('readRestoreTables', () => {
  it("keeps each state's rows from the window, its people and the party organizations", async () => {
    const read = await readRestoreTables(restore, '2026-11', ['ZZ'], plain);
    const zz = read.tables.get('ZZ');
    expect(zz).toBeDefined();
    if (zz === undefined) return;
    // The 2021 vote event is before the window; the second state's is another state's.
    expect(zz.opencivicdata_voteevent).toHaveLength(26);
    expect(zz.opencivicdata_voteevent.some((row) => row['id']?.endsWith('190'))).toBe(false);
    // A bill of an old session no kept vote event names is dropped.
    expect(zz.opencivicdata_bill.map((row) => row['identifier']).sort()).toEqual([
      'HB 1',
      'HB 2',
      'HB 4',
      'HB 5',
      'SB 6',
      'SR 3',
    ]);
    expect(zz.opencivicdata_organization.map((row) => row['name'])).toEqual([
      'Fixture House',
      'Fixture Senate',
      'Fixture Committee on Rules',
      'Democratic',
      'Republican',
    ]);
    // Voters, members and sponsors of the state; never anyone else.
    expect(zz.opencivicdata_person.map((row) => row['name'])).toEqual([
      'Fixture Member One',
      'Fixture Member Two',
      'Fixture Member Three',
      'Fixture Member Four',
      'Fixture Member Five',
      'Fixture Member Six',
      'Fixture Member Seven',
      'Fixture Member Nine',
    ]);
    // Only the identifying columns of a person are decoded.
    expect(Object.keys(zz.opencivicdata_person[0] ?? {}).sort()).toEqual([
      'family_name',
      'given_name',
      'id',
      'name',
    ]);
    // The party memberships of the people kept, not of anyone else.
    const parties = zz.opencivicdata_membership.filter(
      (row) => row['organization_id']?.endsWith('05') || row['organization_id']?.endsWith('06'),
    );
    expect(parties).toHaveLength(2);
  });

  it('reads each column by the copy statement, whatever its order', async () => {
    const read = await readRestoreTables(restore, '2026-11', ['ZZ'], plain);
    const first = read.tables
      .get('ZZ')
      ?.opencivicdata_voteevent.find((row) => row['id']?.endsWith('-000000000101'));
    expect(first).toMatchObject({
      motion_text: 'Third reading',
      start_date: '2023-01-10',
      motion_classification: '{passage}',
      result: 'pass',
    });
    const vote = read.tables
      .get('ZZ')
      ?.opencivicdata_personvote.find((row) => row['voter_name'] === 'Nobody');
    expect(vote).toMatchObject({ option: 'no', voter_id: '' });
  });

  it('names the month, its URL and the dates the folder knows', async () => {
    const read = await readRestoreTables(restore, '2026-11', ['ZZ'], plain);
    expect(read.meta).toMatchObject({
      month: '2026-11',
      url: DUMP_URL,
      last_modified: 'Sun, 01 Nov 2026 01:37:31 GMT',
      fetched_at: '2026-11-02T00:00:00.000Z',
      source: 'restore',
      from: '2022-11-01',
      with_text: false,
      states: ['ZZ'],
      person_columns: ['id', 'name', 'given_name', 'family_name'],
    });
    expect(Object.keys(read.meta.tables)).not.toContain('opencivicdata_personidentifier');
    expect(Object.keys(read.meta.tables)).not.toContain('opencivicdata_searchablebill');
    const original = readFileSync(join(restore, 'opencivicdata_voteevent.copy'));
    expect(read.meta.tables['opencivicdata_voteevent']?.original_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(original.length).toBeGreaterThan(0);
    // --fetched-at wins over the folder's own value; without either the value is null.
    const given = await readRestoreTables(restore, '2026-11', ['ZZ'], {
      ...plain,
      fetchedAt: '2026-11-05T10:00:00.000Z',
    });
    expect(given.meta.fetched_at).toBe('2026-11-05T10:00:00.000Z');
    unlinkSync(join(restore, 'extract.json'));
    const bare = await readRestoreTables(restore, '2026-11', ['ZZ'], plain);
    expect(bare.meta.fetched_at).toBeNull();
    expect(bare.meta.last_modified).toBeNull();
  });

  it('writes an extract that holds no identifier, contact or text line and reads back alike', async () => {
    const out = join(work, 'extract');
    const read = await readRestoreTables(restore, '2026-11', ['ZZ'], { ...plain, extractTo: out });
    const dir = join(out, '2026-11');
    const files = readdirSync(dir).sort();
    expect(files).toHaveLength(17);
    expect(files).toContain('extract.json');
    const meta = ExtractMetaSchema.parse(
      JSON.parse(readFileSync(join(dir, 'extract.json'), 'utf8')),
    );
    expect(meta).toEqual(read.meta);
    for (const file of files) {
      const text = readFileSync(join(dir, file), 'utf8');
      expect(text).not.toContain('fixture@example.test');
      expect(text).not.toContain('123 Fixture St');
    }
    const lines = (table: string) =>
      readFileSync(join(dir, `${table}.copy`), 'utf8')
        .split('\n')
        .filter((line) => line !== '');
    expect(lines('opencivicdata_personidentifier')).toEqual([
      'COPY public.opencivicdata_personidentifier (id, identifier, scheme, person_id) FROM stdin;',
      '\\.',
    ]);
    expect(lines('opencivicdata_searchablebill')).toHaveLength(2);
    expect(lines('opencivicdata_person')[1]).toBe(
      '\\N\tocd-person/00000000-0000-4000-a000-000000000001\t\\N\tFixture Member One\tOne\tFixture\t\\N\t\\N\t\\N',
    );
    // The extract is itself a restore folder, and gives the same rows.
    const again = await readRestoreTables(dir, '2026-11', ['ZZ'], plain);
    expect(again.tables).toEqual(read.tables);
    expect(again.meta.fetched_at).toBe('2026-11-02T00:00:00.000Z');
  });

  it('keeps the text of the bills kept with --with-text', async () => {
    const out = join(work, 'extract');
    await readRestoreTables(restore, '2026-11', ['ZZ'], {
      ...plain,
      extractTo: out,
      withText: true,
    });
    const text = readFileSync(join(out, '2026-11', 'opencivicdata_searchablebill.copy'), 'utf8');
    expect(text).toContain('Fixture bill text about parks.');
    expect(text).not.toContain('Fixture bill text of 2020.');
    expect(text).not.toContain('second state');
    const meta = ExtractMetaSchema.parse(
      JSON.parse(readFileSync(join(out, '2026-11', 'extract.json'), 'utf8')),
    );
    expect(meta.with_text).toBe(true);
    expect(meta.tables['opencivicdata_searchablebill']?.rows_kept).toBe(1);
  });

  it('refuses an extract folder that already holds an extract', async () => {
    const out = join(work, 'extract');
    await readRestoreTables(restore, '2026-11', ['ZZ'], { ...plain, extractTo: out });
    await expect(
      readRestoreTables(restore, '2026-11', ['ZZ'], { ...plain, extractTo: out }),
    ).rejects.toMatchObject({ code: 'intake.extract_exists' });
  });

  it('a state the folder has no jurisdiction for fails before anything is written', async () => {
    const out = join(work, 'extract');
    await expect(
      readRestoreTables(restore, '2026-11', ['ZZ', 'ZX'], { ...plain, extractTo: out }),
    ).rejects.toMatchObject({ code: 'intake.no_jurisdiction' });
    expect(existsSync(join(out, '2026-11', 'opencivicdata_jurisdiction.copy'))).toBe(false);
    expect(existsSync(join(out, '2026-11', 'extract.json'))).toBe(false);
  });

  it('a missing table file or column is DumpTableMissing', async () => {
    unlinkSync(join(restore, 'opencivicdata_votesource.copy'));
    await expect(readRestoreTables(restore, '2026-11', ['ZZ'], plain)).rejects.toThrow(
      DumpTableMissing,
    );
    const other = restoreCopy(join(work, 'other'));
    const path = join(other, 'opencivicdata_voteevent.copy');
    writeFileSync(path, readFileSync(path, 'utf8').replace('motion_text, ', 'motion_words, '));
    await expect(readRestoreTables(other, '2026-11', ['ZZ'], plain)).rejects.toMatchObject({
      table: 'opencivicdata_voteevent.motion_text',
    });
  });
});

describe('readRestoreTables over a single chamber', () => {
  const ZY_LEGISLATURE = 'ocd-organization/00000000-0000-4000-b000-000000000007';
  const vote = (n: number) => `ocd-vote/00000000-0000-4000-8000-000000000${String(n)}`;

  it("the keep rule keeps a single chamber's vote events and memberships", async () => {
    const read = await readRestoreTables(restore, '2026-11', ['ZY'], plain);
    const zy = read.tables.get('ZY');
    expect(zy).toBeDefined();
    if (zy === undefined) return;
    expect(
      zy.opencivicdata_organization.map((row) => [row['name'], row['classification']]),
    ).toEqual([
      ['Fixture Two House', 'lower'],
      ['Democratic', 'party'],
      ['Republican', 'party'],
      ['Fixture Two Legislature', 'legislature'],
    ]);
    expect(zy.opencivicdata_voteevent.map((row) => row['id'])).toEqual([
      vote(301),
      vote(401),
      vote(402),
      vote(403),
    ]);
    const onChamber = new Set(
      zy.opencivicdata_voteevent
        .filter((row) => row['organization_id'] === ZY_LEGISLATURE)
        .map((row) => row['id']),
    );
    expect(onChamber.size).toBe(3);
    expect(
      zy.opencivicdata_votecount.filter((row) => onChamber.has(row['vote_event_id'])),
    ).toHaveLength(6);
    expect(
      zy.opencivicdata_personvote.filter((row) => onChamber.has(row['vote_event_id'])),
    ).toHaveLength(6);
    expect(
      zy.opencivicdata_votesource.filter((row) => onChamber.has(row['vote_event_id'])),
    ).toHaveLength(3);
    expect(
      zy.opencivicdata_membership
        .filter((row) => row['organization_id'] === ZY_LEGISLATURE)
        .map((row) => row['person_id']),
    ).toEqual([
      'ocd-person/00000000-0000-4000-a000-000000000010',
      'ocd-person/00000000-0000-4000-a000-000000000011',
    ]);
    expect(zy.opencivicdata_person.map((row) => row['name'])).toEqual([
      'Fixture Member Eight',
      'Fixture Member Ten',
      'Fixture Member Eleven',
    ]);
    // The first state keeps none of it.
    const zz = (await readRestoreTables(restore, '2026-11', ['ZZ'], plain)).tables.get('ZZ');
    expect(zz?.opencivicdata_voteevent.some((row) => onChamber.has(row['id']))).toBe(false);
    expect(zz?.opencivicdata_organization.some((row) => row['id'] === ZY_LEGISLATURE)).toBe(false);
  });

  it('a source without the requested jurisdiction fails with intake.no_jurisdiction', async () => {
    const out = join(work, 'extract');
    // The fixture source holds no jurisdiction of the District's form.
    for (const states of [['DC'], ['ZY', 'DC']]) {
      await expect(
        readRestoreTables(restore, '2026-11', states, { ...plain, extractTo: out }),
      ).rejects.toMatchObject({ code: 'intake.no_jurisdiction' });
    }
    expect(existsSync(join(out, '2026-11'))).toBe(false);
    // A jurisdiction row of a requested state, but not of a form step 3 reads, is no jurisdiction.
    const other = restoreCopy(join(work, 'other'));
    const path = join(other, 'opencivicdata_jurisdiction.copy');
    writeFileSync(
      path,
      readFileSync(path, 'utf8').replace(
        'ocd-jurisdiction/country:us/state:zy/government',
        'ocd-jurisdiction/country:us/district:zy/government',
      ),
    );
    await expect(readRestoreTables(other, '2026-11', ['ZY'], plain)).rejects.toMatchObject({
      code: 'intake.no_jurisdiction',
    });
    expect((await readRestoreTables(other, '2026-11', ['ZZ'], plain)).tables.has('ZZ')).toBe(true);
  });
});
