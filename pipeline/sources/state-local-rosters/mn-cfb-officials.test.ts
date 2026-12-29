import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MN_CFB_GRID_URL,
  MN_CFB_OFFICIALS,
  MN_CFB_VIEWER_URL,
  MN_COURT_SEAT_CAPS,
  parseMnCfbOfficialsJson,
  readMnCfbOfficials,
} from './mn-cfb-officials.ts';
import { MN_JUDICIAL_BALLOT_URLS, MN_STATEWIDE_JUDICIAL_BALLOT_URLS } from './mn-judges-ballot.ts';

function streamFetcher(
  bucket: ReturnType<typeof createMemoryBucket>,
  response: { readonly body: string } | 'challenge',
): Fetcher & { readonly streamRequests: FetchRequest[] } {
  const base = fakeFetcher(bucket, {});
  const streamRequests: FetchRequest[] = [];
  return {
    ...base,
    streamRequests,
    async stream(req, consumer) {
      streamRequests.push(req);
      if (response === 'challenge') return { kind: 'challenge', status: 403 };
      const bytes = new TextEncoder().encode(response.body);
      const result = await consumer(Readable.from([bytes]), {
        status: 200,
        contentType: 'application/json',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: bytes.byteLength,
      });
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: bytes.byteLength,
        aborted: result === 'abort',
      };
    },
  };
}

const SAMPLE_GRID_JSON = {
  data: [
    // Elected SWCD supervisors (5-seat cap)
    {
      agency_name: 'Dakota County SWCD',
      office_title: 'Supervisor District 1',
      official_name: 'Nolan, Laura',
      email: 'laura@example.org',
      phone: '651-555-0100',
    },
    {
      agency_name: 'Dakota County SWCD',
      office_title: 'Supervisor District 2',
      official_name: 'Kevin Walsh',
    },
    // Elected County Commissioners (Hennepin allows 7; Aitkin allows 5)
    {
      agency_name: 'Aitkin County',
      office_title: 'County Commissioner District 3',
      official_name: 'Travis Leiviska',
      updated_date: '2026-08-15',
    },
    // Elected Minnesota Judges
    {
      agency_name: 'Minnesota Supreme Court',
      office_title: 'Chief Justice',
      official_name: 'Hudson, Natalie',
    },
    {
      agency_name: '8th Judicial District',
      office_title: 'District Court Judge',
      official_name: 'Thomas Van Hon',
    },
    // Excluded: retired/senior judge, referee, watershed appointee, state agency appointee, staff
    {
      agency_name: '8th Judicial District',
      office_title: 'Senior Judge',
      official_name: 'Retired Person',
    },
    {
      agency_name: '4th Judicial District',
      office_title: 'District Court Referee',
      official_name: 'Appointed Referee',
    },
    {
      agency_name: 'Minnehaha Creek Watershed District',
      office_title: 'Board Member',
      official_name: 'Appointed Manager',
    },
    {
      agency_name: 'Metropolitan Council',
      office_title: 'Council Member',
      official_name: 'State Appointee',
    },
    {
      agency_name: 'Dakota County SWCD',
      office_title: 'District Manager',
      official_name: 'Staff Manager',
    },
    // Over-capacity SWCD board (6 > 5) must be held whole
    { agency_name: 'Overfull SWCD', office_title: 'Supervisor', official_name: 'Alice Alpha' },
    { agency_name: 'Overfull SWCD', office_title: 'Supervisor', official_name: 'Bob Bravo' },
    { agency_name: 'Overfull SWCD', office_title: 'Supervisor', official_name: 'Carol Charlie' },
    { agency_name: 'Overfull SWCD', office_title: 'Supervisor', official_name: 'Dan Delta' },
    { agency_name: 'Overfull SWCD', office_title: 'Supervisor', official_name: 'Eve Echo' },
    { agency_name: 'Overfull SWCD', office_title: 'Supervisor', official_name: 'Frank Foxtrot' },
  ],
};

describe('Minnesota CFB Agencies with Their Officials reader', () => {
  it('retains elected SWCD supervisors, districted commissioners, and Minnesota judges while excluding districtless commissioners, appointees, staff, PII, and over-capacity rosters', () => {
    const parsed = parseMnCfbOfficialsJson(SAMPLE_GRID_JSON, {
      sourceUrl: MN_CFB_VIEWER_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      ['county', 'Aitkin', 'County Commissioner', 'District 3', 'Travis Leiviska'],
      [
        null,
        'Minnesota',
        'Judge of the District Court, Eighth Judicial District',
        null,
        'Thomas Van Hon',
      ],
      [null, 'Minnesota', 'Chief Justice of the Minnesota Supreme Court', null, 'Natalie Hudson'],
      [
        'special_district',
        'Dakota County Soil and Water Conservation District',
        'Soil and Water Conservation District Supervisor',
        'District 2',
        'Kevin Walsh',
      ],
      [
        'special_district',
        'Dakota County Soil and Water Conservation District',
        'Soil and Water Conservation District Supervisor',
        'District 1',
        'Laura Nolan',
      ],
    ]);

    const serialized = JSON.stringify(parsed.rows);
    expect(serialized).toContain('Natalie Hudson');
    expect(serialized).toContain('Thomas Van Hon');
    expect(serialized).not.toContain('Retired Person');
    expect(serialized).not.toContain('Appointed Referee');
    expect(serialized).not.toContain('Appointed Manager');
    expect(serialized).not.toContain('State Appointee');
    expect(serialized).not.toContain('Staff Manager');
    expect(serialized).not.toContain('Alice Alpha');
    expect(serialized).not.toContain('laura@example.org');
    expect(serialized).not.toContain('651-555-0100');

    expect(parsed.unread.some((line) => line.includes('Overfull'))).toBe(true);
  });

  it('parses the live cols/data keyed-array grid format, strips SWCD area suffixes, allows Olmsted 7 commissioners, keeps judges, and drops districtless commissioners', () => {
    const livePayload = {
      cols: ['AgencyName', 'Position', 'OfficialName'],
      data: {
        '401': [
          [
            'Beltrami Soil and Water Conservation District (NW)/Area 1',
            'Supervisor',
            'Nolan, Laura',
          ],
          ['Beltrami SWCD (NW)/Area 1', 'Supervisor', 'Kevin Walsh'],
        ],
        '402': [
          ['Dakota County SWCD Metro/Area 4', 'Supervisor', 'Maya Lin'],
          ['Rice Soil and Water Conservation District (SE)/Area 7', 'Board Member', 'Sam Patel'],
        ],
        '501': [
          // Districtless county commissioners cannot match districted county boards.
          ['Hennepin County', 'County Commissioner', 'Districtless Person'],
          ['St. Louis County', 'County Commissioner', 'Another Districtless'],
        ],
        '601': [
          ['Minnesota Supreme Court', 'Chief Justice', 'Hudson, Natalie'],
          ['4th Judicial District', 'District Court Judge', 'Thomas Van Hon'],
        ],
      },
    };

    const parsed = parseMnCfbOfficialsJson(livePayload, {
      sourceUrl: MN_CFB_VIEWER_URL,
      readOn: '2026-12-28',
    });
    expect(parsed).not.toBeNull();
    if (!parsed) return;

    expect(
      parsed.rows.map((r) => [r.unit.kind, r.unit.name, r.officeTitle, r.seat, r.holder?.full]),
    ).toEqual([
      [
        null,
        'Minnesota',
        'Judge of the District Court, Fourth Judicial District',
        null,
        'Thomas Van Hon',
      ],
      [null, 'Minnesota', 'Chief Justice of the Minnesota Supreme Court', null, 'Natalie Hudson'],
      [
        'special_district',
        'Beltrami Soil and Water Conservation District',
        'Soil and Water Conservation District Supervisor',
        null,
        'Kevin Walsh',
      ],
      [
        'special_district',
        'Beltrami Soil and Water Conservation District',
        'Soil and Water Conservation District Supervisor',
        null,
        'Laura Nolan',
      ],
      [
        'special_district',
        'Dakota County Soil and Water Conservation District',
        'Soil and Water Conservation District Supervisor',
        null,
        'Maya Lin',
      ],
      [
        'special_district',
        'Rice Soil and Water Conservation District',
        'Soil and Water Conservation District Supervisor',
        null,
        'Sam Patel',
      ],
    ]);
    expect(parsed.unread).toEqual([]);
  });

  it('streams the JSON grid strictly in memory with zero bucket writes', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, { body: JSON.stringify(SAMPLE_GRID_JSON) });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });

    const result = await readMnCfbOfficials(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(MN_CFB_OFFICIALS.key);
    expect(result.rows).toHaveLength(5);
    expect(result.counts.documents).toBe(1);
    expect(fetcher.streamRequests).toHaveLength(1);
    expect(fetcher.streamRequests[0]?.url).toBe(MN_CFB_GRID_URL);
    expect(fetcher.streamRequests[0]?.transientStream).toBe(true);
    const keys: string[] = [];
    for await (const entry of bucket.list('')) keys.push(entry.key);
    expect(keys).toEqual([]);
  });

  it('returns refused when the grid endpoint answers with a challenge', async () => {
    const bucket = createMemoryBucket();
    const fetcher = streamFetcher(bucket, 'challenge');
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00Z') });
    const result = await readMnCfbOfficials(ctx);
    expect(result.kind).toBe('refused');
  });

  it('caps the ten trial courts at 296 seats and allows seven commissioners in Olmsted County', () => {
    const districtCaps = [
      MN_COURT_SEAT_CAPS['1st Judicial District'],
      MN_COURT_SEAT_CAPS['2nd Judicial District'],
      MN_COURT_SEAT_CAPS['3rd Judicial District'],
      MN_COURT_SEAT_CAPS['4th Judicial District'],
      MN_COURT_SEAT_CAPS['5th Judicial District'],
      MN_COURT_SEAT_CAPS['6th Judicial District'],
      MN_COURT_SEAT_CAPS['7th Judicial District'],
      MN_COURT_SEAT_CAPS['8th Judicial District'],
      MN_COURT_SEAT_CAPS['9th Judicial District'],
      MN_COURT_SEAT_CAPS['10th Judicial District'],
    ];
    expect(districtCaps).toEqual([36, 29, 24, 63, 18, 16, 30, 11, 24, 45]);
    expect(districtCaps.reduce<number>((sum, n) => sum + (n ?? 0), 0)).toBe(296);

    const sevenOlmsted = {
      data: [
        'Alice Adams',
        'Bob Baker',
        'Carol Clark',
        'Dan Davis',
        'Eve Evans',
        'Frank Foster',
        'Grace Green',
      ].map((name, i) => ({
        agency_name: 'Olmsted County',
        office_title: `County Commissioner District ${String(i + 1)}`,
        official_name: name,
      })),
    };
    const parsedSeven = parseMnCfbOfficialsJson(sevenOlmsted, {
      sourceUrl: MN_CFB_VIEWER_URL,
      readOn: '2026-12-26',
    });
    expect(parsedSeven).not.toBeNull();
    expect(parsedSeven?.rows).toHaveLength(7);
    expect(parsedSeven?.unread).toEqual([]);

    const eightOlmsted = {
      data: [
        ...sevenOlmsted.data,
        {
          agency_name: 'Olmsted County',
          office_title: 'County Commissioner District 8',
          official_name: 'Henry Hill',
        },
      ],
    };
    const parsedEight = parseMnCfbOfficialsJson(eightOlmsted, {
      sourceUrl: MN_CFB_VIEWER_URL,
      readOn: '2026-12-26',
    });
    expect(parsedEight).not.toBeNull();
    expect(parsedEight?.rows).toHaveLength(0);
    expect(parsedEight?.unread.some((line) => line.includes('Olmsted'))).toBe(true);
  });

  it('enriches sitting MN judges from readMnCfbOfficials with seat numbers and statutory six-year term ends from 2022/2024/2026 ballot files', async () => {
    const mediaRow = (id: string, title: string, name: string, votes: number) =>
      [
        'MN',
        '',
        '',
        id,
        title,
        '01',
        '9001',
        name,
        '',
        '',
        'NP',
        '10',
        '10',
        String(votes),
        '99.00',
        String(votes + 10),
      ].join(';');

    const gridPayload = {
      data: [
        {
          agency_name: 'Minnesota Supreme Court',
          office_title: 'Chief Justice',
          official_name: 'Hudson, Natalie',
        },
        {
          agency_name: 'Minnesota Court of Appeals',
          office_title: 'Judge',
          official_name: 'Frisch, Jennifer',
        },
        {
          agency_name: '8th Judicial District',
          office_title: 'District Court Judge',
          official_name: 'Thomas Van Hon',
        },
        {
          agency_name: '4th Judicial District',
          office_title: 'District Court Judge',
          official_name: 'Outgoing Judge',
        },
        {
          agency_name: '4th Judicial District',
          office_title: 'District Court Judge',
          official_name: 'Appointed Judge',
        },
        {
          agency_name: 'Aitkin County',
          office_title: 'County Commissioner District 3',
          official_name: 'Travis Leiviska',
        },
      ],
    };

    const bucket = createMemoryBucket();
    const statewide2024 = MN_STATEWIDE_JUDICIAL_BALLOT_URLS[2024] ?? '';
    const district2022 = MN_JUDICIAL_BALLOT_URLS[2022] ?? '';
    const district2024 = MN_JUDICIAL_BALLOT_URLS[2024] ?? '';
    const district2026 = MN_JUDICIAL_BALLOT_URLS[2026] ?? '';
    const base = fakeFetcher(bucket, {
      [statewide2024]: {
        body: [
          mediaRow('0331', 'Chief Justice - Supreme Court', 'Natalie Hudson', 1800000),
          mediaRow('0342', 'Judge - Court of Appeals 12', 'Jennifer Frisch', 1750000),
        ].join('\n'),
        contentType: 'text/plain',
      },
      [district2022]: {
        body: mediaRow('8801', 'Judge - 8th District Court 4', 'Thomas Van Hon', 42000),
        contentType: 'text/plain',
      },
      [district2024]: {
        body: mediaRow('8409', 'Judge - 4th District Court 9', 'Outgoing Judge', 210000),
        contentType: 'text/plain',
      },
      [district2026]: {
        body: mediaRow('8409', 'Judge - 4th District Court 9', 'Incoming Winner', 235000),
        contentType: 'text/plain',
      },
    });
    const fetcher: Fetcher = {
      ...base,
      async stream(req, consumer) {
        const bytes = new TextEncoder().encode(JSON.stringify(gridPayload));
        const outcome = await consumer(Readable.from([bytes]), {
          status: 200,
          contentType: 'application/json',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: bytes.byteLength,
        });
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status: 200,
          bytes: bytes.byteLength,
          aborted: outcome === 'abort',
        };
      },
    };

    // On 2027-01-04, 2026 winners take office and every ballot-matched judge gets seat + termEnd.
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-04T12:00:00Z') });
    const result = await readMnCfbOfficials(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    const byName = new Map(result.rows.map((r) => [r.holder?.full, r]));
    // Non-judicial county commissioner preserved untouched.
    expect(byName.get('Travis Leiviska')).toMatchObject({
      officeTitle: 'County Commissioner',
      seat: 'District 3',
    });
    // Supreme Court Chief Justice + Court of Appeals Judge from judicial.txt (2024 -> 2031-01-06).
    expect(byName.get('Natalie Hudson')).toMatchObject({
      officeTitle: 'Chief Justice of the Minnesota Supreme Court',
      seat: null,
      termStart: '2025-01-06',
      termEnd: '2031-01-06',
    });
    expect(byName.get('Jennifer Frisch')).toMatchObject({
      officeTitle: 'Judge of the Minnesota Court of Appeals',
      seat: 'Seat 12',
      termStart: '2025-01-06',
      termEnd: '2031-01-06',
    });
    // District court 2022 winner from judicialdst.txt (2022 -> 2029-01-01).
    expect(byName.get('Thomas Van Hon')).toMatchObject({
      officeTitle: 'Judge of the District Court, Eighth Judicial District',
      seat: 'Seat 4',
      termStart: '2023-01-02',
      termEnd: '2029-01-01',
    });
    // 2026 ballot winner replaces lagging CFB incumbent in Seat 9 on 2027-01-04 (2026 -> 2033-01-03).
    expect(byName.has('Outgoing Judge')).toBe(false);
    expect(byName.get('Incoming Winner')).toMatchObject({
      officeTitle: 'Judge of the District Court, Fourth Judicial District',
      seat: 'Seat 9',
      termStart: '2027-01-04',
      termEnd: '2033-01-03',
    });
    // Appointed judge with no ballot match remains seated without seat number or term end.
    expect(byName.get('Appointed Judge')).toMatchObject({
      officeTitle: 'Judge of the District Court, Fourth Judicial District',
      seat: null,
      termStart: null,
      termEnd: null,
    });
  });
});
