import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rm, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { OwnerSaveEntry } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { OHIO_OFFICIALS_COLUMNS, prepareOhioOfficials } from '../../owner-saves/oh-officials.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { OH_BOE_LOOKUP_COUNTIES, ohioBoeCountyUrl } from './oh-boe-lookup.ts';
import type { OhioBoeBlock } from './oh-boe-lookup.ts';
import {
  OHIO_OFFICIALS_FOLDER,
  OHIO_OFFICIALS_ITEM,
  projectOhioOfficials,
  savedOhioOfficials,
} from './oh-officials-save.ts';

const READ = new Date('2026-12-20T15:00:00.000Z');
const LATER = new Date('2027-02-01T15:00:00.000Z');

function countyOf(slug: string) {
  const county = OH_BOE_LOOKUP_COUNTIES.find((entry) => entry.slug === slug);
  if (county === undefined) throw Error('test county');
  return county;
}

function block(name: string, change: Partial<OhioBoeBlock> = {}): OhioBoeBlock {
  return {
    title: 'SAMPLE TOWNSHIP TRUSTEE',
    totalSeats: 3,
    termYears: 4,
    officeCode: null,
    name,
    party: null,
    termBegin: '2026-01-01',
    termEnd: '2029-12-31',
    nextElection: '2029-11-06',
    status: '',
    ...change,
  };
}

function fileOf(slug: string, blocks: readonly OhioBoeBlock[], capturedAt = READ) {
  const pageDate = capturedAt.toISOString().slice(0, 10);
  const file = projectOhioOfficials(
    { county: countyOf(slug), capturedAt, pageDate, blocks },
    capturedAt,
  );
  if (file === null) throw Error('test projection');
  return file;
}

type Stored = ReturnType<typeof fileOf> & { readonly change?: Partial<OwnerSaveEntry> };

/** What a run on `now` reads when the bucket holds these files. */
async function saved(
  files: readonly Stored[],
  now: string,
  live: ReadonlyMap<string, number> = new Map(),
) {
  const bucket = createMemoryBucket();
  const ctx = fixtureContext({ bucket, fetcher: fakeFetcher(bucket, {}), now: new Date(now) });
  const saves: OwnerSaveEntry[] = [];
  for (const { name, body, change } of files) {
    const hash = createHash('sha256').update(body).digest('hex');
    const save: OwnerSaveEntry = {
      version: 1,
      save_id: saveIdOf(hash),
      folder: OHIO_OFFICIALS_FOLDER,
      name,
      sha256: hash,
      bytes: body.length,
      content_type: 'application/json',
      via: 'folder',
      saved_at: `${name.slice(-15, -5)}T20:00:00.000Z`,
      item_id: OHIO_OFFICIALS_ITEM,
      seeded: null,
      seed_error: null,
      ...change,
    };
    await bucket.putBytes(
      bucketKeys.ownerSave(OHIO_OFFICIALS_FOLDER, save.save_id, 'json'),
      body,
      'application/json',
    );
    saves.push(save);
  }
  await writeOwnerSavesIndex(
    ctx,
    buildOwnerSavesIndex({ now: ctx.now, previous: null, saves, unmatched: [] }),
  );
  const reports = await savedOhioOfficials(ctx, live);
  return reports.flatMap((report) =>
    report.rows.map((row) => ({ name: row.holder?.full, checkedAt: report.checkedAt, row })),
  );
}
const names = (rows: Awaited<ReturnType<typeof saved>>) => rows.map((row) => row.name);

describe('Ohio lists of all officials, handed over', () => {
  it('keeps a person until the printed end of the term, however old the page is', async () => {
    const files = [
      fileOf('adams', [
        block('Avery Example'),
        block('Blake Fixture', { termEnd: '2027-12-31' }),
        block('Casey Sample', { termBegin: '2028-01-01' }),
      ]),
    ];
    const first = await saved(files, '2026-12-26T12:00:00Z');
    expect(names(first)).toEqual(['Avery Example', 'Blake Fixture']);
    expect(first[0]).toMatchObject({
      checkedAt: READ.toISOString(),
      row: {
        sourceUrl: ohioBoeCountyUrl('adams'),
        readOn: '2026-12-20',
        asOf: '2026-12-20',
        termEnd: '2029-12-31',
        bodySize: 3,
      },
    });
    expect(names(await saved(files, '2027-01-25T12:00:00Z'))).toEqual(names(first));
    expect(names(await saved(files, '2027-12-31T12:00:00Z'))).toEqual(names(first));
    // Under the one-year reader floor, Blake Fixture (termEnd 2027-12-31) stays through 2028
    // while Casey Sample (termBegin 2028-01-01) joins on 2028-01-01; Blake drops past 1 year.
    expect(names(await saved(files, '2028-01-01T12:00:00Z'))).toEqual([
      'Avery Example',
      'Blake Fixture',
      'Casey Sample',
    ]);
    expect(names(await saved(files, '2029-01-01T12:00:00Z'))).toEqual([
      'Avery Example',
      'Casey Sample',
    ]);
    expect(await saved(files, '2031-01-01T12:00:00Z')).toEqual([]);
  });

  it('takes the next file of a county over the last, and keeps the last when the next is damaged', async () => {
    const last = fileOf('adams', [block('Avery Example')]);
    const next = fileOf('adams', [block('Blake Fixture')], LATER);
    const other = fileOf('allen', [block('Casey Sample')]);
    const now = '2027-02-02T12:00:00Z';
    expect(names(await saved([last, next, other], now)).sort()).toEqual([
      'Blake Fixture',
      'Casey Sample',
    ]);
    const damaged: readonly Partial<OwnerSaveEntry>[] = [
      { sha256: 'f'.repeat(64) },
      { bytes: 9 },
      { name: 'officials-adams-2027-02-02.json' },
      { item_id: null },
      { saved_at: '2027-02-01T10:00:00.000Z' },
    ];
    for (const change of damaged) {
      expect(names(await saved([last, { ...next, change }], now))).toEqual(['Avery Example']);
    }
    const allen = { ...next, body: other.body };
    expect(names(await saved([last, allen], now))).toEqual(['Avery Example']);
  });

  const LETTERS = 'ABCDEFGHJKLM';
  const board = (count: number, first = 'Avery') =>
    Array.from(LETTERS.slice(0, count), (letter) =>
      block(`${first} ${letter}example`, { title: `${letter}SAMPLE TOWNSHIP TRUSTEE` }),
    );

  it('empties no office because the next file of a county prints less', async () => {
    const now = '2027-02-02T12:00:00Z';
    const mayor = { title: 'MAYOR - SAMPLETON VILLAGE', totalSeats: 1 };
    const clerk = { title: 'CLERK - SAMPLETON VILLAGE', totalSeats: 1 };
    const last = fileOf('adams', [
      block('Avery Example'),
      block('Blake Fixture', mayor),
      block('Casey Sample', clerk),
    ]);
    // An office that is not printed keeps its person; another person or an empty seat is an answer.
    const next = fileOf(
      'adams',
      [block('Dana Example'), block('', { ...clerk, status: 'vacant' })],
      LATER,
    );
    const rows = await saved([last, next], now);
    expect(rows.map((row) => [row.name, row.checkedAt])).toEqual([
      ['Dana Example', LATER.toISOString()],
      ['Blake Fixture', READ.toISOString()],
    ]);
    expect(names(await saved([last, next], '2031-01-01T12:00:00Z'))).toEqual([]);

    // Half a board is an answer, and so is less with an empty seat; one of three is a cut list.
    const trustees = ['Avery', 'Blake', 'Casey'].map((first) => block(`${first} Example`));
    const board3 = fileOf('adams', trustees);
    const after = async (...blocks: readonly OhioBoeBlock[]) =>
      names(await saved([board3, fileOf('adams', blocks, LATER)], now));
    expect(await after(block('Dana Sample'), block('Emery Sample'))).toEqual([
      'Dana Sample',
      'Emery Sample',
    ]);
    expect(await after(block('Dana Sample'), block('', { status: 'vacant' }))).toEqual([
      'Dana Sample',
    ]);
    expect(await after(block('Dana Sample'))).toEqual([
      'Avery Example',
      'Blake Example',
      'Casey Example',
    ]);

    // A seat that was empty before takes the person the next file names.
    const empty = fileOf('adams', [block('Avery Example'), block('', { status: 'vacant' })]);
    const filled = fileOf('adams', [block('Avery Example'), block('Dana Sample')], LATER);
    expect(names(await saved([empty, filled], now))).toEqual(['Avery Example', 'Dana Sample']);

    // A file with less than half of the people of the one before it is not a reading of the page.
    const full = fileOf('adams', board(12));
    const cut = fileOf('adams', board(5, 'Blake'), LATER);
    const half = fileOf('adams', board(6, 'Blake'), LATER);
    expect(new Set(names(await saved([full, cut], now)).map((name) => name?.slice(0, 5)))).toEqual(
      new Set(['Avery']),
    );
    const mixed = names(await saved([full, half], now));
    expect(mixed).toHaveLength(12);
    expect(mixed.filter((name) => name?.startsWith('Blake'))).toHaveLength(6);
  });

  it('leaves out a county the run read itself, unless that read lost most of the people', async () => {
    const files = [fileOf('adams', board(12))];
    const read = (rows: number) =>
      saved(files, '2026-12-26T12:00:00Z', new Map([[ohioBoeCountyUrl('adams'), rows]]));
    expect(await read(12)).toEqual([]);
    expect(await read(6)).toEqual([]);
    expect(await read(5)).toHaveLength(12);
  });

  it('keeps the rows of two counties apart for a district they share', async () => {
    const change = { title: 'SAMPLETON LSD BOARD OF EDUCATION', totalSeats: 5 };
    const files = [
      fileOf('adams', [block('Avery Example', change)]),
      fileOf('allen', [block('Avery Example', change)]),
    ];
    const rows = await saved(files, '2026-12-26T12:00:00Z');
    expect(rows.map((row) => row.row.sourceUrl)).toEqual([
      ohioBoeCountyUrl('adams'),
      ohioBoeCountyUrl('allen'),
    ]);
  });

  it('takes no office word for a person, as in a live read', async () => {
    const files = [fileOf('adams', [block('Avery Example'), block('Treasurer Fixture')])];
    expect(names(await saved(files, '2026-12-26T12:00:00Z'))).toEqual(['Avery Example']);
  });

  it('stores no cell that could hold contact data or markup', () => {
    const page = (change: Partial<OhioBoeBlock>) =>
      projectOhioOfficials(
        {
          county: countyOf('adams'),
          capturedAt: READ,
          pageDate: '2026-12-20',
          blocks: [block('Avery Example', change)],
        },
        READ,
      );
    expect(page({})?.name).toBe('officials-adams-2026-12-20.json');
    for (const change of [
      { name: 'Avery Example 742 Evergreen Terrace' },
      { name: 'Avery Example (419) 555-0199' },
      { name: 'avery@example.org' },
      { title: 'TRUSTEE <b>SAMPLE</b> TOWNSHIP' },
      { title: 'TRUSTEE, 742 Evergreen Terrace' },
      { party: 'N 419-555-0199' },
    ]) {
      expect(page(change)).toBeNull();
    }
  });
});

describe('preparing the Ohio lists', () => {
  let root = '';
  let input = '';
  let out = '';
  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'officials-'));
    input = join(root, 'in');
    out = join(root, 'saves');
    await mkdir(input);
    await mkdir(out);
  });
  afterEach(() => rm(root, { recursive: true, force: true }));

  const cells = {
    county_fips: '39001',
    county: 'Adams',
    read_at: '2026-12-20T15:00:00Z',
    page_date: '12/19/2026',
    title: 'SAMPLE TOWNSHIP TRUSTEE',
    total_seats: '3',
    term_years: '4',
    office_code: '',
    name: 'Avery Example',
    party: 'N',
    term_begin: '1/1/2026',
    term_end: '12/31/2029',
    next_election: '11/6/2029',
    status: '',
  };
  const line = (change: Partial<typeof cells> = {}) =>
    OHIO_OFFICIALS_COLUMNS.map((name) => `"${{ ...cells, ...change }[name]}"`).join(',');
  const table = async (...lines: readonly string[]) => {
    const file = join(input, 'rows.csv');
    await writeFile(file, `${[OHIO_OFFICIALS_COLUMNS.join(','), ...lines].join('\n')}\n`);
    return [file];
  };

  it('turns a table into one file a county that the owner-saves item takes', async () => {
    const report = await prepareOhioOfficials(
      'table',
      await table(
        line(),
        line({ name: 'Blake Fixture', status: 'appointed' }),
        line({ name: '', party: '', status: 'vacant' }),
        line({ name: 'Casey 419-555-0199' }),
        line({
          county_fips: '39161',
          county: 'Van Wert',
          title: 'FOR MAYOR',
          office_code: '9ZZVL',
        }),
      ),
      out,
      LATER,
    );
    expect(report).toEqual({
      counties: 2,
      blocks: 4,
      vacant: 1,
      in_office: 2,
      no_place: 1,
      no_office: 0,
      over_seats: 0,
      unread: 0,
      withheld: ['line 5'],
      unknown_codes: ['Van Wert 9ZZVL'],
    });
    const folder = join(out, OHIO_OFFICIALS_FOLDER);
    const files = (await readdir(folder)).sort();
    expect(files).toEqual(['officials-adams-2026-12-20.json', 'officials-vanwert-2026-12-20.json']);
    const items = await loadOwnerSaves();
    for (const name of files) {
      expect(matchSave(OHIO_OFFICIALS_FOLDER, name, items)?.id).toBe(OHIO_OFFICIALS_ITEM);
    }
    const body = await readFile(join(folder, files[0] ?? ''));
    expect(body.toString()).not.toContain('555');
    expect(names(await saved([{ name: files[0] ?? '', body }], '2028-06-01T12:00:00Z'))).toEqual([
      'Avery Example',
      'Blake Fixture',
    ]);
    // A second go writes over nothing.
    await expect(
      prepareOhioOfficials(
        'table',
        await table(line({ county_fips: '39003', county: 'Allen' }), line()),
        out,
        LATER,
      ),
    ).rejects.toThrow('there already');
    expect((await readdir(folder)).sort()).toEqual(files);
  });

  it('stops at a table it does not know, without writing', async () => {
    const run = async (...lines: readonly string[]) =>
      prepareOhioOfficials('table', await table(...lines), out, LATER);
    await expect(run(line({ county: 'Allen' }))).rejects.toThrow('line 2');
    await expect(run(line(), line({ page_date: '12/18/2026' }))).rejects.toThrow('line 3');
    await expect(run(line({ page_date: '11/1/2026' }))).rejects.toThrow('county 39001');
    await expect(run()).rejects.toThrow('no rows');
    const other = join(input, 'other.csv');
    await writeFile(other, 'county,name\nAdams,Avery Example\n');
    await expect(prepareOhioOfficials('table', [other], out, LATER)).rejects.toThrow('columns');
    await expect(prepareOhioOfficials('table', await table(line()), input, LATER)).rejects.toThrow(
      'input',
    );
    expect(await readdir(out)).toEqual([]);
  });

  it('takes the clean blocks of a reading and a page saved by hand', async () => {
    const { county_fips, county, read_at, page_date, ...rest } = cells;
    const reading = join(input, 'adams.json');
    await writeFile(
      reading,
      JSON.stringify({
        county_fips,
        county,
        url: ohioBoeCountyUrl('adams'),
        read_at,
        page_date,
        trouble: [],
        blocks: [{ position: 1, block_had_title: 'yes', ...rest }],
      }),
    );
    expect(await prepareOhioOfficials('county-files', [reading], out, LATER)).toMatchObject({
      counties: 1,
      in_office: 1,
      withheld: [],
    });

    const screen = join(input, 'allen.html');
    const page = `<title>Elected Officials - Allen, Ohio</title><form><select name="cmbDistrictCat">
      <option value="X3" selected>ALL OFFICIALS</option></select>
      <p>The Elected Official Information was last updated: 12/19/2026 01:00:00 PM</p>
      <div class="officeWrap"><div class="officeHeader"><h2><span>SAMPLE TWP TRUSTEE</span>
      (4 Year Term) Total Seats:3</h2></div><div class="officeData"><div>Drew Mockley (N)</div>
      <div>742 Evergreen Terrace</div><div>(419) 555-0199</div>
      <div>Commences: 1/1/2026 Expires: 12/31/2029</div></div></div></form>`;
    await writeFile(screen, page);
    await utimes(screen, READ, READ);
    expect(await prepareOhioOfficials('official-screens', [screen], out, LATER)).toMatchObject({
      counties: 1,
      in_office: 1,
    });
    const stored = await readFile(
      join(out, OHIO_OFFICIALS_FOLDER, 'officials-allen-2026-12-20.json'),
      'utf8',
    );
    expect(stored).toContain('Drew Mockley');
    expect(stored).not.toMatch(/Evergreen|555|<div/u);

    // Rejects screens with another origin, terms link, base element, or access-denied banner.
    for (const bad of [
      `<!-- saved from url=(0021)https://example.test/ -->${page}`,
      `${page}<a href="/terms">Terms of Use</a>`,
      `<base href="https://example.test/">${page}`,
      page.replace('Drew Mockley', 'Access Denied'),
    ]) {
      const badScreen = join(input, 'adams.html');
      await writeFile(badScreen, bad.replace('Allen', 'Adams'));
      await utimes(badScreen, READ, READ);
      await expect(
        prepareOhioOfficials('official-screens', [badScreen], out, LATER),
      ).rejects.toThrow('not the list of all officials');
    }
  });

  it('matches every one of the 64 county lookup files to the officials owner-saves item', async () => {
    const items = await loadOwnerSaves();
    expect(OH_BOE_LOOKUP_COUNTIES).toHaveLength(64);
    for (const county of OH_BOE_LOOKUP_COUNTIES) {
      const name = `officials-${county.slug}-2026-12-26.json`;
      expect(matchSave(OHIO_OFFICIALS_FOLDER, name, items)?.id, name).toBe(OHIO_OFFICIALS_ITEM);
    }
  });
});
