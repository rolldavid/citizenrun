import { join } from 'node:path';
import { load } from 'cheerio';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  MD_COUNTY_INDEX,
  MD_MUNICIPAL_ELECTIONS,
  MD_MUNICIPAL_INDEX,
  decodeManual,
  findCountyPages,
  findMunicipalPages,
  municipalElectionMonths,
  readCountyPage,
  readElectedLists,
  readMarylandManual,
  unitOfTitle,
} from './md.ts';
import type { DirectoryRow, DirectoryUnit } from './types.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'md');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const M = 'https://msa.maryland.gov/msa/mdmanual/';

async function bytes(name: string): Promise<Uint8Array> {
  return (await readSavedSample(join(DIR, name))).bytes;
}

async function html(name: string): Promise<string> {
  return decodeManual(await bytes(name));
}

const ALLEGANY: DirectoryUnit = { state: 'MD', name: 'Allegany', kind: 'county', county: null };
const MONTGOMERY: DirectoryUnit = { state: 'MD', name: 'Montgomery', kind: 'county', county: null };

async function lists(
  name: string,
  url: string,
  unit: DirectoryUnit,
  municipal = false,
  month: number | null = null,
) {
  return readElectedLists(await html(name), {
    unit,
    sourceUrl: url,
    readOn: '2026-12-14',
    electionMonth: month,
    municipal,
  });
}

async function municipal(name: string, path: string, month: number | null = null) {
  const page = await html(name);
  const unit = unitOfTitle(load(page)('title').text());
  if (unit === null) throw new Error(`no unit on ${name}`);
  return lists(name, `${M}${path}`, unit, true, month);
}

function holder(rows: readonly DirectoryRow[], last: string): DirectoryRow | undefined {
  return rows.find((row) => row.holder?.last === last);
}

describe('the indexes', () => {
  it('finds the county pages and the municipal pages', async () => {
    expect(findCountyPages(await html('county.html'))).toEqual([
      `${M}36loc/al/html/al.html`,
      `${M}36loc/bcity/html/bcity.html`,
    ]);
    expect(findMunicipalPages(await html('mun.html'))).toEqual([
      `${M}37mun/aberdeen/html/a.html`,
      `${M}37mun/accident/html/a.html`,
      `${M}37mun/annapolis/html/a.html`,
      `${M}37mun/barclay/html/b.html`,
    ]);
  });

  it("reads the month of each municipality's elections from the calendar", async () => {
    const months = municipalElectionMonths(await html('munelect.html'));
    expect(months.get(`${M}37mun/accident/html/a.html`)).toBe(3);
    expect(months.get(`${M}37mun/barclay/html/b.html`)).toBe(6);
    expect(months.get(`${M}37mun/aberdeen/html/a.html`)).toBe(11);
    expect(months.get(`${M}37mun/annapolis/html/a.html`)).toBe(11);
  });

  it('names the unit from a page title', () => {
    expect(unitOfTitle('Allegany County, Maryland - Government, Legislative Branch')).toEqual(
      ALLEGANY,
    );
    expect(unitOfTitle("St. Mary's County, Maryland - Government")).toMatchObject({
      name: "St. Mary's",
      kind: 'county',
    });
    expect(unitOfTitle('Aberdeen, Harford County, Maryland')).toEqual({
      state: 'MD',
      name: 'Aberdeen',
      kind: 'municipality',
      county: 'Harford',
    });
    expect(unitOfTitle('Annapolis, Maryland - Government')).toMatchObject({
      name: 'Annapolis',
      county: null,
    });
    expect(unitOfTitle('Maryland Manual On-Line')).toBeNull();
  });
});

describe('readCountyPage', () => {
  it('reads the form of government, the county site and the branch pages', async () => {
    expect(readCountyPage(await html('al.html'), `${M}36loc/al/html/al.html`)).toEqual({
      unit: ALLEGANY,
      formOfGovernment: 'Code Home Rule',
      unitSite: 'https://www.alleganygov.org/',
      branches: [`${M}36loc/al/html/ale.html`, `${M}36loc/al/html/all.html`],
      quote:
        'Form of Government: Code Home Rule since 1974 / County Government: www.alleganygov.org/',
    });
  });

  it('reads Baltimore, listed with the counties, as a city', async () => {
    const read = readCountyPage(await html('bcity.html'), `${M}36loc/bcity/html/bcity.html`);
    expect(read.unit).toEqual({ state: 'MD', name: 'Baltimore', kind: 'city', county: null });
    expect(read.branches).toEqual([
      `${M}36loc/bcity/html/bcitye.html`,
      `${M}36loc/bcity/html/bcityl.html`,
    ]);
  });
});

describe('readElectedLists on county pages', () => {
  it('reads a board of commissioners with party, role, term and meetings', async () => {
    const { rows, unread } = await lists('all.html', `${M}36loc/al/html/all.html`, ALLEGANY);
    expect(unread).toEqual([]);
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      directory: 'md-manual',
      unit: ALLEGANY,
      officeTitle: 'BOARD OF COUNTY COMMISSIONERS',
      bodyName: 'BOARD OF COUNTY COMMISSIONERS',
      holder: { full: 'David J. Caporale', first: 'David', middle: 'J.', last: 'Caporale' },
      role: 'President',
      party: 'R',
      termEnd: '2030',
      termYears: 4,
      selection: 'elected',
      meetingSchedule: 'Thursdays, 5:00 p.m.',
      sourceUrl: `${M}36loc/al/html/all.html`,
      readOn: '2026-12-14',
    });
    expect(holder(rows, 'Brodie')?.holder).toMatchObject({
      full: 'Creade V. Brodie, Jr.',
      suffix: 'jr',
    });
  });

  it('reads a council by district and at large, with accented names and nicknames', async () => {
    const { rows } = await lists('mol.html', `${M}36loc/mo/html/mol.html`, MONTGOMERY);
    const council = rows.filter((row) => row.bodyName === 'COUNTY COUNCIL');
    expect(council).toHaveLength(11);
    expect(holder(council, 'Balcombe')).toMatchObject({
      seat: 'Dist. 2',
      role: 'President',
      party: 'D',
    });
    expect(holder(council, 'Luedtke')).toMatchObject({ seat: 'Dist. 7', role: 'Vice-President' });
    expect(holder(council, 'Fani-González')).toMatchObject({
      seat: 'Dist. 6',
      holder: { first: 'Natali' },
    });
    expect(holder(council, 'Stewart')?.holder).toMatchObject({
      first: 'Kathleen',
      nickname: 'Kate',
    });
    expect(council.filter((row) => row.seat === 'At Large')).toHaveLength(4);
    expect(holder(council, 'Goldberg')?.holder?.full).toBe('Scott E. Goldberg');
  });

  it("reads a single elected official as the office, with the office's own page", async () => {
    const { rows } = await lists('moe.html', `${M}36loc/mo/html/moe.html`, MONTGOMERY);
    expect(holder(rows, 'Jawando')).toMatchObject({
      officeTitle: 'County Executive',
      bodyName: null,
      role: null,
      party: 'D',
      termEnd: '2030',
      termYears: 4,
      officePage: 'https://www.montgomerycountymd.gov/office-county-executive',
    });
    expect(holder(rows, 'McCarthy')).toMatchObject({
      officeTitle: "State's Attorney",
      termEnd: '2026',
    });
    expect(holder(rows, 'Rivera-Oven')).toMatchObject({
      bodyName: 'BOARD OF EDUCATION',
      seat: 'Dist. 1',
      termEnd: '2026',
    });
    expect(rows.some((row) => row.holder?.last === 'Maloo')).toBe(false);
  });

  it("keeps a body's president as the body's member, and drops degrees from names", async () => {
    const { rows } = await lists('ale.html', `${M}36loc/al/html/ale.html`, ALLEGANY);
    expect(holder(rows, 'Caporale')).toMatchObject({
      officeTitle: 'BOARD OF COUNTY COMMISSIONERS',
      role: 'President',
      officePage: 'https://www.alleganygov.org/377/Board-of-County-Commissioners',
    });
    expect(holder(rows, 'Bohn')?.holder?.full).toBe('David A. Bohn');
  });
});

describe('readElectedLists on municipal pages', () => {
  it("reads the mayor and council, each term's end, the month and the town's site", async () => {
    const { rows } = await municipal('aberdeen.html', '37mun/aberdeen/html/a.html');
    expect(rows).toHaveLength(5);
    expect(holder(rows, 'McGrady')).toMatchObject({
      unit: { name: 'Aberdeen', kind: 'municipality', county: 'Harford' },
      officeTitle: 'Mayor',
      bodyName: 'CITY COUNCIL',
      role: null,
      termEnd: '2027',
      termYears: 4,
      electionMonth: 11,
      meetingSchedule: '2nd & 4th Mondays, 7:00 p.m.',
      unitSite: 'https://www.aberdeenmd.gov/',
    });
    expect(holder(rows, 'Montgomery')).toMatchObject({
      officeTitle: 'CITY COUNCIL',
      termEnd: '2029',
    });
    expect(holder(rows, 'Montgomery')?.holder?.suffix).toBe('iii');
  });

  it('reads members marked with a footnote, and not the footnote', async () => {
    const accident = await municipal('accident.html', '37mun/accident/html/a.html');
    expect(accident.unread).toEqual([]);
    expect(accident.rows.map((row) => row.holder?.full)).toEqual([
      'Richard W. Carlson',
      'Wesley D. Brenneman',
      'Robert G. Hook',
      'Nicholas C. Ahern',
      'Amy D. Hook',
    ]);
    expect(holder(accident.rows, 'Ahern')).toMatchObject({
      termEnd: '2028',
      termYears: 2,
      electionMonth: 3,
    });
    const barclay = await municipal('barclay.html', '37mun/barclay/html/b.html');
    expect(barclay.rows).toHaveLength(3);
    expect(holder(barclay.rows, 'McKinney')).toMatchObject({
      electionMonth: 6,
      meetingSchedule: '3rd Wednesday, 7:00 p.m.',
    });
  });

  it("reads wards and the list's shared term end", async () => {
    const { rows } = await municipal('annapolis.html', '37mun/annapolis/html/a.html', 11);
    expect(holder(rows, 'Littmann')).toMatchObject({
      officeTitle: 'Mayor',
      party: 'D',
      termEnd: '2029',
    });
    expect(holder(rows, 'Huntley')).toMatchObject({ seat: 'Ward 1', termEnd: '2029' });
    expect(holder(rows, 'O’Neill')).toMatchObject({ seat: 'Ward 2' });
    expect(rows.filter((row) => row.seat?.startsWith('Ward') === true)).toHaveLength(8);
  });

  it('never carries an address, phone or email into a row', async () => {
    const pages = await Promise.all([
      municipal('aberdeen.html', '37mun/aberdeen/html/a.html'),
      municipal('annapolis.html', '37mun/annapolis/html/a.html'),
      lists('moe.html', `${M}36loc/mo/html/moe.html`, MONTGOMERY),
      lists('ale.html', `${M}36loc/al/html/ale.html`, ALLEGANY),
    ]);
    const text = JSON.stringify(pages);
    expect(text).not.toMatch(/@|\(555\)|Kelly Road|Monroe St|Parke St|fax/u);
  });

  it('strips dotless credentials and leading honorifics, and reads full month term expirations', () => {
    const sampleHtml = [
      '<html><body>',
      '<p>TOWN COUNCIL</p>',
      '<p><i>Elected by Voters to 4-year terms:</i><br>',
      'Dr. Avery Sample, PhD (D), <i>President, Subdistrict 2</i><br>',
      'Rev. Casey Example, MD (R), <i>At large</i></p>',
      '<p>Terms expire November 2028.</p>',
      '</body></html>',
    ].join('');
    const { rows, unread } = readElectedLists(sampleHtml, {
      unit: { state: 'MD', name: 'Fixture', kind: 'municipality', county: null },
      sourceUrl: `${M}37mun/fixture/html/f.html`,
      readOn: '2026-12-14',
      electionMonth: null,
      municipal: true,
    });
    expect(unread).toEqual([]);
    expect(rows.map((r) => [r.holder?.full, r.seat, r.role, r.termEnd])).toEqual([
      ['Avery Sample', 'Subdistrict 2', 'President', '2028-11'],
      ['Casey Example', 'At large', null, '2028-11'],
    ]);
  });
});

describe('readMarylandManual', () => {
  it('reads the counties, their branch pages and the municipalities through the fetcher', async () => {
    const bucket = createMemoryBucket();
    const page = async (name: string) => ({ body: await bytes(name), contentType: 'text/html' });
    const fetcher = fakeFetcher(bucket, {
      [MD_COUNTY_INDEX]: await page('county.html'),
      [`${M}36loc/al/html/al.html`]: await page('al.html'),
      [`${M}36loc/al/html/all.html`]: await page('all.html'),
      [`${M}36loc/al/html/ale.html`]: await page('ale.html'),
      [`${M}36loc/bcity/html/bcity.html`]: await page('bcity.html'),
      [`${M}36loc/bcity/html/bcityl.html`]: { kind: 'challenge', status: 403 },
      [MD_MUNICIPAL_INDEX]: await page('mun.html'),
      [MD_MUNICIPAL_ELECTIONS]: await page('munelect.html'),
      [`${M}37mun/aberdeen/html/a.html`]: await page('aberdeen.html'),
      [`${M}37mun/accident/html/a.html`]: await page('accident.html'),
      [`${M}37mun/annapolis/html/a.html`]: await page('annapolis.html'),
      [`${M}37mun/barclay/html/b.html`]: await page('barclay.html'),
    });
    const read = await readMarylandManual(fixtureContext({ bucket, fetcher, now: NOW }));
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.refused).toEqual([`${M}36loc/bcity/html/bcityl.html`]);
    expect(read.failed).toEqual([`${M}36loc/bcity/html/bcitye.html`]);
    expect(read.counts.documents).toBe(11);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.find((row) => row.formOfGovernment !== null)).toMatchObject({
      unit: ALLEGANY,
      formOfGovernment: 'Code Home Rule',
      unitSite: 'https://www.alleganygov.org/',
      holder: null,
    });
    expect(read.rows.find((row) => row.unit.name === 'Baltimore')).toMatchObject({
      unit: { kind: 'city' },
      unitSite: 'https://www.baltimorecity.gov/government',
    });
    expect(holder(read.rows, 'Carlson')).toMatchObject({ electionMonth: 3, readOn: '2026-12-14' });
    expect(holder(read.rows, 'Huntley')).toMatchObject({ electionMonth: 11 });
    expect(JSON.stringify(read)).not.toMatch(/@|\(555\)/u);
  });

  it("defers when the day's requests are spent", async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MD_COUNTY_INDEX]: { kind: 'disallowed', reason: 'daily_cap' },
    });
    expect(await readMarylandManual(fixtureContext({ bucket, fetcher, now: NOW }))).toEqual({
      kind: 'deferred',
      directory: 'md-manual',
    });
  });
});
