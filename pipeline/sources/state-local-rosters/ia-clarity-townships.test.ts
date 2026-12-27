import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../../env.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import { loadOwnerSaves } from '../../lib/data-files-owner-saves.ts';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { createRunContext } from '../../lib/runner.ts';
import { buildOwnerSavesIndex, writeOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { matchSave, saveIdOf } from '../../owner-saves/match.ts';
import { foldUnitName, placeGroup } from '../../stages/contests/resolve.ts';
import type { UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  IA_CLARITY_TOWNSHIPS,
  IA_CLARITY_TOWNSHIPS_OWNER_SAVE_ID,
  IA_CLARITY_TOWNSHIP_BASE,
  IA_CLARITY_TOWNSHIP_SITES,
  iaTermStartDate,
  iaVacancyTermEnd,
  parseIaClaritySnapshotBytes,
  parseIaClarityTownshipCycles,
  parseIaTownshipContestTitle,
  readIaClarityTownships,
  resolveIaCounty,
} from './ia-clarity-townships.ts';
import { rowCarriesContact } from './types.ts';

const tempDirs: string[] = [];
afterEach(async () => {
  for (const dir of tempDirs.splice(0)) {
    await rm(dir, { recursive: true, force: true });
  }
});

function mockFetcher(
  bucket: DataBucket,
  responses: ReadonlyMap<
    string,
    {
      readonly kind?: 'ok' | 'refused' | 'http_error';
      readonly status: number;
      readonly body: string;
    }
  >,
): { readonly fetcher: Fetcher; readonly urls: string[] } {
  const urls: string[] = [];
  const fetcher: Fetcher = {
    async fetch(req: FetchRequest) {
      urls.push(req.url);
      const hit = responses.get(req.url);
      if (hit === undefined) {
        return {
          kind: 'error' as const,
          status: 404,
          reason: 'http_status' as const,
        };
      }
      if (hit.kind === 'refused') {
        return {
          kind: 'challenge' as const,
          status: hit.status,
        };
      }
      if (hit.kind === 'http_error' || hit.status >= 400) {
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
      return Promise.resolve({
        kind: 'error' as const,
        status: null,
        reason: 'network' as const,
      });
    },
    stream() {
      return Promise.resolve({
        kind: 'error' as const,
        status: null,
        reason: 'network' as const,
      });
    },
  };
  return { fetcher, urls };
}

function makeCtx(
  bucket: DataBucket,
  fetcher: Fetcher,
  today = '2027-01-03',
): ReturnType<typeof createRunContext> {
  const env = {} as unknown as PipelineEnv;
  return createRunContext({
    env,
    bucket,
    fetcher,
    log: captureLogger().log,
    now: new Date(`${today}T12:00:00Z`),
  });
}

describe('ia-clarity-townships title, county, and term helpers', () => {
  it('resolves all 99 Iowa counties including underscores, percent-encoding, and apostrophes', () => {
    expect(resolveIaCounty('Adair')).toEqual({ fips: '19001', name: 'Adair' });
    expect(resolveIaCounty('Black_Hawk')).toEqual({ fips: '19013', name: 'Black Hawk' });
    expect(resolveIaCounty("O'Brien")).toEqual({ fips: '19141', name: "O'Brien" });
    expect(resolveIaCounty('O%27Brien')).toEqual({ fips: '19141', name: "O'Brien" });
    expect(resolveIaCounty('OBrien County')).toEqual({ fips: '19141', name: "O'Brien" });
    expect(resolveIaCounty('Wright')).toEqual({ fips: '19197', name: 'Wright' });
    expect(resolveIaCounty('Nonexistent')).toBeNull();
  });

  it('parses all verified Iowa Clarity township contest titles including vacancy and unexpired forms', () => {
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
    expect(
      parseIaTownshipContestTitle('Sumner #2 Township Trustee To Fill a Vacancy', '19017'),
    ).toEqual({
      rawTownship: 'Sumner #2',
      townshipName: 'Sumner #2',
      role: 'trustee',
      isVacancy: true,
      termStartYear: null,
    });
    expect(
      parseIaTownshipContestTitle('Fairview Township Trustee - To Fill the Vacancy', '19005'),
    ).toMatchObject({
      townshipName: 'Fairview',
      role: 'trustee',
      isVacancy: true,
    });
    expect(
      parseIaTownshipContestTitle('Post Township Trustee (Unexpired Term)', '19005'),
    ).toMatchObject({
      townshipName: 'Post',
      role: 'trustee',
      isVacancy: true,
    });
    expect(
      parseIaTownshipContestTitle('Grant Township Trustee 2 Year Term', '19045'),
    ).toMatchObject({
      townshipName: 'Grant',
      role: 'trustee',
      isVacancy: true,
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
    expect(parseIaTownshipContestTitle('Oak Dale Township Trustee', '19089')).toMatchObject({
      townshipName: 'Oakdale',
      role: 'trustee',
    });
    expect(parseIaTownshipContestTitle('Amaqua Township - Public Measure AMA', '19015')).toBeNull();
    expect(parseIaTownshipContestTitle('County Board of Supervisors', '19005')).toBeNull();
  });

  it('computes statutory Jan 2 term starts and exact shorter vacancy term end dates', () => {
    expect(iaTermStartDate(2025)).toBe('2025-01-02');
    expect(iaTermStartDate(2027)).toBe('2027-01-02');
    // 2026 vacancy fills remainder of 2024-2028 term -> ends Jan 1, 2029.
    expect(iaVacancyTermEnd(2026, null)).toBe('2029-01-01');
    // 2024 vacancy fills remainder of 2022-2026 term -> ends Jan 1, 2027.
    expect(iaVacancyTermEnd(2024, null)).toBe('2027-01-01');
  });
});

describe('ia-clarity-townships cycle merging, vacancy terms, and appointed exclusions', () => {
  it('merges 2024 and 2026 cycles across both stagger patterns (2+1 and 1+2), computes vacancy end dates, and keeps namesake townships separate', () => {
    const parsed = parseIaClarityTownshipCycles(
      [
        // Allamakee 2024 (2 trustees in 2024 + 1 trustee & 1 clerk in 2026)
        {
          electionDate: '2024-11-05',
          county: 'Allamakee',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Allamakee/122325/354570/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 2,
              CH: ['ALICE MONROE', 'JOHN MCDONALD', 'RUNNER UP', 'Write-in'],
              V: [180, 165, 90, 4],
            },
            // Vacancy clerk in 2024 -> replaced by 2026 regular clerk
            {
              C: 'Center Township Clerk To Fill a Vacancy',
              VF: 1,
              CH: ['EXPIRED VACANCY CLERK', 'Write-in'],
              V: [140, 2],
            },
            // French Creek has a write-in winning in 2026 later
            {
              C: 'French Creek Township Trustee',
              VF: 2,
              CH: ['NORA ALLEN', 'PAUL BAKER'],
              V: [110, 105],
            },
            // Township that passed a 2024 Public Measure switching to appointment and has 0 contests in 2026
            {
              C: 'Hanover Township Trustee',
              VF: 2,
              CH: ['FORMER TRUSTEE ONE', 'FORMER TRUSTEE TWO'],
              V: [88, 76],
            },
            {
              C: 'Hanover Township - Public Measure HAN',
              VF: 1,
              CH: ['Yes', 'No'],
              V: [95, 42],
            },
          ],
        },
        // Allamakee 2026
        {
          electionDate: '2026-11-03',
          county: 'Allamakee',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Allamakee/127080/386385/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 1,
              CH: ['CAROL HENDERSON', 'Write-in'],
              V: [195, 5],
            },
            {
              C: 'Center Township Clerk',
              VF: 1,
              CH: ['DAVID KIM', 'Scattering'],
              V: [210, 3],
            },
            // Write-in wins French Creek 2026 trustee -> never fabricate a person name or promote runner-up
            {
              C: 'French Creek Township Trustee',
              VF: 1,
              CH: ['Write-in', 'LOWEST RUNNER'],
              V: [45, 12],
            },
            {
              C: 'French Creek Township Clerk',
              VF: 1,
              CH: ['SARAH PATEL (Write-In)'],
              V: [38],
            },
          ],
        },
        // Butler 2024 + 2026 (reverse stagger: 1 trustee in 2024, 2 trustees + 1 clerk in 2026,
        // plus a 2026 vacancy trustee that fully replaces the single 2024 trustee with exact 2029-01-01 termEnd)
        {
          electionDate: '2024-11-05',
          county: 'Butler',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Butler/122334/354579/json/en/summary.json',
          payload: [
            {
              C: 'Albion Township Trustee',
              VF: 1,
              CH: ['OLD ALBION TRUSTEE'],
              V: [120],
            },
            {
              C: 'Beaver Township Trustee',
              VF: 1,
              CH: ['BEAVER STAYING TRUSTEE'],
              V: [140],
            },
          ],
        },
        {
          electionDate: '2026-11-03',
          county: 'Butler',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Butler/127089/386394/json/en/summary.json',
          payload: [
            {
              C: 'Albion Township Trustee',
              VF: 2,
              CH: ['ALBION NEW ONE', 'ALBION NEW TWO'],
              V: [160, 150],
            },
            {
              C: 'Albion Township Trustee To Fill a Vacancy',
              VF: 1,
              CH: ['ALBION VACANCY WINNER'],
              V: [155],
            },
            {
              C: 'Albion Township Clerk',
              VF: 1,
              CH: ['ALBION CLERK'],
              V: [170],
            },
            {
              C: 'Beaver Township Trustee',
              VF: 2,
              CH: ['BEAVER NEW ONE', 'BEAVER NEW TWO'],
              V: [150, 145],
            },
            {
              C: 'Beaver Township Clerk',
              VF: 1,
              CH: ['BEAVER CLERK'],
              V: [165],
            },
          ],
        },
        // Decatur Center Township (namesake of Allamakee Center Township -> strictly scoped by county)
        {
          electionDate: '2024-11-05',
          county: 'Decatur',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Decatur/122349/354594/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 2,
              CH: ['DECATUR ONE', 'DECATUR TWO'],
              V: [90, 85],
            },
          ],
        },
        {
          electionDate: '2026-11-03',
          county: 'Decatur',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Decatur/127104/386409/json/en/summary.json',
          payload: [
            {
              C: 'Center Township Trustee',
              VF: 1,
              CH: ['DECATUR THREE'],
              V: [100],
            },
            // Cutoff tie on Decatur Center Clerk -> skipped cleanly
            {
              C: 'Center Township Clerk',
              VF: 1,
              CH: ['TIE ONE', 'TIE TWO'],
              V: [50, 50],
            },
          ],
        },
        // Kossuth (100% appointed county -> 0 contests)
        {
          electionDate: '2026-11-03',
          county: 'Kossuth',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Kossuth/127132/386437/json/en/summary.json',
          payload: [
            {
              C: 'County Board of Supervisors District 1',
              VF: 1,
              CH: ['SOME SUPERVISOR'],
              V: [900],
            },
          ],
        },
        // Adair Eureka Township is in data/ia-appointed-townships.yaml -> MUST emit 0 elected rows
        {
          electionDate: '2026-11-03',
          county: 'Adair',
          sourceUrl: 'https://electionresults.iowa.gov/IA/Adair/127078/386381/json/en/summary.json',
          payload: [
            {
              C: 'Eureka Township Trustee',
              VF: 1,
              CH: ['SHOULD NEVER EMIT'],
              V: [42],
            },
          ],
        },
      ],
      { readOn: '2027-01-03' },
    );

    expect(parsed).not.toBeNull();
    if (parsed === null) return;

    // Appointed counties and appointed townships emit zero elected rows.
    expect(parsed.appointedCounties).toContain('Kossuth');
    expect(parsed.skippedAppointedTownships).toBe(1);
    expect(parsed.switchedToAppointedCount).toBe(1);
    expect(parsed.rows.some((r) => r.unit.county === 'Adair County')).toBe(false);
    expect(parsed.rows.some((r) => r.unit.name === 'Hanover Township')).toBe(false);

    // Allamakee Center Township: 2 trustees (2025-01-02..2029-01-01) + 1 trustee & 1 clerk (2027-01-02..2031-01-01)
    const allamakeeCenter = parsed.rows.filter(
      (r) => r.unit.county === 'Allamakee County' && r.unit.name === 'Center Township',
    );
    expect(allamakeeCenter).toHaveLength(4);
    expect(allamakeeCenter.find((r) => r.holder?.full === 'John McDonald')).toMatchObject({
      officeTitle: 'Township Trustee',
      termStart: '2025-01-02',
      termEnd: '2029-01-01',
      bodySize: 3,
    });
    expect(allamakeeCenter.find((r) => r.holder?.full === 'Carol Henderson')).toMatchObject({
      officeTitle: 'Township Trustee',
      termStart: '2027-01-02',
      termEnd: '2031-01-01',
      bodySize: 3,
    });
    expect(allamakeeCenter.find((r) => r.officeTitle === 'Township Clerk')).toMatchObject({
      holder: { full: 'David Kim' },
      termStart: '2027-01-02',
      termEnd: '2031-01-01',
      bodySize: 1,
    });
    // Expired 2024 vacancy clerk was superseded by 2026 regular clerk.
    expect(allamakeeCenter.some((r) => r.holder?.full === 'Expired Vacancy Clerk')).toBe(false);

    // Butler Albion Township (1+2 stagger + 2026 vacancy replacing single 2024 trustee):
    const butlerAlbion = parsed.rows.filter(
      (r) => r.unit.county === 'Butler County' && r.unit.name === 'Albion Township',
    );
    expect(butlerAlbion.filter((r) => r.officeTitle === 'Township Trustee')).toHaveLength(3);
    expect(butlerAlbion.some((r) => r.holder?.full === 'Old Albion Trustee')).toBe(false);
    expect(butlerAlbion.find((r) => r.holder?.full === 'Albion Vacancy Winner')).toMatchObject({
      termStart: null,
      termEnd: '2029-01-01',
      asOf: '2026-11-03',
    });

    // Butler Beaver Township (1+2 stagger without vacancy -> 3 trustees + 1 clerk)
    const butlerBeaver = parsed.rows.filter(
      (r) => r.unit.county === 'Butler County' && r.unit.name === 'Beaver Township',
    );
    expect(butlerBeaver).toHaveLength(4);
    expect(butlerBeaver.find((r) => r.holder?.full === 'Beaver Staying Trustee')).toMatchObject({
      termStart: '2025-01-02',
      termEnd: '2029-01-01',
      bodySize: 3,
    });

    // French Creek: unnamed write-in skipped without promoting runner-up; named write-in clerk kept.
    const frenchCreek = parsed.rows.filter(
      (r) => r.unit.county === 'Allamakee County' && r.unit.name === 'French Creek Township',
    );
    expect(parsed.skippedWriteInWins).toBe(1);
    expect(frenchCreek.some((r) => r.holder?.full === 'Lowest Runner')).toBe(false);
    expect(frenchCreek.find((r) => r.officeTitle === 'Township Clerk')?.holder?.full).toBe(
      'Sarah Patel',
    );

    // Decatur Center Township kept separate from Allamakee Center; tie skipped.
    expect(parsed.skippedTies).toBe(1);
    const decaturCenter = parsed.rows.filter(
      (r) => r.unit.county === 'Decatur County' && r.unit.name === 'Center Township',
    );
    expect(decaturCenter.map((r) => r.holder?.full)).toEqual([
      'Decatur One',
      'Decatur Three',
      'Decatur Two',
    ]);

    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('assigns exact 2027-01-01 end date to a 2024 vacancy clerk when 2026 is not yet loaded and holds ambiguous 2024 trustees on partial 2026 vacancy', () => {
    const only2024 = parseIaClarityTownshipCycles(
      [
        {
          electionDate: '2024-11-05',
          county: 'Clinton',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Clinton/122345/354590/json/en/summary.json',
          payload: [
            {
              C: 'Grant Township Clerk To Fill a Vacancy',
              VF: 1,
              CH: ['TEMP VACANCY CLERK'],
              V: [95],
            },
          ],
        },
      ],
      { readOn: '2026-12-27' },
    );
    expect(only2024?.rows).toHaveLength(1);
    expect(only2024?.rows[0]).toMatchObject({
      officeTitle: 'Township Clerk',
      termStart: null,
      termEnd: '2027-01-01',
    });

    // Partial 2026 vacancy (1 vacancy against 2 regular 2024 seats): hold ambiguous 2024 trustees,
    // emit 2026 regular (2031-01-01) and 2026 vacancy (2029-01-01).
    const partialVac = parseIaClarityTownshipCycles(
      [
        {
          electionDate: '2024-11-05',
          county: 'Greene',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Greene/122359/354604/json/en/summary.json',
          payload: [
            {
              C: 'Highland Township Trustee',
              VF: 2,
              CH: ['OLD ONE', 'OLD TWO'],
              V: [120, 110],
            },
          ],
        },
        {
          electionDate: '2026-11-03',
          county: 'Greene',
          sourceUrl:
            'https://electionresults.iowa.gov/IA/Greene/127114/386419/json/en/summary.json',
          payload: [
            {
              C: 'Highland Township Trustee',
              VF: 1,
              CH: ['NEW REGULAR'],
              V: [140],
            },
            {
              C: 'Highland Township Trustee To Fill a Vacancy',
              VF: 1,
              CH: ['NEW VACANCY'],
              V: [130],
            },
          ],
        },
      ],
      { readOn: '2027-01-03' },
    );
    expect(partialVac?.heldAmbiguousVacancyTrustees).toBe(2);
    expect(partialVac?.rows.map((r) => [r.holder?.full, r.termStart, r.termEnd])).toEqual([
      ['New Regular', '2027-01-02', '2031-01-01'],
      ['New Vacancy', null, '2029-01-01'],
    ]);
  });
});

describe('ia-clarity-townships acquisition modes (snapshotDir, owner-saves, live Clarity)', () => {
  it('reads combined and per-county snapshots from a local snapshotDir without touching the network', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ia-clarity-snap-'));
    tempDirs.push(dir);
    await writeFile(
      join(dir, 'ia-clarity-122322-Allamakee.json'),
      JSON.stringify([
        {
          C: 'Center Township Trustee',
          VF: 2,
          CH: ['ALICE MONROE', 'BOB HENDERSON'],
          V: [150, 140],
        },
      ]),
      'utf8',
    );
    await writeFile(
      join(dir, 'ia-clarity-127077-Allamakee.json'),
      JSON.stringify({
        Contests: [
          { C: 'Center Township Trustee', VF: 1, CH: ['CAROL FOSTER'], V: [170] },
          { C: 'Center Township Clerk', VF: 1, CH: ['DAVID KIM'], V: [165] },
        ],
      }),
      'utf8',
    );

    const bucket = createMemoryBucket();
    const { fetcher, urls } = mockFetcher(bucket, new Map());
    const ctx = makeCtx(bucket, fetcher, '2027-01-03');

    const read = await readIaClarityTownships(ctx, { snapshotDir: dir });
    expect(urls).toEqual([]);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.rows).toHaveLength(4);
      expect(read.rows.map((r) => r.holder?.full)).toEqual([
        'David Kim',
        'Alice Monroe',
        'Bob Henderson',
        'Carol Foster',
      ]);
    }
  });

  it('reads owner-saved snapshots from the owner-saves bucket and matches data/owner-saves.yaml', async () => {
    const ownerSaves = await loadOwnerSaves();
    const item = ownerSaves.find((e) => e.id === IA_CLARITY_TOWNSHIPS_OWNER_SAVE_ID);
    expect(item).toBeDefined();
    expect(matchSave('ia', 'ia-clarity-townships-snapshot.json', ownerSaves)?.id).toBe(
      IA_CLARITY_TOWNSHIPS_OWNER_SAVE_ID,
    );
    expect(matchSave('ia', "ia-clarity-127077-O'Brien.json", ownerSaves)?.id).toBe(
      IA_CLARITY_TOWNSHIPS_OWNER_SAVE_ID,
    );

    const bucket = createMemoryBucket();
    const bundleBytes = new Uint8Array(
      Buffer.from(
        JSON.stringify({
          version: 1,
          cycles: [
            {
              electionDate: '2024-11-05',
              county: "O'Brien",
              sourceUrl:
                'https://electionresults.iowa.gov/IA/O%27Brien/122393/354638/json/en/summary.json',
              payload: [
                {
                  C: 'Baker Township Trustee',
                  VF: 2,
                  CH: ['ELENA GARCIA', 'FRANK LIN'],
                  V: [120, 115],
                },
              ],
            },
            {
              electionDate: '2026-11-03',
              county: "O'Brien",
              sourceUrl:
                'https://electionresults.iowa.gov/IA/O%27Brien/127148/386554/json/en/summary.json',
              payload: [
                { C: 'Baker Township Trustee', VF: 1, CH: ['GRACE OLSEN'], V: [130] },
                { C: 'Baker Township Clerk', VF: 1, CH: ['HENRY REED'], V: [125] },
              ],
            },
          ],
        }),
        'utf8',
      ),
    );
    expect(
      parseIaClaritySnapshotBytes(bundleBytes, 'ia-clarity-townships-snapshot.json'),
    ).toHaveLength(2);

    const bundleSha = createHash('sha256').update(bundleBytes).digest('hex');
    const saveId = saveIdOf(bundleSha);
    const written = await bucket.putBytes(
      bucketKeys.ownerSave('ia', saveId, 'json'),
      bundleBytes,
      'application/json',
    );
    const index = buildOwnerSavesIndex({
      now: new Date('2027-01-03T10:00:00Z'),
      previous: null,
      saves: [
        {
          version: 1,
          save_id: saveId,
          folder: 'ia',
          name: 'ia-clarity-townships-snapshot.json',
          sha256: written.sha256,
          bytes: written.bytes,
          content_type: 'application/json',
          via: 'folder',
          saved_at: '2027-01-03T10:00:00.000Z',
          item_id: IA_CLARITY_TOWNSHIPS_OWNER_SAVE_ID,
          seeded: null,
          seed_error: null,
        },
      ],
      unmatched: [],
    });
    const { fetcher, urls } = mockFetcher(bucket, new Map());
    const ctx = makeCtx(bucket, fetcher, '2027-01-03');
    await writeOwnerSavesIndex(ctx, index);

    const read = await readIaClarityTownships(ctx);
    expect(urls).toEqual([]);
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(IA_CLARITY_TOWNSHIPS.key);
      expect(read.rows).toHaveLength(4);
      expect(read.rows.every((r) => r.unit.county === "O'Brien County")).toBe(true);
    }
  });

  it('fetches live participatingcounties -> county summary.json and cleanly returns refused when challenged (202/403)', async () => {
    const bucket = createMemoryBucket();
    const responses = new Map<
      string,
      { readonly kind?: 'ok' | 'refused'; readonly status: number; readonly body: string }
    >([
      [
        'https://electionresults.iowa.gov/IA/122322/current_ver.txt',
        { status: 200, body: '356043' },
      ],
      [
        'https://electionresults.iowa.gov/IA/122322/356043/json/en/electionsettings.json',
        {
          status: 200,
          body: JSON.stringify({
            settings: {
              electiondetails: {
                participatingcounties: ['Allamakee|122325|354570|11/12/2024 10:00:00 AM|Final'],
              },
            },
          }),
        },
      ],
      [
        'https://electionresults.iowa.gov/IA/Allamakee/122325/354570/json/en/summary.json',
        {
          status: 200,
          body: JSON.stringify([
            {
              C: 'Center Township Trustee',
              VF: 2,
              CH: ['ALICE MONROE', 'BOB HENDERSON'],
              V: [180, 170],
            },
          ]),
        },
      ],
      [
        'https://electionresults.iowa.gov/IA/127077/current_ver.txt',
        { status: 200, body: '387428' },
      ],
      [
        'https://electionresults.iowa.gov/IA/127077/387428/json/en/electionsettings.json',
        {
          status: 200,
          body: JSON.stringify({
            settings: {
              electiondetails: {
                participatingcounties: ['Allamakee|127080|386385|11/10/2026 10:00:00 AM|Final'],
              },
            },
          }),
        },
      ],
      [
        'https://electionresults.iowa.gov/IA/Allamakee/127080/386385/json/en/summary.json',
        {
          status: 200,
          body: JSON.stringify([
            { C: 'Center Township Trustee', VF: 1, CH: ['CAROL FOSTER'], V: [190] },
            { C: 'Center Township Clerk', VF: 1, CH: ['DAVID KIM'], V: [185] },
          ]),
        },
      ],
    ]);
    const { fetcher } = mockFetcher(bucket, responses);
    const ctx = makeCtx(bucket, fetcher, '2027-01-03');
    const okRead = await readIaClarityTownships(ctx, { sites: IA_CLARITY_TOWNSHIP_SITES });
    expect(okRead.kind).toBe('ok');
    if (okRead.kind === 'ok') {
      expect(okRead.rows).toHaveLength(4);
    }

    // When electionresults.iowa.gov answers cloud runners with 202/challenge -> returns refused cleanly without crashing.
    const refusedBucket = createMemoryBucket();
    const refusedResponses = new Map<
      string,
      { readonly kind?: 'ok' | 'refused'; readonly status: number; readonly body: string }
    >([
      [
        'https://electionresults.iowa.gov/IA/122322/current_ver.txt',
        { kind: 'refused', status: 202, body: '' },
      ],
      [
        'https://electionresults.iowa.gov/IA/127077/current_ver.txt',
        { kind: 'refused', status: 202, body: '' },
      ],
    ]);
    const { fetcher: refusedFetcher } = mockFetcher(refusedBucket, refusedResponses);
    const refusedCtx = makeCtx(refusedBucket, refusedFetcher, '2027-01-03');
    const refusedRead = await readIaClarityTownships(refusedCtx, {
      sites: IA_CLARITY_TOWNSHIP_SITES,
    });
    expect(refusedRead).toEqual({
      kind: 'refused',
      directory: IA_CLARITY_TOWNSHIPS.key,
      url: IA_CLARITY_TOWNSHIP_BASE,
      status: null,
    });
  });

  it('places Iowa township contests in data/local-contests.yaml strictly within the reporting county', async () => {
    const allRules = await loadLocalContestRules();
    const iaClarityRules = allRules.filter(
      (r) => r.state === 'IA' && (r.source === 'ia-clarity-results' || r.source === 'clarity-enr'),
    );
    const units: UnitIndexEntry[] = [
      {
        key: 'tiger:cousub:1900590588',
        kind: 'township',
        name: 'Center township',
        folded: foldUnitName('Center township', ['township']),
        countyGeoids: ['19005'],
        active: true,
      },
      {
        key: 'tiger:cousub:1905390609',
        kind: 'township',
        name: 'Center township',
        folded: foldUnitName('Center township', ['township']),
        countyGeoids: ['19053'],
        active: true,
      },
    ];
    for (const source of ['ia-clarity-results', 'clarity-enr'] as const) {
      const trustee = placeGroup(
        {
          source,
          year: 2026,
          officeText: 'Center Township Trustee To Fill a Vacancy',
          districtText: null,
          jurisdictionText: 'Allamakee',
          countyFips: '19005',
        },
        iaClarityRules,
        units,
        'IA',
      );
      expect('reason' in trustee).toBe(false);
      if (!('reason' in trustee)) {
        expect(trustee.unitKey).toBe('tiger:cousub:1900590588');
        expect(trustee.rule.office_type_id).toBe('township-board');
      }
      const clerk = placeGroup(
        {
          source,
          year: 2026,
          officeText: 'Center Township Clerk',
          districtText: null,
          jurisdictionText: 'Decatur',
          countyFips: '19053',
        },
        iaClarityRules,
        units,
        'IA',
      );
      expect('reason' in clerk).toBe(false);
      if (!('reason' in clerk)) {
        expect(clerk.unitKey).toBe('tiger:cousub:1905390609');
        expect(clerk.rule.office_type_id).toBe('township-officer');
      }
    }
  });
});
