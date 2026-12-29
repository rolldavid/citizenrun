import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  parseCaVoterFeed,
  parseVoterFeedElectionDate,
  readCaVoterFeedDirectory,
  unwrapCaVoterFeedJson,
} from './ca-voter-feed.ts';
import { rowCarriesContact } from './types.ts';

function mockCtx(bodyText: string, url: string, status = 200): RunContext {
  return {
    now: new Date('2026-12-27T12:00:00.000Z'),
    fetcher: {
      stream: async (
        _req: unknown,
        consumer: (body: AsyncIterable<Uint8Array>) => Promise<'done' | 'abort'>,
      ) => {
        if (status !== 200) {
          return { kind: 'http_error', status };
        }
        await consumer(Readable.from([Buffer.from(bodyText, 'utf8')]));
        return { kind: 'streamed', status: 200, finalUrl: url, aborted: false };
      },
    },
  } as unknown as RunContext;
}

describe('ca-voter-feed', () => {
  it('unwraps JSONP callback payloads and parses voter-feed election dates', () => {
    const unwrapped = unwrapCaVoterFeedJson('cb({"districts":[]});');
    expect(unwrapped.districts).toEqual([]);
    expect(parseVoterFeedElectionDate('Nov 7, 2028 12:00:00 AM')).toEqual({
      iso: '2028-11-07',
      year: 2028,
      month: 11,
    });
    expect(parseVoterFeedElectionDate('Mar 7, 2028 12:00:00 AM')).toEqual({
      iso: '2028-03-07',
      year: 2028,
      month: 3,
    });
    expect(parseVoterFeedElectionDate('11/03/2026')).toEqual({
      iso: '2026-11-03',
      year: 2026,
      month: 11,
    });
    expect(parseVoterFeedElectionDate('')).toBeNull();
  });

  it('parses Contra Costa JSONP feed: strips HTML, filters expired/non-local/vacant rows, enforces 0 PII', () => {
    const sample = `cb(${JSON.stringify({
      districts: [
        {
          name: 'United States Senate',
          jurisdictionLevel: 'Federal',
          displayDistrict: true,
          offices: [
            {
              title: 'U.S. Senator',
              officeHolder: { ballotDisplay: 'Alex Padilla' },
              termLength: 6,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
            },
          ],
        },
        {
          name: '<b>Acalanes Union High School District</b>',
          jurisdictionLevel: 'Schools',
          displayDistrict: true,
          offices: [
            {
              title: 'Acalanes Union High School District, Board Member',
              officeHolder: {
                ballotDisplay: 'Stacy Schweppe',
                email: 'private@example.com',
                phone: '925-555-0100',
              },
              termLength: 4,
              nextElectionDate: 'Nov 3, 2026 12:00:00 AM',
              effectiveAtLarge: true,
            },
            {
              title: 'Acalanes Union High School District, Board Member',
              officeHolder: {
                ballotDisplay: 'Wendy Reicher',
                email: 'private2@example.com',
              },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
              website: 'https://www.acalanes.k12.ca.us/',
              effectiveAtLarge: true,
            },
          ],
        },
        {
          name: 'County Superintendent of Schools',
          jurisdictionLevel: 'Schools',
          displayDistrict: true,
          offices: [
            {
              title: 'County Superintendent of Schools',
              officeHolder: { ballotDisplay: 'Lynn Mackey' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
            },
          ],
        },
        {
          name: 'Town of Danville',
          jurisdictionLevel: 'City',
          displayDistrict: true,
          offices: [
            {
              title: 'Town of Danville, Council Member',
              officeHolder: { ballotDisplay: 'Newell Arnerich' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
              effectiveAtLarge: true,
            },
            {
              title: 'Town of Danville, Council Member',
              officeHolder: { ballotDisplay: 'Vacant' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
              postAtVacant: true,
            },
          ],
        },
        {
          name: 'Byron Bethany Irrigation District',
          jurisdictionLevel: 'Special District',
          displayDistrict: true,
          offices: [
            {
              title: 'Byron Bethany Irrigation District Division 2, Director',
              officeHolder: { ballotDisplay: 'Mark Maggiore' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
            },
          ],
        },
        {
          name: 'Alameda County Board of Education',
          jurisdictionLevel: 'Schools',
          displayDistrict: true,
          offices: [
            {
              title: '<b>Alameda County Board of Education, Governing Board Member, Area 7</b>',
              officeHolder: { ballotDisplay: 'Cheryl Cook-Kallio' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
            },
          ],
        },
      ],
    })});`;

    const rows = parseCaVoterFeed(sample, {
      directory: 'ca-contra-costa-local-directory',
      county: 'Contra Costa',
      readOn: '2026-12-27',
      sourceUrl:
        'https://www.contracostavote.gov/ce/mobile/seam/resource/rest/voter/getelectedofficials?lang=en-US&callback=cb',
    });

    expect(rows).toHaveLength(4);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    expect(rows.every((r) => r.termEnd !== null && r.termEnd > '2026-12-27')).toBe(true);

    const acalanes = rows.find((r) => r.unit.name === 'Acalanes Union High School District');
    expect(acalanes?.holder?.full).toBe('Wendy Reicher');
    expect(acalanes?.termEnd).toBe('2028-12-08');
    expect(acalanes?.electedFrom).toBe('At large');
    expect(acalanes?.unitSite).toBe('https://www.acalanes.k12.ca.us/');

    const danville = rows.find((r) => r.unit.name === 'Danville');
    expect(danville?.unit.kind).toBe('town');
    expect(danville?.holder?.full).toBe('Newell Arnerich');

    const byron = rows.find((r) => r.unit.name === 'Byron Bethany Irrigation District');
    expect(byron?.unit.kind).toBe('special_district');
    expect(byron?.seat).toBe('Division 2');
    expect(byron?.termEnd).toBe('2028-12-01');

    const alamedaBoe = rows.find((r) => r.unit.name === 'Alameda County Board of Education');
    expect(alamedaBoe?.unit.county).toBe('Alameda');
    expect(alamedaBoe?.seat).toBe('Area 7');
  });

  it('parses Shasta category-grouped JSON feed, expands ACID, and refuses appointed & 2024/2026 rows', () => {
    const sample = JSON.stringify({
      districts: [
        {
          name: 'City Manager (Appointed)',
          jurisdictionLevel: 'City',
          displayDistrict: true,
          offices: [
            {
              title: 'Redding City Manager (Appointed)',
              officeHolder: { ballotDisplay: 'Barry Tippin' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
            },
          ],
        },
        {
          name: 'Anderson Council Members',
          jurisdictionLevel: 'City',
          displayDistrict: true,
          offices: [
            {
              title: 'Anderson City Council Member',
              officeHolder: { ballotDisplay: 'Bonnie Simmons' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
            },
            {
              title: 'Anderson City Council Member',
              officeHolder: { ballotDisplay: 'Old Member' },
              termLength: 4,
              nextElectionDate: 'Nov 5, 2024 12:00:00 AM',
            },
          ],
        },
        {
          name: 'Redding Elected Department Heads',
          jurisdictionLevel: 'City',
          displayDistrict: true,
          offices: [
            {
              title: 'Redding Treasurer',
              officeHolder: { ballotDisplay: 'Greg Robinett' },
              termLength: 4,
              nextElectionDate: 'Mar 7, 2028 12:00:00 AM',
            },
          ],
        },
        {
          name: 'Unified School Districts',
          jurisdictionLevel: 'School',
          displayDistrict: true,
          offices: [
            {
              title: 'Gateway Unified School District - Trustee 3',
              officeHolder: { ballotDisplay: 'Bobbie Simpson' },
              termLength: 4,
              nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
            },
          ],
        },
        {
          name: 'Irrigation District',
          jurisdictionLevel: 'Special',
          displayDistrict: true,
          offices: [
            {
              title: 'ACID - Director - Division 3',
              officeHolder: { ballotDisplay: 'Garrett Wallis' },
              termLength: 4,
              nextElectionDate: 'Mar 7, 2028 12:00:00 AM',
            },
          ],
        },
      ],
    });

    const rows = parseCaVoterFeed(sample, {
      directory: 'ca-shasta-local-directory',
      county: 'Shasta',
      readOn: '2026-12-27',
      sourceUrl:
        'https://elections.shastacounty.gov/ce/mobile/seam/resource/rest/voter/getelectedofficials?lang=en',
    });

    expect(rows).toHaveLength(4);
    expect(rows.find((r) => r.unit.name === 'Anderson')?.officeTitle).toBe('City Council Member');
    expect(rows.find((r) => r.unit.name === 'Redding')?.officeTitle).toBe('City Treasurer');

    const gateway = rows.find((r) => r.unit.name === 'Gateway Unified School District');
    expect(gateway?.seat).toBe('Trustee Area 3');
    expect(gateway?.holder?.full).toBe('Bobbie Simpson');

    const acid = rows.find((r) => r.unit.name === 'Anderson-Cottonwood Irrigation District');
    expect(acid?.officeTitle).toBe('Director');
    expect(acid?.seat).toBe('Division 3');
    expect(acid?.termEnd).toBe('2028-12-01');
  });

  it('reads via readCaVoterFeedDirectory and surfaces HTTP failures cleanly', async () => {
    const entry = {
      directory: 'ca-shasta-local-directory',
      state: 'CA',
      county: 'Shasta',
      county_geoid: '06089',
      publisher: 'Shasta County Elections',
      landing_url:
        'https://elections.shastacounty.gov/ce/mobile/seam/resource/rest/voter/getelectedofficials?lang=en',
      edition_link: {
        href_pattern: null,
        text_pattern: null,
        direct_url:
          'https://elections.shastacounty.gov/ce/mobile/seam/resource/rest/voter/getelectedofficials?lang=en',
        pick: 'direct',
      },
      format: 'json',
      shape: 'ca_voter_feed',
      voter_report_kind: null,
      term_date_order: 'after_name',
      term_end_day: null,
      skip_words: [],
      expected_refresh_by: '2027-01-31',
      turnover_hold_on: null,
      edition_date: null,
      last_election_date: '2026-11-03',
      effective_from: null,
      expected_kinds: ['city', 'school_district', 'special_district'],
      county_board: null,
      column_split: false,
      title_after_name: false,
      name_order: 'first_last',
      max_bytes: 5_000_000,
      notes: null,
    } as CountyLocalDirectoryEntry;

    const okRes = await readCaVoterFeedDirectory(
      mockCtx(
        JSON.stringify({
          districts: [
            {
              name: 'Fire District',
              jurisdictionLevel: 'Special',
              displayDistrict: true,
              offices: [
                {
                  title: 'Anderson Fire Protection District Director',
                  officeHolder: { ballotDisplay: 'Melissa Ferkey' },
                  termLength: 4,
                  nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
                },
              ],
            },
          ],
        }),
        entry.landing_url,
      ),
      entry,
    );
    expect(okRes.kind).toBe('ok');
    if (okRes.kind === 'ok') {
      expect(okRes.rows).toHaveLength(1);
      expect(okRes.rows[0]?.unit.name).toBe('Anderson Fire Protection District');
    }

    const failRes = await readCaVoterFeedDirectory(mockCtx('', entry.landing_url, 503), entry);
    expect(failRes.kind).not.toBe('ok');
  });
});
