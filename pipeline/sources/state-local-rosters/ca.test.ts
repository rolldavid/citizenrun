import { join } from 'node:path';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  CA_ROSTER,
  CA_ROSTER_PAGE,
  findRosterFiles,
  holdStaleCaliforniaCityBlocks,
  parseCitiesText,
  parseCountiesText,
  readCaliforniaRoster,
  splitCouncil,
} from './ca.ts';
import type { DirectoryRow } from './types.ts';

const DIR = join(import.meta.dirname, '..', '__fixtures__', 'state-local-rosters', 'ca');
const NOW = new Date('2026-12-14T16:00:00.000Z');
const COUNTIES_URL = 'https://admin.cdn.sos.ca.gov/ca-roster/2026/counties.pdf';
const CITIES_URL = 'https://admin.cdn.sos.ca.gov/ca-roster/2026/cities-towns.pdf';
const SOURCE = { sourceUrl: COUNTIES_URL, readOn: '2026-12-14' };

async function savedText(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(DIR, name));
  return Buffer.from(bytes).toString('utf8');
}

function holders(rows: readonly DirectoryRow[], unit: string, office: string) {
  return rows
    .filter((row) => row.unit.name === unit && row.officeTitle === office && row.holder !== null)
    .map((row) => [row.seat, row.holder?.full, row.role]);
}

function rowText(row: DirectoryRow): string {
  return JSON.stringify(row);
}

describe('findRosterFiles', () => {
  it('finds the newest edition that links both the county and the city sections', async () => {
    const html = await savedText('california-roster.html');
    expect(findRosterFiles(html)).toEqual({
      year: 2026,
      counties: COUNTIES_URL,
      cities: CITIES_URL,
    });
  });

  it('returns null for a page that links no sections', () => {
    expect(findRosterFiles('<p>The roster has moved.</p>')).toBeNull();
  });

  it('finds year-prefixed, cal-roster, and uppercase PDF section links', () => {
    const html = [
      '<a href="https://admin.cdn.sos.ca.gov/cal-roster/2027/2027-counties.PDF">Counties</a>',
      '<a href="https://admin.cdn.sos.ca.gov/cal-roster/2027/2027-cities-towns.pdf">Cities</a>',
    ].join('');
    expect(findRosterFiles(html)).toEqual({
      year: 2027,
      counties: 'https://admin.cdn.sos.ca.gov/cal-roster/2027/2027-counties.PDF',
      cities: 'https://admin.cdn.sos.ca.gov/cal-roster/2027/2027-cities-towns.pdf',
    });
  });
});

describe('parseCountiesText', () => {
  it('reads every supervisor with the district printed beside the name', async () => {
    const { rows } = parseCountiesText(await savedText('counties.txt'), SOURCE);
    expect(holders(rows, 'Alameda', 'Board of Supervisors')).toEqual([
      ['District 1', 'David Haubert', null],
      ['District 2', 'Elisa Marquez', null],
      ['District 3', 'Lena Tam', null],
      ['District 4', 'Nate Miley', null],
      ['District 5', 'Nikki Fortunado Bas', null],
    ]);
    const supervisor = rows.find((row) => row.holder?.full === 'Charles Dobson');
    expect(supervisor).toMatchObject({
      directory: 'ca-roster',
      unit: { state: 'CA', name: 'Alpine', kind: 'county', county: null },
      bodyName: 'Board of Supervisors',
      selection: 'elected',
      unitSite: 'https://www.alpinecountyca.gov',
      sourceUrl: COUNTIES_URL,
      quote: 'District 1: Charles Dobson',
      readOn: '2026-12-14',
    });
    expect(supervisor?.holder).toMatchObject({ first: 'Charles', last: 'Dobson' });
  });

  it('reads each county officer as written, with a qualifier as the role', async () => {
    const { rows } = parseCountiesText(await savedText('counties.txt'), SOURCE);
    expect(holders(rows, 'Alameda', 'Sheriff-Coroner')).toEqual([[null, 'Yesenia Sanchez', null]]);
    expect(holders(rows, 'Alameda', 'County Counsel')).toEqual([
      [null, 'Andrea Weddle', 'Interim'],
    ]);
    expect(holders(rows, 'Alpine', 'Auditor-Controller')).toEqual([
      [null, 'Klaus Leitenbauer', 'Director of Finance'],
    ]);
    // A value that wraps onto the next line stays one value.
    expect(holders(rows, 'Alpine', 'Behavioral Health')).toEqual([
      [null, 'Angela Slais', 'Health and Human Services Director'],
    ]);
  });

  it('lists an office whose value names no one as unread, never as a holder', async () => {
    const { rows, unread } = parseCountiesText(await savedText('counties.txt'), SOURCE);
    expect(holders(rows, 'Alpine', 'Registrar of Voters')).toEqual([
      [null, 'Teola L Tremayne', 'County Clerk'],
    ]);
    expect(holders(rows, 'Alameda', 'Registrar of Voters')).toEqual([]);
    expect(unread).toContain('Registrar of Voters: Interim');
  });

  it('reads the superior court judges list, joining names split across lines', async () => {
    const { rows } = parseCountiesText(await savedText('counties.txt'), SOURCE);
    const judges = holders(rows, 'Alameda', 'Superior Court Judges').map(([, name]) => name);
    expect(judges).toHaveLength(69);
    expect(judges).toContain('Elisa Marie Della-Pianna');
    expect(judges).toContain('Pelayo Llamas Jr.');
    expect(judges).toContain('Charles A. Smiley III');
    expect(rows.find((row) => row.holder?.full === 'Pelayo Llamas Jr.')?.holder?.suffix).toBe('jr');
  });

  it("names a county's judges from its presiding lines when it prints no list", async () => {
    const { rows } = parseCountiesText(await savedText('counties.txt'), SOURCE);
    expect(holders(rows, 'Alpine', 'Superior Court Judges')).toEqual([
      [null, 'Richard D. Meyer', 'Presiding Judge'],
      [null, 'Scott W. Souers', 'Assistant Presiding Judge'],
    ]);
  });

  it('keeps the county site and drops every address, phone and email', async () => {
    const text = await savedText('counties.txt');
    expect(text).toMatch(/Telephone: \(555\)/u);
    const { rows } = parseCountiesText(text, SOURCE);
    expect(rows.find((row) => row.officeTitle === null)?.unitSite).toBe(
      'https://acgov.org/auditor',
    );
    for (const row of rows) {
      for (const value of [row.quote, row.role, row.officeTitle, row.holder?.full]) {
        expect(value === null || value === undefined || !looksPersonal(value)).toBe(true);
      }
      expect(rowText(row)).not.toMatch(/Address|Telephone|Fax|example\.test|Business Hours/u);
    }
  });

  it('reads nothing from text that is not the county section', () => {
    expect(parseCountiesText('Table of Contents\nState Senate\n', SOURCE)).toEqual({
      rows: [],
      unread: [],
    });
  });

  it('handles V suffixes, J.D./CPA credentials, em-dashes, and Honorable prefixes', () => {
    const sample = [
      'Fixture',
      'Address: 100 Main St',
      'Board of Supervisors',
      'District 1 — Honorable Avery Sample, V',
      'District 2: Casey Example, J.D., CPA',
      'Superior Court Judges',
      'Judge Morgan Fixture, V, Jordan Sample, PhD',
    ].join('\n');
    const { rows } = parseCountiesText(sample, SOURCE);
    expect(holders(rows, 'Fixture', 'Board of Supervisors')).toEqual([
      ['District 1', 'Avery Sample V', null],
      ['District 2', 'Casey Example', null],
    ]);
    expect(holders(rows, 'Fixture', 'Superior Court Judges')).toEqual([
      [null, 'Morgan Fixture V', null],
      [null, 'Jordan Sample', null],
    ]);
  });
});

describe('splitCouncil', () => {
  it('splits a list written with commas and a final "and"', () => {
    expect(
      splitCouncil(['Angelo Meza, Stevevonna Evans and Amanda', 'Uptergrove']).map((m) => m.name),
    ).toEqual(['Angelo Meza', 'Stevevonna Evans', 'Amanda Uptergrove']);
  });

  it('splits a list written one name a line', () => {
    expect(splitCouncil(['Kate Anderson', 'Chris Anstead']).map((m) => m.name)).toEqual([
      'Kate Anderson',
      'Chris Anstead',
    ]);
  });

  it('keeps the district printed after or before each name', () => {
    expect(
      splitCouncil(['Ryan Balius, District 1; Natalie Rubalcava, District', '3']).map((m) => [
        m.name,
        m.seat,
      ]),
    ).toEqual([
      ['Ryan Balius', 'District 1'],
      ['Natalie Rubalcava', 'District 3'],
    ]);
    expect(
      splitCouncil([
        'District 1 - Faye Maloney',
        "District 2 - Pa'tanisha Pierson (Vice Mayor)",
      ]).map((m) => [m.name, m.seat, m.role]),
    ).toEqual([
      ['Faye Maloney', 'District 1', null],
      ["Pa'tanisha Pierson", 'District 2', 'Vice Mayor'],
    ]);
    expect(
      splitCouncil([
        'District 1 - Vice Mayor Avery Sample',
        'District 2 - Mayor Pro Tem Casey Test',
      ]).map((m) => [m.name, m.seat, m.role]),
    ).toEqual([
      ['Avery Sample', 'District 1', 'Vice Mayor'],
      ['Casey Test', 'District 2', 'Mayor Pro Tem'],
    ]);
  });
});

describe('parseCitiesText', () => {
  const source = { sourceUrl: CITIES_URL, readOn: '2026-12-14' };

  it('reads the mayor, vice mayor and council of each city with its county', async () => {
    const { rows } = parseCitiesText(await savedText('cities-towns.txt'), source);
    expect(holders(rows, 'Adelanto', 'Mayor')).toEqual([[null, 'Gabriel Reyes', null]]);
    expect(holders(rows, 'Adelanto', 'City Council')).toEqual([
      [null, 'Daniel Ramos', 'Vice Mayor/Mayor Pro Tempore'],
      [null, 'Angelo Meza', null],
      [null, 'Stevevonna Evans', null],
      [null, 'Amanda Uptergrove', null],
    ]);
    const mayor = rows.find((row) => row.holder?.full === 'Gabriel Reyes');
    expect(mayor).toMatchObject({
      unit: { state: 'CA', name: 'Adelanto', kind: 'city', county: 'San Bernardino' },
      unitSite: 'https://adelantoca.gov/',
      quote: 'Mayor: Gabriel Reyes',
    });
  });

  it('places council members on the districts the roster prints', async () => {
    const { rows } = parseCitiesText(await savedText('cities-towns.txt'), source);
    expect(holders(rows, 'Anaheim', 'City Council')).toEqual([
      ['District 2', 'Carlos A. Leon', 'Vice Mayor/Mayor Pro Tempore'],
      ['District 1', 'Ryan Balius', null],
      ['District 3', 'Natalie Rubalcava', null],
      ['District 4', 'Norma Compos Kurtz', null],
      ['District 5', 'Kristen M. Maahs', null],
      ['District 6', 'Natalie Meeks', null],
    ]);
    expect(holders(rows, 'Antioch', 'City Council').slice(1)).toEqual([
      ['District 1', 'Tamisha Torres-Walker', null],
      ['District 2', 'Louie Rocha', null],
      ['District 4', 'Monica E. Wilson', null],
    ]);
    expect(holders(rows, 'Brentwood', 'Council')).toEqual([
      ['District 1', 'Faye Maloney', null],
      ['District 2', "Pa'tanisha Pierson", 'Vice Mayor'],
      ['District 3', 'Jovita Mendoza', null],
      ['District 4', 'Tony Oerlemans', null],
    ]);
  });

  it('reads the unlabelled meeting line after the council as its schedule', async () => {
    const { rows } = parseCitiesText(await savedText('cities-towns.txt'), source);
    const meetings = rows
      .filter((row) => row.meetingSchedule !== null)
      .map((row) => [row.unit.name, row.meetingSchedule]);
    expect(meetings).toContainEqual(['Adelanto', 'Every 2nd and 4th Wednesday at 11:00 a.m.']);
    expect(meetings).toContainEqual([
      'Anaheim',
      'Council meets at least two times each month on a Tuesday at 5:00 p.m., per approved annual calendar',
    ]);
    expect(meetings).toContainEqual(['Bradbury', 'THIRD TUESDAY OF EACH MONTH']);
    // A meeting line is never read as a council member.
    expect(rows.some((row) => /Tuesday|Wednesday/iu.test(row.holder?.full ?? ''))).toBe(false);
  });

  it('lists prose in place of a council list as unread, never as holders', async () => {
    const { rows, unread } = parseCitiesText(await savedText('cities-towns.txt'), source);
    expect(holders(rows, 'Blythe', 'City Council')).toEqual([
      [null, 'Johnny Rodriguez', 'Vice Mayor/Mayor Pro Tempore'],
    ]);
    expect(unread.some((line) => line.startsWith('The City Council is made up of five'))).toBe(
      true,
    );
  });

  it('keeps a role printed in brackets and drops a title before a name', async () => {
    const { rows } = parseCitiesText(await savedText('cities-towns.txt'), source);
    expect(holders(rows, 'San Francisco', 'Council')[0]).toEqual([
      null,
      'Aaron Peskin',
      'President',
    ]);
    expect(holders(rows, 'Bradbury', 'City Council')[1]).toEqual([null, 'BRUCE LATHROP', null]);
    expect(holders(rows, 'Agoura Hills', 'Police Chief')).toEqual([[null, 'Dustin Carr', null]]);
  });

  it('never lets an address, phone or email into a row', async () => {
    const text = await savedText('cities-towns.txt');
    expect(text).toMatch(/Email: office@example\.test/u);
    const { rows } = parseCitiesText(text, source);
    expect(rows.length).toBeGreaterThan(150);
    for (const row of rows) {
      expect(rowText(row)).not.toMatch(/example\.test|\(555\)|Address|Office Hours/u);
      expect(looksPersonal(row.quote)).toBe(false);
    }
  });

  it('starts a new city block for headings without "City of" (such as Oakland and Calistoga) so members are never filed under the preceding city', () => {
    const sample = [
      'City of Oakdale',
      '(County of Stanislaus)',
      'Mayor: Cherilyn Bairos',
      'City Council: Christopher Smith, Fred Smith',
      'Oakland',
      '(County of Alameda)',
      'Mayor: Barbara Lee',
      'City Council: Zac Unger, District 1; Charlene Wang, District 2',
      'City of Calipatria',
      '(County of Imperial)',
      'Mayor: Sylvia Chavez',
      'City Council: Javier Amezcua, Michael Luellen',
      'Calistoga',
      '(County of Napa)',
      'Mayor: Donald Williams',
      'City Council: Lisa Gift, Kevin Eisenberg',
    ].join('\n');

    const { rows, unread } = parseCitiesText(sample, source);
    expect(unread).toEqual([]);
    expect(holders(rows, 'Oakdale', 'Mayor')).toEqual([[null, 'Cherilyn Bairos', null]]);
    expect(holders(rows, 'Oakdale', 'City Council')).toEqual([
      [null, 'Christopher Smith', null],
      [null, 'Fred Smith', null],
    ]);
    expect(holders(rows, 'Oakland', 'Mayor')).toEqual([[null, 'Barbara Lee', null]]);
    expect(holders(rows, 'Oakland', 'City Council')).toEqual([
      ['District 1', 'Zac Unger', null],
      ['District 2', 'Charlene Wang', null],
    ]);
    expect(rows.find((r) => r.unit.name === 'Oakland')?.unit).toEqual({
      state: 'CA',
      name: 'Oakland',
      kind: 'city',
      county: 'Alameda',
    });
    expect(
      rows.some(
        (r) =>
          r.unit.name === 'Oakdale' &&
          (r.holder?.full === 'Barbara Lee' || r.holder?.full === 'Zac Unger'),
      ),
    ).toBe(false);
    expect(holders(rows, 'Calipatria', 'Mayor')).toEqual([[null, 'Sylvia Chavez', null]]);
    expect(holders(rows, 'Calistoga', 'Mayor')).toEqual([[null, 'Donald Williams', null]]);
    expect(holders(rows, 'Calistoga', 'City Council')).toEqual([
      [null, 'Lisa Gift', null],
      [null, 'Kevin Eisenberg', null],
    ]);
  });

  it('holds a city block when two Mayor lines appear inside the same block', () => {
    const corrupted = [
      'City of Oakdale',
      '(County of Stanislaus)',
      'Mayor: Cherilyn Bairos',
      'City Council: Christopher Smith',
      'Mayor: Barbara Lee',
      'City Council: Zac Unger',
      'City of Calipatria',
      '(County of Imperial)',
      'Mayor: Sylvia Chavez',
    ].join('\n');

    const { rows, unread } = parseCitiesText(corrupted, source);
    expect(rows.filter((r) => r.unit.name === 'Oakdale')).toEqual([]);
    expect(unread.some((line) => line.includes('Oakdale') && line.includes('2 mayors'))).toBe(true);
    expect(holders(rows, 'Calipatria', 'Mayor')).toEqual([[null, 'Sylvia Chavez', null]]);
  });
});

describe('readCaliforniaRoster', () => {
  it('reads the page and both current sections through the fetcher', async () => {
    const page = await readSavedSample(join(DIR, 'california-roster.html'));
    const counties = await savedText('counties.txt');
    const cities = await savedText('cities-towns.txt');
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [CA_ROSTER_PAGE]: { body: page.bytes, contentType: 'text/html; charset=UTF-8' },
      [COUNTIES_URL]: { body: 'counties-pdf', contentType: 'application/pdf' },
      [CITIES_URL]: { body: 'cities-pdf', contentType: 'application/pdf' },
    });
    const read = await readCaliforniaRoster(fixtureContext({ bucket, fetcher, now: NOW }), {
      pdfText: (bytes) =>
        Promise.resolve(Buffer.from(bytes).toString('utf8') === 'counties-pdf' ? counties : cities),
    });
    expect(fetcher.requests.map((req) => [req.url, req.class, req.state])).toEqual([
      [CA_ROSTER_PAGE, 'adapter', 'CA'],
      [COUNTIES_URL, 'adapter', 'CA'],
      [CITIES_URL, 'adapter', 'CA'],
    ]);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.documents).toBe(3);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.some((row) => row.sourceUrl === COUNTIES_URL)).toBe(true);
    expect(read.rows.some((row) => row.sourceUrl === CITIES_URL)).toBe(true);
    expect(read.rows.every((row) => row.readOn === '2026-12-14')).toBe(true);
    expect(read.unreadLines).toContain('Registrar of Voters: Interim');
  });

  it('reports a refused page, a spent daily count and a page with no sections', async () => {
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });
    expect(
      await readCaliforniaRoster(ctx({ [CA_ROSTER_PAGE]: { kind: 'challenge', status: 403 } })),
    ).toEqual({
      kind: 'refused',
      directory: 'ca-roster',
      url: CA_ROSTER_PAGE,
      status: 403,
    });
    expect(
      await readCaliforniaRoster(
        ctx({ [CA_ROSTER_PAGE]: { kind: 'disallowed', reason: 'daily_cap' } }),
      ),
    ).toEqual({ kind: 'deferred', directory: 'ca-roster' });
    expect(
      await readCaliforniaRoster(
        ctx({ [CA_ROSTER_PAGE]: { body: '<p>Moved.</p>', contentType: 'text/html' } }),
      ),
    ).toEqual({ kind: 'not_found', directory: 'ca-roster', url: CA_ROSTER_PAGE });
  });

  it('never reports silent ok when section PDFs fail, are both refused, or parse zero rows', async () => {
    const page = await readSavedSample(join(DIR, 'california-roster.html'));
    const counties = await savedText('counties.txt');
    const bucket = createMemoryBucket();
    const ctx = (answer: Parameters<typeof fakeFetcher>[1]) =>
      fixtureContext({ bucket, fetcher: fakeFetcher(bucket, answer), now: NOW });

    // Both PDFs refused -> refused (not ok_partly_refused with 0 rows).
    expect(
      await readCaliforniaRoster(
        ctx({
          [CA_ROSTER_PAGE]: { body: page.bytes, contentType: 'text/html' },
          [COUNTIES_URL]: { kind: 'challenge', status: 403 },
          [CITIES_URL]: { kind: 'challenge', status: 403 },
        }),
      ),
    ).toEqual({ kind: 'refused', directory: 'ca-roster', url: COUNTIES_URL, status: null });

    // Transient fetch failure on either PDF -> fetch_error (retains prior rows and retries).
    expect(
      await readCaliforniaRoster(
        ctx({
          [CA_ROSTER_PAGE]: { body: page.bytes, contentType: 'text/html' },
          [COUNTIES_URL]: { body: 'counties-pdf', contentType: 'application/pdf' },
          [CITIES_URL]: { kind: 'error', status: 503, reason: 'http_status' },
        }),
        { pdfText: () => Promise.resolve(counties) },
      ),
    ).toEqual({ kind: 'fetch_error', directory: 'ca-roster', url: CITIES_URL });

    // Unreadable or layout-changed PDFs yielding zero rows -> format (not silent empty ok).
    expect(
      await readCaliforniaRoster(
        ctx({
          [CA_ROSTER_PAGE]: { body: page.bytes, contentType: 'text/html' },
          [COUNTIES_URL]: { body: 'bad-pdf', contentType: 'application/pdf' },
          [CITIES_URL]: { body: 'bad-pdf', contentType: 'application/pdf' },
        }),
        { pdfText: () => Promise.reject(new Error('unreadable')) },
      ),
    ).toEqual({ kind: 'format', directory: 'ca-roster', url: COUNTIES_URL });

    // One PDF refused while the other succeeds still returns ok with refused recorded.
    const partial = await readCaliforniaRoster(
      ctx({
        [CA_ROSTER_PAGE]: { body: page.bytes, contentType: 'text/html' },
        [COUNTIES_URL]: { body: 'counties-pdf', contentType: 'application/pdf' },
        [CITIES_URL]: { kind: 'challenge', status: 403 },
      }),
      { pdfText: () => Promise.resolve(counties) },
    );
    expect(partial.kind).toBe('ok');
    if (partial.kind === 'ok') {
      expect(partial.refused).toEqual([CITIES_URL]);
      expect(partial.rows.length).toBeGreaterThan(0);
    }
  });

  it('falls back to direct CDN PDFs when the landing page is refused, including 2026 fallback before 2027 publishes', async () => {
    const counties = await savedText('counties.txt');
    const cities = await savedText('cities-towns.txt');
    const bucket = createMemoryBucket();
    const pdfText = (bytes: Uint8Array) =>
      Promise.resolve(Buffer.from(bytes).toString('utf8') === 'counties' ? counties : cities);

    // Landing page 403 in 2026 -> reads 2026 CDN PDFs directly.
    const ctx2026 = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [CA_ROSTER_PAGE]: { kind: 'challenge', status: 403 },
        [COUNTIES_URL]: { body: 'counties', contentType: 'application/pdf' },
        [CITIES_URL]: { body: 'cities', contentType: 'application/pdf' },
      }),
      now: NOW,
    });
    const res2026 = await readCaliforniaRoster(ctx2026, { pdfText });
    expect(res2026.kind).toBe('ok');
    if (res2026.kind === 'ok') expect(res2026.rows.length).toBeGreaterThan(0);

    // Landing page 403 in early 2027 with 2027 folder 404 -> falls back cleanly to 2026 folder.
    const ctx2027 = fixtureContext({
      bucket,
      fetcher: fakeFetcher(bucket, {
        [CA_ROSTER_PAGE]: { kind: 'challenge', status: 403 },
        'https://admin.cdn.sos.ca.gov/ca-roster/2027/counties.pdf': {
          kind: 'error',
          status: 404,
          reason: 'http_status',
        },
        'https://admin.cdn.sos.ca.gov/ca-roster/2027/cities-towns.pdf': {
          kind: 'error',
          status: 404,
          reason: 'http_status',
        },
        [COUNTIES_URL]: { body: 'counties', contentType: 'application/pdf' },
        [CITIES_URL]: { body: 'cities', contentType: 'application/pdf' },
      }),
      now: new Date('2027-01-15T16:00:00.000Z'),
    });
    const res2027 = await readCaliforniaRoster(ctx2027, { pdfText });
    expect(res2027.kind).toBe('ok');
    if (res2027.kind === 'ok') expect(res2027.rows.length).toBeGreaterThan(0);
  });

  it('holds back a California city council block from ca-roster when half or more differ from newer sources', () => {
    const offices = new Map([
      [
        'ca-sf-council',
        {
          jurisdictionKey: 'census:060001',
          jurisdictionKind: 'city',
          officeTypeId: 'city-council',
        },
      ],
      [
        'ca-oak-council',
        {
          jurisdictionKey: 'census:060002',
          jurisdictionKind: 'city',
          officeTypeId: 'city-council',
        },
      ],
      [
        'ca-county-sup',
        {
          jurisdictionKey: 'census:060099',
          jurisdictionKind: 'county',
          officeTypeId: 'county-commission',
        },
      ],
    ]);
    const mk = (
      kind: string,
      officeKey: string,
      first: string,
      last: string,
      directory?: string,
    ) => ({
      kind,
      ...(directory === undefined ? {} : { directory }),
      officeKey,
      name: `${first} ${last}`,
      first,
      last,
    });
    const holdings = [
      // Stale city (SF): 4 roster members, 2 replaced in newer body_page -> 2/4 = 50% differ -> hold whole block!
      mk('directory', 'ca-sf-council', 'Alice', 'One', CA_ROSTER.key),
      mk('directory', 'ca-sf-council', 'Bob', 'Two', CA_ROSTER.key),
      mk('directory', 'ca-sf-council', 'Carol', 'Three', CA_ROSTER.key),
      mk('directory', 'ca-sf-council', 'Dan', 'Four', CA_ROSTER.key),
      mk('body_page', 'ca-sf-council', 'Alice', 'One'),
      mk('body_page', 'ca-sf-council', 'Bob', 'Two'),
      mk('body_page', 'ca-sf-council', 'Eve', 'Five'),
      mk('body_page', 'ca-sf-council', 'Frank', 'Six'),
      // Mostly-matching city (Oakland): 4 roster members, only 1 differs in newer source -> 1/4 < 50% -> keep!
      mk('directory', 'ca-oak-council', 'Grace', 'Seven', CA_ROSTER.key),
      mk('directory', 'ca-oak-council', 'Heidi', 'Eight', CA_ROSTER.key),
      mk('directory', 'ca-oak-council', 'Ivan', 'Nine', CA_ROSTER.key),
      mk('directory', 'ca-oak-council', 'Judy', 'Ten', CA_ROSTER.key),
      mk('body_page', 'ca-oak-council', 'Grace', 'Seven'),
      mk('body_page', 'ca-oak-council', 'Heidi', 'Eight'),
      mk('body_page', 'ca-oak-council', 'Ivan', 'Nine'),
      mk('body_page', 'ca-oak-council', 'Karl', 'Eleven'),
      // County supervisor from ca-roster is never touched by the city council block hold.
      mk('directory', 'ca-county-sup', 'Liam', 'Twelve', CA_ROSTER.key),
    ];

    const result = holdStaleCaliforniaCityBlocks({ holdings, existingHolders: [], offices });
    expect(result.heldCities).toEqual(['census:060001']);
    expect(result.heldRows).toBe(4);
    expect(
      result.holdings.filter(
        (h) => h.officeKey === 'ca-sf-council' && h.directory === CA_ROSTER.key,
      ),
    ).toEqual([]);
    expect(
      result.holdings.filter((h) => h.officeKey === 'ca-sf-council' && h.kind === 'body_page'),
    ).toHaveLength(4);
    expect(
      result.holdings.filter(
        (h) => h.officeKey === 'ca-oak-council' && h.directory === CA_ROSTER.key,
      ),
    ).toHaveLength(4);
    expect(result.holdings.some((h) => h.officeKey === 'ca-county-sup')).toBe(true);
  });
});
