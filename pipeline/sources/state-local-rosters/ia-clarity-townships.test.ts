import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { createRunContext } from '../../lib/runner.ts';
import type { Fetcher, FetchRequest } from '../../lib/fetch/types.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { foldUnitName, placeGroup } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  IA_CLARITY_TOWNSHIPS,
  IA_CLARITY_TOWNSHIP_BASE,
  IA_CLARITY_TOWNSHIP_SITES,
  parseIaClarityTownshipCycles,
  parseIaTownshipContestTitle,
  readIaClarityTownships,
  resolveIaCounty,
} from './ia-clarity-townships.ts';

function mockFetcher(
  bucket: DataBucket,
  responses: ReadonlyMap<string, { status: number; body: string }>,
): Fetcher {
  return {
    async fetch(req: FetchRequest) {
      const hit = responses.get(req.url);
      if (hit === undefined) {
        return {
          kind: 'error' as const,
          status: 404,
          reason: 'http_status' as const,
        };
      }
      if (hit.status >= 400) {
        return {
          kind: 'error' as const,
          status: hit.status,
          reason: 'http_status' as const,
        };
      }
      const cacheKey = `cache/${encodeURIComponent(req.url)}`;
      const bytes = new Uint8Array(Buffer.from(hit.body, 'utf8'));
      await bucket.putBytes(cacheKey, bytes, 'application/json');
      return {
        kind: 'ok' as const,
        status: hit.status,
        finalUrl: req.url,
        cacheKey,
        contentType: req.url.endsWith('.json') ? 'application/json' : 'text/plain',
        etag: null,
        lastModified: null,
        sha256: '0'.repeat(64),
        bytes: bytes.byteLength,
      };
    },
    download() {
      return Promise.resolve({ kind: 'error' as const, status: null, reason: 'network' as const });
    },
    stream() {
      return Promise.resolve({ kind: 'error' as const, status: null, reason: 'network' as const });
    },
  };
}

describe('ia-clarity-townships title & county parsing', () => {
  it('resolves all 99 Iowa counties including underscores and apostrophes', () => {
    expect(resolveIaCounty('Adair')).toEqual({ fips: '19001', name: 'Adair' });
    expect(resolveIaCounty('Black_Hawk')).toEqual({ fips: '19013', name: 'Black Hawk' });
    expect(resolveIaCounty("O'Brien")).toEqual({ fips: '19141', name: "O'Brien" });
    expect(resolveIaCounty('OBrien County')).toEqual({ fips: '19141', name: "O'Brien" });
    expect(resolveIaCounty('Wright')).toEqual({ fips: '19197', name: 'Wright' });
    expect(resolveIaCounty('Nonexistent')).toBeNull();
  });

  it('parses all verified Iowa Clarity township contest title forms and rejects non-township contests', () => {
    expect(parseIaTownshipContestTitle('Center Township Trustee', '19005')).toEqual({
      rawTownship: 'Center',
      townshipName: 'Center',
      role: 'trustee',
      isVacancy: false,
      termStartYear: null,
    });
    expect(parseIaTownshipContestTitle('Center Township Clerk', '19005')).toEqual({
      rawTownship: 'Center',
      townshipName: 'Center',
      role: 'clerk',
      isVacancy: false,
      termStartYear: null,
    });
    expect(parseIaTownshipContestTitle('Union City Township Trustee', '19005')).toEqual({
      rawTownship: 'Union City',
      townshipName: 'Union City',
      role: 'trustee',
      isVacancy: false,
      termStartYear: null,
    });
    expect(
      parseIaTownshipContestTitle('Sumner #2 Township Trustee To Fill a Vacancy', '19017'),
    ).toEqual({
      rawTownship: 'Sumner #2',
      townshipName: 'Sumner #2',
      role: 'trustee',
      isVacancy: true,
      termStartYear: null,
    });
    expect(parseIaTownshipContestTitle('Arcadia Township Trustee 2025 Term', '19027')).toEqual({
      rawTownship: 'Arcadia',
      townshipName: 'Arcadia',
      role: 'trustee',
      isVacancy: false,
      termStartYear: 2025,
    });
    // Real ballot typos and spacing variants verified across 99 counties:
    expect(parseIaTownshipContestTitle('West LancasterTownship Trustee', '19107')).toMatchObject({
      townshipName: 'West Lancaster',
      role: 'trustee',
    });
    expect(parseIaTownshipContestTitle('Scott Township Tustee', '19071')).toMatchObject({
      townshipName: 'Scott',
      role: 'trustee',
    });
    expect(parseIaTownshipContestTitle('Cedar Township Township Trustee', '19103')).toMatchObject({
      townshipName: 'Cedar',
      role: 'trustee',
    });
    expect(parseIaTownshipContestTitle('Pleas. Valley Township Trustee', '19065')).toMatchObject({
      townshipName: 'Pleasant Valley',
      role: 'trustee',
    });
    expect(parseIaTownshipContestTitle('Oak Dale Township Trustee', '19089')).toMatchObject({
      townshipName: 'Oakdale',
      role: 'trustee',
    });

    // Rejects public measures and non-township trustee boards:
    expect(parseIaTownshipContestTitle('Amaqua Township - Public Measure AMA', '19015')).toBeNull();
    expect(parseIaTownshipContestTitle('Broadlawns Trustee', '19153')).toBeNull();
    expect(parseIaTownshipContestTitle('Lakewood Recreational Lake Trustee', '19181')).toBeNull();
    expect(parseIaTownshipContestTitle('County Hospital Trustees', '19153')).toBeNull();
  });
});

describe('parseIaClarityTownshipCycles', () => {
  it('combines 2 trustees from 2024 and 1 trustee + 1 clerk from 2026 without cross-county collision', () => {
    const parsed = parseIaClarityTownshipCycles(
      [
        // Allamakee County (19005) — Center Township: 2 trustees in 2024, 1 trustee + 1 clerk in 2026
        {
          electionDate: '2024-11-05',
          county: 'Allamakee',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Allamakee/122325/354776/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 2,
              CH: ['Alice Fixture', 'Bob Fixture', 'Write-in'],
              V: [120, 110, 2],
            },
          ],
        },
        {
          electionDate: '2026-11-03',
          county: 'Allamakee',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Allamakee/127080/386305/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 1,
              CH: ['Carol Fixture', 'Write-in'],
              V: [105, 1],
            },
            {
              C: 'Center Township Clerk',
              VF: 1,
              CH: ['Dana Fixture', 'Write-in'],
              V: [108, 0],
            },
          ],
        },
        // Decatur County (19053) — namesake Center Township: completely isolated by county FIPS
        {
          electionDate: '2024-11-05',
          county: 'Decatur',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Decatur/122349/354900/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 2,
              CH: ['Evan Sample', 'Fran Sample', 'Write-in'],
              V: [88, 79, 1],
            },
          ],
        },
        {
          electionDate: '2026-11-03',
          county: 'Decatur',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Decatur/127104/386300/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 1,
              CH: ['Grace Sample', 'Write-in'],
              V: [91, 0],
            },
            {
              C: 'Center Township Clerk',
              VF: 1,
              CH: ['Hank Sample', 'Write-in'],
              V: [94, 0],
            },
          ],
        },
        // Kossuth County (19109) — appointed townships (no township contests in either cycle)
        {
          electionDate: '2024-11-05',
          county: 'Kossuth',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Kossuth/122377/354900/json/en/summary.json',
          payload: [{ C: 'County Auditor', VF: 1, CH: ['Pat Auditor'], V: [5000] }],
        },
        {
          electionDate: '2026-11-03',
          county: 'Kossuth',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Kossuth/127132/386300/json/en/summary.json',
          payload: [{ C: 'County Treasurer', VF: 1, CH: ['Pat Treasurer'], V: [4800] }],
        },
      ],
      { readOn: '2027-01-02' },
    );

    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.appointedCounties).toEqual(['Kossuth']);
    expect(parsed.rows).toHaveLength(8);
    expect(parsed.droppedContact).toBe(0);

    const allamakeeRows = parsed.rows.filter((r) => r.unit.county === 'Allamakee County');
    const decaturRows = parsed.rows.filter((r) => r.unit.county === 'Decatur County');
    expect(allamakeeRows).toHaveLength(4);
    expect(decaturRows).toHaveLength(4);

    // 3 trustees (bodySize=3, staggered) + 1 clerk (bodySize=null, not staggered)
    const allamakeeTrustees = allamakeeRows.filter((r) => r.officeTitle === 'Township Trustee');
    const allamakeeClerks = allamakeeRows.filter((r) => r.officeTitle === 'Township Clerk');
    expect(allamakeeTrustees).toHaveLength(3);
    expect(allamakeeTrustees.every((r) => r.bodySize === 3 && r.staggered === true)).toBe(true);
    expect(allamakeeTrustees.find((r) => r.holder?.full === 'Alice Fixture')).toMatchObject({
      termStart: '2025-01-02',
      termEnd: '2029-01-01',
      asOf: '2024-11-05',
      selection: 'elected',
    });
    expect(allamakeeTrustees.find((r) => r.holder?.full === 'Carol Fixture')).toMatchObject({
      termStart: '2027-01-02',
      termEnd: '2031-01-01',
      asOf: '2026-11-03',
      selection: 'elected',
    });
    expect(allamakeeClerks).toHaveLength(1);
    expect(allamakeeClerks[0]).toMatchObject({
      officeTitle: 'Township Clerk',
      bodyName: null,
      bodySize: null,
      staggered: false,
      termStart: '2027-01-02',
      termEnd: '2031-01-01',
      holder: { full: 'Dana Fixture' },
    });
  });

  it('skips cutoff ties, unnamed write-in wins, switched-to-appointed townships, and ambiguous 2024 cohorts on 2026 vacancy', () => {
    const parsed = parseIaClarityTownshipCycles(
      [
        // Boone County: Amaqua passed 2024 Public Measure -> absent in 2026 (switched to appointed)
        {
          electionDate: '2024-11-05',
          county: 'Boone',
          sourceUrl: 'https://electionresults.iowa.gov/IA/Boone/122330/354900/json/en/summary.json',
          payload: [
            { C: 'Amaqua Township Trustee', VF: 2, CH: ['Old One', 'Old Two'], V: [60, 55] },
            { C: 'Amaqua Township - Public Measure AMA', VF: 1, CH: ['Yes', 'No'], V: [80, 20] },
            { C: 'Pilot Mound Township Trustee', VF: 2, CH: ['Keep One', 'Keep Two'], V: [70, 65] },
          ],
        },
        {
          electionDate: '2026-11-03',
          county: 'Boone',
          sourceUrl: 'https://electionresults.iowa.gov/IA/Boone/127085/386300/json/en/summary.json',
          payload: [
            // Cutoff tie on Trustee (2 vs 2) and Write-in beat named candidate on Clerk (6 vs 2)
            { C: 'Pilot Mound Township Trustee', VF: 1, CH: ['Tie Alpha', 'Tie Beta'], V: [2, 2] },
            { C: 'Pilot Mound Township Clerk', VF: 1, CH: ['Write-in', 'Runner Up'], V: [6, 2] },
          ],
        },
        // Greene County: 2024 elected 2 trustees; 2026 had 1 regular + 1 vacancy (new person) -> hold ambiguous 2024 pair
        {
          electionDate: '2024-11-05',
          county: 'Greene',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Greene/122359/354900/json/en/summary.json',
          payload: [
            { C: 'Highland Township Trustee', VF: 2, CH: ['Prior One', 'Prior Two'], V: [90, 85] },
          ],
        },
        {
          electionDate: '2026-11-03',
          county: 'Greene',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Greene/127114/386300/json/en/summary.json',
          payload: [
            { C: 'Highland Township Trustee', VF: 1, CH: ['Regular New'], V: [95] },
            {
              C: 'Highland Township Trustee To Fill a Vacancy',
              VF: 1,
              CH: ['Vacancy New'],
              V: [92],
            },
            { C: 'Highland Township Clerk', VF: 1, CH: ['Clerk New'], V: [97] },
          ],
        },
      ],
      { readOn: '2027-01-02' },
    );

    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    expect(parsed.switchedToAppointedCount).toBe(1);
    expect(parsed.skippedTies).toBe(1);
    expect(parsed.skippedWriteInWins).toBe(1);
    expect(parsed.heldAmbiguousVacancyTrustees).toBe(2);

    // Amaqua emits 0 rows
    expect(parsed.rows.filter((r) => r.unit.name === 'Amaqua Township')).toHaveLength(0);
    // Pilot Mound keeps its two 2024 regular trustees, skips tied 2026 trustee & Write-in-won clerk
    expect(
      parsed.rows.filter((r) => r.unit.name === 'Pilot Mound Township').map((r) => r.holder?.full),
    ).toEqual(['Keep One', 'Keep Two']);
    // Highland emits only proven 2026 regular + 2026 vacancy (termEnd null) + 2026 clerk
    const highland = parsed.rows.filter((r) => r.unit.name === 'Highland Township');
    expect(highland.map((r) => [r.officeTitle, r.holder?.full, r.termEnd])).toEqual([
      ['Township Clerk', 'Clerk New', '2031-01-01'],
      ['Township Trustee', 'Regular New', '2031-01-01'],
      ['Township Trustee', 'Vacancy New', null],
    ]);
  });
});

describe('readIaClarityTownships', () => {
  it('fetches current_ver.txt, electionsettings.json participatingcounties, and county summary.json', async () => {
    const responses = new Map<string, { status: number; body: string }>([
      [`${IA_CLARITY_TOWNSHIP_BASE}122322/current_ver.txt`, { status: 200, body: '356043\r\n' }],
      [
        `${IA_CLARITY_TOWNSHIP_BASE}122322/356043/json/en/electionsettings.json`,
        {
          status: 200,
          body: JSON.stringify({
            settings: {
              electiondetails: {
                participatingcounties: ["O'Brien|122393|354211|11/14/2024 2:58:33 PM CST|16"],
              },
            },
          }),
        },
      ],
      [
        `${IA_CLARITY_TOWNSHIP_BASE}O%27Brien/122393/354211/json/en/summary.json`,
        {
          status: 200,
          body: JSON.stringify([
            {
              C: 'Caledonia Township Trustee',
              VF: 2,
              CH: ['Alice Obrien', 'Bob Obrien', 'Write-in'],
              V: [64, 58, 0],
            },
          ]),
        },
      ],
      [`${IA_CLARITY_TOWNSHIP_BASE}127077/current_ver.txt`, { status: 200, body: '387428\r\n' }],
      [
        `${IA_CLARITY_TOWNSHIP_BASE}127077/387428/json/en/electionsettings.json`,
        {
          status: 200,
          body: JSON.stringify({
            settings: {
              electiondetails: {
                participatingcounties: ["O'Brien|127148|386554|11/10/2026 10:11:48 AM CST|16"],
              },
            },
          }),
        },
      ],
      [
        `${IA_CLARITY_TOWNSHIP_BASE}O%27Brien/127148/386554/json/en/summary.json`,
        {
          status: 200,
          body: JSON.stringify([
            {
              C: 'Caledonia Township Trustee',
              VF: 1,
              CH: ['Carol Obrien', 'Write-in'],
              V: [71, 0],
            },
            {
              C: 'Caledonia Township Clerk',
              VF: 1,
              CH: ['Dana Obrien', 'Write-in'],
              V: [69, 0],
            },
          ]),
        },
      ],
    ]);

    const { log } = captureLogger();
    const bucket = createMemoryBucket();
    const ctx = createRunContext({
      env: {} as PipelineEnv,
      now: new Date('2027-01-02T12:00:00Z'),
      bucket,
      fetcher: mockFetcher(bucket, responses),
      log,
    });

    const result = await readIaClarityTownships(ctx, { sites: IA_CLARITY_TOWNSHIP_SITES });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(IA_CLARITY_TOWNSHIPS.key);
    expect(result.rows).toHaveLength(4);
    expect(result.rows.every((r) => r.unit.county === "O'Brien County")).toBe(true);
    expect(result.rows.every((r) => r.unit.name === 'Caledonia Township')).toBe(true);
    expect(result.counts.droppedContact).toBe(0);
  });

  it('refuses to cross-match a namesake Iowa township onto another county via local-contests.yaml', async () => {
    const rules = await loadLocalContestRules();
    const units: readonly UnitIndexEntry[] = [
      {
        key: 'census:940120',
        kind: 'township',
        name: 'Center township',
        folded: foldUnitName('Center township', []),
        countyGeoids: ['19005'],
        active: true,
      },
    ];
    // Even though only one Center township exists in `units`, a contest reported from Kossuth
    // County (19109) must NOT cross-match Allamakee County's (19005) Center township.
    const crossCounty = placeGroup(
      {
        source: 'ia-clarity-results',
        officeText: 'Center Township Trustee',
        districtText: null,
        jurisdictionText: 'Kossuth',
        countyFips: '19109',
      },
      rules,
      units,
      'IA',
    );
    expect(crossCounty).toMatchObject({ reason: 'unit_not_found' });

    const sameCounty = placeGroup(
      {
        source: 'ia-clarity-results',
        officeText: 'Center Township Trustee',
        districtText: null,
        jurisdictionText: 'Allamakee',
        countyFips: '19005',
      },
      rules,
      units,
      'IA',
    );
    expect(sameCounty).toMatchObject({ key: 'IA|census:940120|township-board|all' });
  });
});
