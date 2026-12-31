import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { loadSources } from '../../lib/data-files.ts';
import { makeFetcher, removeStateDirs, robotsAnswer } from '../../lib/fetch/test-fakes.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  corroborateWaContestedPcos,
  waElectedCsv,
  waElectedPost,
  waElectedSource,
  waElectedSources,
  readWaElected,
} from './wa-elected.ts';
const day = '2026-12-21';
const source = waElectedSource('wa-pierce-elected-pcos');
if (!source) throw Error('missing county');
const county = source;
const url = county.url;
const form =
  '<form action="' +
  url +
  '"><input type="hidden" name="__VIEWSTATE" value="state"/><select id="ddlCounty" name="ddlCounty"><option value="27" selected>Pierce</option></select><select id="ddlElection" name="ddlElection"><option value="898" selected>PRIMARY 2026 (08/04/2026) (Primary)</option></select><input name="grid$ExportToCsvButton" title="Export to CSV" type="button"/></form>';
const header =
  'District Type,District,Race,Term Type,Term Length,Name,Mailing Address,Email,Phone,Filing Date,Party Preference,Status,Election Status';
const winner =
  'PRECINCT,02-101,Precinct Committee Officer - Democratic,Regular,2,Avery Example,private-address,private-mail,private-phone,private-filed,,Active,Elected';
const csv = (...rows: string[]) => Buffer.from([header, ...rows].join('\n'));
const read = (...rows: string[]) => waElectedCsv(county, csv(...rows), day)?.rows;
afterEach(removeStateDirs);
describe('Washington official county primary election status', () => {
  it('registers one outcome per reviewed county and restricts Clallam to Republican PCOs', async () => {
    const file = await loadSources();
    expect(waElectedSources).toHaveLength(38);
    expect(new Set(waElectedSources.map((s) => s.fips)).size).toBe(38);
    for (const s of waElectedSources) {
      expect(s.county).not.toBe('Clark');
      expect(s.parties).toEqual(
        s.county === 'Clallam' ? ['republican'] : ['democratic', 'republican'],
      );
      expect(file.find((r) => r.id === s.key)).toMatchObject({
        url: s.url,
        state: 'WA',
        county_geoid: s.fips,
        cadence: 'weekly',
      });
    }
  });
  it('collapses whitespace in seat and name while preserving punctuation and blocking a repeated seat', () => {
    const first = winner
      .replace('02-101', '  001  CP3  ')
      .replace('Avery Example', '  Avery  Example ');
    expect(read(first)?.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['001 CP3', 'Avery Example'],
    ]);
    expect(
      read(first, winner.replace('02-101', '001 CP3').replace('Avery Example', 'Jules Example')),
    ).toEqual([]);
  });
  it('requires the reviewed date and county on the same export form', () => {
    expect(waElectedPost(county, form)).toBeTruthy();
    for (const bad of [
      form.replace('Pierce', 'Clark'),
      form.replace('27" selected', '26" selected'),
      form.replace('08/04/2026', '08/04/2024'),
      form.replace('898" selected', '899" selected'),
      form.replace('voter.votewa.gov', 'different.example.org'),
      form.replace('grid$ExportToCsvButton', 'wrong'),
      form + form,
    ])
      expect(waElectedPost(county, bad)).toBeNull();
  });
  it('reads the ordinary complete report without retaining contact or filing fields', async () => {
    const posts: URLSearchParams[] = [];
    const { bucket, fetcher } = await makeFetcher({
      handler(req, target) {
        if (target.pathname === '/robots.txt') return robotsAnswer(target);
        if (req.method === 'GET')
          return { status: 200, headers: { 'content-type': 'text/html' }, body: form };
        posts.push(new URLSearchParams(Buffer.from(req.body ?? []).toString()));
        return { status: 200, headers: { 'content-type': 'text/csv' }, body: csv(winner) };
      },
    });
    try {
      const result = await readWaElected(
        fixtureContext({ bucket, fetcher, now: new Date(day) }),
        county,
      );
      expect(result).toMatchObject({
        kind: 'ok',
        rows: [
          {
            seat: '02-101',
            asOf: '2026-08-04',
            readOn: day,
            party: 'democratic',
            sourceUrl: url,
            holder: { full: 'Avery Example' },
            termStart: null,
            termEnd: null,
          },
        ],
      });
      expect(JSON.stringify(result)).not.toContain('private-');
      expect(posts).toHaveLength(1);
      expect(posts[0]?.get('__EVENTTARGET')).toBe('grid$ExportToCsvButton');
    } finally {
      await fetcher.close();
    }
  });
  it('normalizes long dashes and trailing spaces in race titles and precinct labels while rejecting county-specific mismatches', () => {
    for (const [name, title] of [
      ['lewis', 'Democrat Precinct Committee Officer'],
      ['stevens', 'Precinct Committee Officer-Democratic'],
    ] as const) {
      const s = waElectedSource('wa-' + name + '-elected-pcos');
      if (!s) throw Error('missing county');
      const bytes = csv(winner.replace('Precinct Committee Officer - Democratic', title));
      expect(waElectedCsv(s, bytes, day)?.rows).toMatchObject([
        { party: 'democratic', officeTitle: title, quote: expect.stringContaining(title) },
      ]);
      expect(waElectedCsv(county, bytes, day)?.rows).toEqual([]);
      expect(waElectedCsv(s, csv(winner), day)?.rows).toEqual([]);
    }
    // En-dash / em-dash and extra whitespace in race title and precinct label are normalized.
    const yakima = waElectedSource('wa-yakima-elected-pcos');
    const snohomish = waElectedSource('wa-snohomish-elected-pcos');
    const thurston = waElectedSource('wa-thurston-elected-pcos');
    if (!yakima || !snohomish || !thurston) throw Error('missing WA county');
    expect(
      waElectedCsv(
        yakima,
        csv(
          winner
            .replace('02-101', '0102')
            .replace(
              'Precinct Committee Officer - Democratic',
              'Precinct Committee Officer – Democratic',
            ),
        ),
        day,
      )?.rows,
    ).toMatchObject([
      {
        seat: '0102',
        party: 'democratic',
        officeTitle: 'Precinct Committee Officer - Democratic',
      },
    ]);
    expect(
      waElectedCsv(
        snohomish,
        csv(
          winner
            .replace('02-101', 'ARLINGTON  8')
            .replace(
              'Precinct Committee Officer - Democratic',
              'Precinct Committee Officer - Democratic   ',
            ),
        ),
        day,
      )?.rows,
    ).toMatchObject([{ seat: 'ARLINGTON 8', party: 'democratic' }]);
    expect(
      waElectedCsv(
        thurston,
        csv(
          winner
            .replace('02-101', 'NORTH – EAST')
            .replace(
              'Precinct Committee Officer - Democratic',
              'Precinct Committee Officer — Democratic',
            ),
        ),
        day,
      )?.rows,
    ).toMatchObject([{ seat: 'NORTH - EAST', party: 'democratic' }]);
  });
  it('rejects incomplete, ambiguous and non-elected rows, including duplicate normalized names', () => {
    expect(
      read(winner, winner.replace('Avery', 'Morgan').replace('Elected', 'In Primary')),
    ).toHaveLength(1);
    for (const [before, after] of [
      ['PRECINCT', 'COUNTY'],
      ['Committee Officer', 'Committee Member'],
      ['Regular', 'Unexpired'],
      ['Regular,2', 'Regular,4'],
      ['Avery Example', 'Vacant Seat'],
      [',,Active', ',Republican,Active'],
      ['Active', 'Withdrawn'],
      ['Elected', 'Appointed'],
      ['Elected', 'In Primary'],
      ['Elected', ''],
    ] as const)
      expect(read(winner.replace(before, after))).toEqual([]);
    expect(read(winner, winner.replace('Avery', 'Morgan'))).toEqual([]);
    expect(read(winner, winner.replace('02-101', '02-102').replace('Avery', 'Avery J'))).toEqual(
      [],
    );
    expect(
      waElectedCsv(county, Buffer.from(header.replace('Election Status', 'Outcome')), day),
    ).toBeNull();
    expect(waElectedCsv(county, csv(winner), '2027-04-01')?.rows).toHaveLength(1);
    for (const date of ['2026-11-30', '2028-12-01'])
      expect(waElectedCsv(county, csv(winner), date)).toBeNull();
  });

  it('corroborates contested In Primary filers via Scheduled Races using only county filing spelling and holding anomalies', () => {
    const king = waElectedSource('wa-king-elected-pcos');
    if (!king) throw Error('missing king');
    const result = corroborateWaContestedPcos({
      source: king,
      day,
      contestedFilers: [
        // Confirmed winner (state list adds a middle initial; county spelling must win)
        {
          county: 'King',
          party: 'democratic',
          seat: 'RED 48-4007',
          fullName: 'Alex Example',
          votes: 140,
        },
        {
          county: 'King',
          party: 'democratic',
          seat: 'RED 48-4007',
          fullName: 'Morgan Rival',
          votes: 95,
        },
        // Tie broken by state list
        {
          county: 'King',
          party: 'republican',
          seat: 'SEA 43-1234',
          fullName: 'Jordan Tied',
          votes: 50,
        },
        {
          county: 'King',
          party: 'republican',
          seat: 'SEA 43-1234',
          fullName: 'Taylor Other',
          votes: 50,
        },
        // Anomaly: state list names third-place finisher -> must be held
        {
          county: 'King',
          party: 'democratic',
          seat: 'SEA 46-2001',
          fullName: 'Riley Top',
          votes: 200,
        },
        {
          county: 'King',
          party: 'democratic',
          seat: 'SEA 46-2001',
          fullName: 'Casey Third',
          votes: 40,
        },
      ],
      scheduleIncumbents: [
        {
          county: 'King',
          party: 'democratic',
          seat: 'RED 48-4007',
          incumbentName: 'Alex M. Example',
        },
        { county: 'King', party: 'republican', seat: 'SEA 43-1234', incumbentName: 'Jordan Tied' },
        { county: 'King', party: 'democratic', seat: 'SEA 46-2001', incumbentName: 'Casey Third' },
        // Ended-term 2024 incumbent with no 2026 filer -> must NEVER be seated
        {
          county: 'King',
          party: 'democratic',
          seat: 'SEA 36-9999',
          incumbentName: 'Former Holder',
        },
      ],
    });
    expect(result.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['RED 48-4007', 'Alex Example'],
      ['SEA 43-1234', 'Jordan Tied'],
    ]);
    expect(result.held).toEqual(['democratic|SEA 46-2001']);
  });

  it('parses the redacted Yakima County VoteWA CSV fixture with en-dash races and leading-zero precincts while dropping all contact columns', async () => {
    const yakima = waElectedSource('wa-yakima-elected-pcos');
    if (!yakima) throw Error('missing Yakima source');
    const { bytes } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wa-yakima-elected-pcos.csv'),
    );
    const parsed = waElectedCsv(yakima, bytes, day);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows).toHaveLength(18);
    expect(parsed.rows.filter((r) => /^0\d+$/u.test(r.seat ?? ''))).toHaveLength(15);
    expect(parsed.rows.some((r) => r.party === 'democratic')).toBe(true);
    expect(parsed.rows.some((r) => r.party === 'republican')).toBe(true);
    const serialized = JSON.stringify(parsed.rows);
    for (const forbidden of ['Redacted Rd', '98901', 'example.test', '555-01', '05/04/2026']) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('parses the redacted Clallam County VoteWA CSV fixture for Republican PCOs only while dropping Democrats and all contact PII', async () => {
    const clallam = waElectedSource('wa-clallam-elected-pcos');
    if (!clallam) throw Error('missing Clallam source');
    const { bytes } = await readSavedSample(
      join(import.meta.dirname, '__fixtures__', 'wa-clallam-elected-pcos.csv'),
    );
    const parsed = waElectedCsv(clallam, bytes, day);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    expect(parsed.rows.map((r) => [r.seat, r.party, r.holder?.full])).toEqual([
      ['PORT ANGELES 101', 'republican', 'Alex Example'],
      ['BELLEVIEW 205', 'republican', 'Jordan Sample'],
      ['SEQUIM 403', 'republican', 'Taylor Placeholder'],
    ]);
    const serialized = JSON.stringify(parsed.rows);
    for (const forbidden of ['Demexcluded', 'Demprimary', 'Redacted', 'example.test', '360-555']) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
