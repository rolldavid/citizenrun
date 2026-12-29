import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryUnitRef } from '../../stages/local/directory-match.ts';
import { matchDirectoryUnit } from '../../stages/local/directory-match.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  IL_CLERK_FEED_CONFIGS,
  IL_CLERK_FEED_SOURCES,
  IL_MACOUPIN_CLERK_FEED,
  IL_WILL_CLERK_FEED,
  MACOUPIN_CLERK_FEED_URL,
  WILL_CLERK_FEED_URL,
  classifyIlClerkDistrict,
  isNextElectionCurrent,
  parseClerkNextElectionDate,
  parseIlClerkFeed,
  parseIlClerkFeedWithStats,
  readIlClerkFeed,
  stripFeedHtml,
  unwrapJsonp,
} from './il-clerk-feed.ts';
import { rowCarriesContact } from './types.ts';

function mockStreamCtx(body: string, status = 200, finalUrl = WILL_CLERK_FEED_URL): RunContext {
  const bytes = new TextEncoder().encode(body);
  return {
    today: '2026-12-27',
    fetcher: {
      stream: async (
        _req: unknown,
        consumer: (
          body: AsyncIterable<Uint8Array>,
          meta: Record<string, unknown>,
        ) => Promise<'done' | 'abort'>,
      ) => {
        async function* gen(): AsyncGenerator<Uint8Array> {
          await Promise.resolve();
          yield bytes;
        }
        const outcome = await consumer(gen(), {
          url: finalUrl,
          finalUrl,
          status,
          contentType: 'application/javascript',
          contentLength: bytes.byteLength,
          etag: null,
          lastModified: null,
        });
        return {
          kind: 'streamed',
          url: finalUrl,
          finalUrl,
          status,
          contentType: 'application/javascript',
          bytes: bytes.byteLength,
          aborted: outcome === 'abort',
          etag: null,
          lastModified: null,
        };
      },
    },
  } as unknown as RunContext;
}

const SAMPLE_WILL_JSONP = `cb(${JSON.stringify({
  districts: [
    {
      name: 'Will County Board',
      jurisdictionLevel: 'County',
      offices: [
        {
          title: 'County Board Member District 1',
          designationName: '',
          termLength: 4,
          nextElectionDate: 'Nov 7, 2028 12:00:00 AM',
          postAtVacant: false,
          hideOnWebpage: false,
          district: { vrSystemCode: 'CB' },
          officeHolder: {
            ballotDisplay: '<b>Jordan Avery</b>',
            politicalParty: { name: 'Democratic' },
          },
        },
        {
          title: 'County Board Member District 2',
          designationName: '',
          termLength: 4,
          nextElectionDate: 'Nov 5, 2030 12:00:00 AM',
          postAtVacant: true,
          hideOnWebpage: false,
          district: { vrSystemCode: 'CB' },
          officeHolder: { ballotDisplay: '' },
        },
        {
          title: 'County Board Member District 3',
          designationName: '',
          termLength: 4,
          nextElectionDate: 'Nov 5, 2030 12:00:00 AM',
          postAtVacant: false,
          hideOnWebpage: false,
          district: { vrSystemCode: 'CB' },
          officeHolder: { ballotDisplay: '   ' },
        },
        {
          title: 'County Board Member District 4',
          designationName: '',
          termLength: 4,
          nextElectionDate: 'Nov 3, 2026 12:00:00 AM',
          postAtVacant: false,
          hideOnWebpage: false,
          district: { vrSystemCode: 'CB' },
          officeHolder: { ballotDisplay: 'Morgan Past' },
        },
      ],
    },
    {
      name: 'City of Joliet',
      jurisdictionLevel: 'City and Village',
      offices: [
        {
          title: 'Mayor',
          termLength: 4,
          nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
          district: { vrSystemCode: 'CI' },
          officeHolder: { ballotDisplay: 'Terry Municipal' },
        },
        {
          title: 'Treasurer (Appointed)',
          termLength: 4,
          nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
          district: { vrSystemCode: 'CI' },
          officeHolder: { ballotDisplay: 'Casey Appointed' },
        },
      ],
    },
    {
      name: 'Joliet Park District',
      jurisdictionLevel: 'Special District',
      offices: [
        {
          title: 'Commissioner',
          termLength: 4,
          nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
          district: { vrSystemCode: 'PK' },
          officeHolder: { ballotDisplay: 'Robin Parkseat' },
        },
      ],
    },
    {
      name: 'Joliet Public Library District',
      jurisdictionLevel: 'Special District',
      offices: [
        {
          title: 'Trustee',
          termLength: 6,
          nextElectionDate: 'Apr 3, 2029 12:00:00 AM',
          district: { vrSystemCode: 'LI' },
          officeHolder: { ballotDisplay: 'Alex Booktrustee' },
        },
      ],
    },
    {
      name: 'Plainfield Township',
      jurisdictionLevel: 'Township',
      offices: [
        {
          title: 'Road Commissioner',
          termLength: 4,
          nextElectionDate: 'Apr 3, 2029 12:00:00 AM',
          district: { vrSystemCode: 'TW' },
          officeHolder: { ballotDisplay: 'Taylor Bennett' },
        },
      ],
    },
    {
      name: 'Beecher Fire Protection District',
      jurisdictionLevel: 'Special District',
      offices: [
        {
          title: 'Trustee',
          termLength: 6,
          nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
          district: { vrSystemCode: 'FI' },
          officeHolder: { ballotDisplay: 'Jamie Fireboard' },
        },
      ],
    },
    {
      name: 'Joliet Precinct 01',
      jurisdictionLevel: 'Precinct Committeeman',
      offices: [
        {
          title: 'Precinct Committeeperson',
          termLength: 2,
          nextElectionDate: 'Mar 21, 2028 12:00:00 AM',
          officeHolder: { ballotDisplay: 'Skyler Party' },
        },
      ],
    },
  ],
})});`;

const SAMPLE_MACOUPIN_JSONP = `cb(${JSON.stringify({
  districts: [
    {
      name: 'Board Members',
      jurisdictionLevel: 'County',
      offices: [
        {
          title: 'Board Member District 1',
          termLength: 4,
          nextElectionDate: 'Nov 5, 2030 12:00:00 AM',
          postAtVacant: false,
          hideOnWebpage: false,
          officeHolder: { ballotDisplay: 'Sam Carlin' },
        },
      ],
    },
    {
      name: 'Appointed County Officers',
      jurisdictionLevel: 'County',
      offices: [
        {
          title: 'Public Defender',
          termLength: null,
          nextElectionDate: null,
          officeHolder: { ballotDisplay: 'Chris Counsel' },
        },
      ],
    },
    {
      name: 'Carlinville Ward 3',
      jurisdictionLevel: 'City and Village',
      offices: [
        {
          title: 'Alderman Ward 3',
          termLength: 4,
          nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
          postAtVacant: false,
          officeHolder: { ballotDisplay: 'Drew Alderman' },
        },
        {
          title: 'Alderman Ward 3',
          termLength: 4,
          nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
          postAtVacant: true,
          officeHolder: null,
        },
      ],
    },
    {
      name: 'Village of Brighton',
      jurisdictionLevel: 'City and Village',
      offices: [
        {
          title: 'President',
          termLength: 4,
          nextElectionDate: 'Apr 3, 2029 12:00:00 AM',
          officeHolder: { ballotDisplay: 'Dana Villagehead' },
        },
      ],
    },
    {
      name: 'Brighton Memorial Library District',
      jurisdictionLevel: 'Special District',
      offices: [
        {
          title: 'Trustee',
          termLength: 6,
          nextElectionDate: 'Apr 1, 2031 12:00:00 AM',
          officeHolder: { ballotDisplay: 'Pat Libraryseat' },
        },
      ],
    },
    {
      name: 'Waverly CUSD 6',
      jurisdictionLevel: 'School District',
      offices: [
        {
          title: 'Board Member',
          termLength: 4,
          nextElectionDate: 'Apr 7, 2015 12:00:00 AM',
          officeHolder: { ballotDisplay: 'Old Stale' },
        },
      ],
    },
    {
      name: 'Multi-Township Assessment District #3 (South Otter, South Palmyra)',
      jurisdictionLevel: 'Township',
      offices: [
        {
          title: 'Multi-Township Assessor',
          termLength: 4,
          nextElectionDate: 'Apr 3, 2029 12:00:00 AM',
          officeHolder: { ballotDisplay: 'Quinn Shared' },
        },
      ],
    },
  ],
})});`;

describe('Illinois county clerk JSONP feed reader (Will & Macoupin)', () => {
  it('defines both official clerk feed sources cleanly', () => {
    expect(IL_CLERK_FEED_SOURCES).toHaveLength(2);
    expect(IL_WILL_CLERK_FEED.key).toBe('il-will-clerk-feed');
    expect(IL_MACOUPIN_CLERK_FEED.key).toBe('il-macoupin-clerk-feed');
    expect(IL_CLERK_FEED_CONFIGS.map((c) => c.county)).toEqual(['Will', 'Macoupin']);
  });

  it('unwraps JSONP envelopes and rejects HTML or malformed payloads', () => {
    expect(unwrapJsonp('cb({"districts":[]})')).toEqual({ districts: [] });
    expect(unwrapJsonp('null({"districts":[]});')).toEqual({ districts: [] });
    expect(unwrapJsonp('{"districts":[]}')).toEqual({ districts: [] });
    expect(unwrapJsonp('<html><body>Challenge</body></html>')).toBeNull();
    expect(unwrapJsonp('')).toBeNull();
  });

  it('parses clerk nextElectionDate values and enforces 2027+ future cutoff', () => {
    expect(parseClerkNextElectionDate('Apr 6, 2027 12:00:00 AM')).toBe('2027-04-06');
    expect(parseClerkNextElectionDate('Nov 5, 2030 12:00:00 AM')).toBe('2030-11-05');
    expect(parseClerkNextElectionDate('2029-04-03')).toBe('2029-04-03');
    expect(parseClerkNextElectionDate('')).toBeNull();
    expect(parseClerkNextElectionDate(null)).toBeNull();

    expect(isNextElectionCurrent('2027-04-06', '2026-12-27')).toBe(true);
    expect(isNextElectionCurrent('2026-11-03', '2026-12-27')).toBe(false);
    expect(isNextElectionCurrent('2015-04-07', '2026-12-27')).toBe(false);
    expect(isNextElectionCurrent('2027-04-06', '2027-05-01')).toBe(false);
  });

  it('strips HTML tags from feed strings', () => {
    expect(stripFeedHtml('<b>Jordan &amp; Avery</b>')).toBe('Jordan & Avery');
  });

  it('enforces Guard 1 (empty holders) and never assumes vacant or invents a name', () => {
    const parsed = parseIlClerkFeedWithStats(SAMPLE_WILL_JSONP, {
      directory: 'il-will-clerk-feed',
      county: 'Will',
      sourceUrl: WILL_CLERK_FEED_URL,
      readOn: '2026-12-27',
    });

    expect(parsed.ok).toBe(true);
    // Both postAtVacant: true (empty) and postAtVacant: false (blank) were skipped cleanly.
    expect(parsed.stats.skippedEmptyHolder).toBe(2);
    expect(parsed.rows.every((row) => row.holder !== null)).toBe(true);
    expect(parsed.rows.some((row) => /vacant|open|tbd/iu.test(row.holder?.full ?? ''))).toBe(false);
    // Stale 2026 row was dropped.
    expect(parsed.stats.skippedStaleOrUndated).toBe(1);
    // Appointed treasurer and precinct committeeperson were excluded.
    expect(parsed.stats.skippedAppointedOrExcluded).toBe(2);
    // Emitted: County Board Dist 1, Joliet Mayor, Joliet Park, Joliet Library, Plainfield Highway, Beecher Fire
    expect(parsed.rows).toHaveLength(6);
    expect(parsed.rows.every((row) => !rowCarriesContact(row))).toBe(true);
  });

  it('enforces Guard 2 (kind-first matching) so library and park districts never land on cities', () => {
    const units: DirectoryUnitRef[] = [
      {
        source_key: 'census:city-joliet',
        kind: 'city',
        name: 'Joliet city',
        county: 'Will County',
      },
      {
        source_key: 'census:park-joliet',
        kind: 'special_district',
        name: 'Joliet Park District',
        county: 'Will County',
      },
      {
        source_key: 'census:lib-joliet',
        kind: 'special_district',
        name: 'Joliet Public Library District',
        county: 'Will County',
      },
      {
        source_key: 'census:village-brighton',
        kind: 'city',
        name: 'Brighton village',
        county: 'Macoupin County',
      },
      {
        source_key: 'census:lib-brighton',
        kind: 'special_district',
        name: 'Brighton Memorial Library District',
        county: 'Macoupin County',
      },
    ];

    // Even if a feed mislabels jurisdictionLevel as "City and Village", the special-district cue wins.
    const mislabeledPark = classifyIlClerkDistrict(
      'Joliet Park District',
      'City and Village',
      null,
      'Will',
      'Commissioner',
    );
    expect(mislabeledPark?.kind).toBe('special_district');
    expect(mislabeledPark?.name).toBe('Joliet Park District');

    const willParsed = parseIlClerkFeedWithStats(SAMPLE_WILL_JSONP, {
      directory: 'il-will-clerk-feed',
      county: 'Will',
      sourceUrl: WILL_CLERK_FEED_URL,
      readOn: '2026-12-27',
    });

    const mayorRow = willParsed.rows.find((r) => r.officeTitle === 'Mayor');
    const parkRow = willParsed.rows.find((r) => r.officeTitle === 'Park Commissioner');
    const libRow = willParsed.rows.find((r) => r.bodyName === 'Board of Library Trustees');

    expect(mayorRow?.unit.kind).toBe('city');
    expect(parkRow?.unit.kind).toBe('special_district');
    expect(libRow?.unit.kind).toBe('special_district');

    const matchRow = (row: (typeof willParsed.rows)[number] | undefined): string | null => {
      if (row === undefined) throw new Error('expected row to be defined');
      return matchDirectoryUnit(
        {
          unit_name: row.unit.name,
          unit_kind: row.unit.kind,
          unit_county: row.unit.county,
          county: row.unit.county,
          office_title: row.officeTitle,
          body_name: row.bodyName,
        },
        units,
      );
    };

    expect(matchRow(mayorRow)).toBe('census:city-joliet');
    expect(matchRow(parkRow)).toBe('census:park-joliet');
    expect(matchRow(libRow)).toBe('census:lib-joliet');

    // Macoupin: Brighton Village vs Brighton Memorial Library District never collide.
    const macParsed = parseIlClerkFeedWithStats(SAMPLE_MACOUPIN_JSONP, {
      directory: 'il-macoupin-clerk-feed',
      county: 'Macoupin',
      sourceUrl: MACOUPIN_CLERK_FEED_URL,
      readOn: '2026-12-27',
    });
    const brightonPres = macParsed.rows.find((r) => r.officeTitle === 'Village President');
    const brightonLib = macParsed.rows.find((r) => r.bodyName === 'Board of Library Trustees');
    expect(brightonPres?.unit.kind).toBe('village');
    expect(brightonLib?.unit.kind).toBe('special_district');

    expect(matchRow(brightonPres)).toBe('census:village-brighton');
    expect(matchRow(brightonLib)).toBe('census:lib-brighton');
  });

  it('normalizes Road Commissioner to Highway Commissioner and extracts ward seats on Macoupin cities', () => {
    const will = parseIlClerkFeed(SAMPLE_WILL_JSONP, {
      directory: 'il-will-clerk-feed',
      county: 'Will',
      sourceUrl: WILL_CLERK_FEED_URL,
      readOn: '2026-12-27',
    });
    expect(will.kind).toBe('ok');
    if (will.kind !== 'ok') return;
    const hwy = will.rows.find((r) => r.unit.name === 'Plainfield' && r.unit.kind === 'township');
    expect(hwy?.officeTitle).toBe('Highway Commissioner');
    expect(hwy?.electionYears).toEqual([2029]);
    expect(hwy?.electionMonth).toBe(4);

    const mac = parseIlClerkFeed(SAMPLE_MACOUPIN_JSONP, {
      directory: 'il-macoupin-clerk-feed',
      county: 'Macoupin',
      sourceUrl: MACOUPIN_CLERK_FEED_URL,
      readOn: '2026-12-27',
    });
    expect(mac.kind).toBe('ok');
    if (mac.kind !== 'ok') return;
    const alder = mac.rows.find((r) => r.unit.name === 'Carlinville');
    expect(alder?.unit.kind).toBe('city');
    expect(alder?.officeTitle).toBe('Alderperson');
    expect(alder?.seat).toBe('Ward 3');
    // Stale 2015 Waverly school row, appointed Public Defender, and Multi-Township row are excluded.
    expect(mac.rows).toHaveLength(4);
  });

  it('streams cleanly via readIlClerkFeed and returns format on challenge HTML', async () => {
    const willCfg = IL_CLERK_FEED_CONFIGS[0];
    if (willCfg === undefined) throw new Error('missing will config');
    const okRead = await readIlClerkFeed(
      mockStreamCtx(SAMPLE_WILL_JSONP, 200, WILL_CLERK_FEED_URL),
      willCfg,
    );
    expect(okRead.kind).toBe('ok');
    if (okRead.kind === 'ok') {
      expect(okRead.rows).toHaveLength(6);
      expect(okRead.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }

    const challengeRead = await readIlClerkFeed(
      mockStreamCtx('', 202, WILL_CLERK_FEED_URL),
      willCfg,
    );
    expect(challengeRead.kind).toBe('fetch_error');
  });

  it('classifies school board Vice President before President', () => {
    const payload = JSON.stringify({
      districts: [
        {
          name: 'Plainfield Community Consolidated School District 202',
          jurisdictionLevel: 'School District',
          vrSystemCode: 'SC',
          offices: [
            {
              title: 'School Board Vice President',
              nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
              termLength: 4,
              officeHolder: { ballotDisplay: 'Morgan Reid' },
            },
            {
              title: 'School Board President',
              nextElectionDate: 'Apr 6, 2027 12:00:00 AM',
              termLength: 4,
              officeHolder: { ballotDisplay: 'Jordan Alvarez' },
            },
          ],
        },
      ],
    });
    const parsed = parseIlClerkFeedWithStats(`cb(${payload})`, {
      directory: 'il-will-clerk-feed',
      county: 'Will',
      sourceUrl: WILL_CLERK_FEED_URL,
      readOn: '2026-12-27',
    });
    expect(parsed.ok).toBe(true);
    expect(parsed.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Jordan Alvarez', 'President'],
      ['Morgan Reid', 'Vice President'],
    ]);
  });

  it('parses the real Macoupin County Clerk JSONP feed fixture cleanly with zero PII and zero unclassified rows', async () => {
    const sample = await readSavedSample(
      join(
        import.meta.dirname,
        '__fixtures__',
        'il-clerk-feed',
        'macoupin-elected-officials.jsonp',
      ),
    );
    const raw = new TextDecoder('utf-8').decode(sample.bytes);
    const parsed = parseIlClerkFeedWithStats(raw, {
      directory: 'il-macoupin-clerk-feed',
      county: 'Macoupin',
      sourceUrl: sample.meta.url,
      readOn: '2026-12-27',
    });

    expect(parsed.ok).toBe(true);
    expect(parsed.stats.emitted).toBe(548);
    expect(parsed.stats.skippedUnclassified).toBe(0);
    expect(parsed.stats.skippedEmptyHolder).toBe(60);
    expect(parsed.stats.skippedStaleOrUndated).toBe(15);
    expect(parsed.stats.skippedAppointedOrExcluded).toBe(136);
    expect(parsed.rows.every((row) => !rowCarriesContact(row))).toBe(true);

    const countyBoardRows = parsed.rows.filter(
      (r) => r.unit.kind === 'county' && r.officeTitle === 'County Board Member',
    );
    expect(countyBoardRows).toHaveLength(18);
    expect(new Set(countyBoardRows.map((r) => r.seat)).size).toBe(9);

    // Special districts sharing a base name with a village stay special_district (never village/city).
    const brightonVillage = parsed.rows.filter(
      (r) => r.unit.kind === 'village' && r.unit.name === 'Brighton',
    );
    const brightonSpecial = parsed.rows.filter(
      (r) => r.unit.kind === 'special_district' && /Brighton/iu.test(r.unit.name),
    );
    expect(brightonVillage.length).toBeGreaterThan(0);
    expect(brightonSpecial.length).toBeGreaterThan(0);
    expect(
      parsed.rows.some(
        (r) =>
          (r.unit.kind === 'city' || r.unit.kind === 'village') &&
          /\b(?:park|library|fire|water|sanitary|school|college)\b/iu.test(r.unit.name),
      ),
    ).toBe(false);
  });
});
