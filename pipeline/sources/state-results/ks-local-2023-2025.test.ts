import { describe, expect, it } from 'vitest';
import type { BOffice, BResult } from '@citizenrun/shared';
import type { PipelineEnv } from '../../env.ts';
import type { ParseContext } from '../../filings/types.ts';
import type { DataBucket } from '../../lib/bucket.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { NO_FETCHER, createRunContext } from '../../lib/runner.ts';
import type { RunContext } from '../../lib/runner.ts';
import { foldUnitName } from '../../stages/contests/resolve.ts';
import { deriveHolders } from '../../stages/derive/holders.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { captureLogger } from '../../testing/capture-log.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import type { InventoryResolveContext } from './contest.ts';
import { runStateResults } from './index.ts';
import {
  KS_LOCAL_BASE_URL,
  KS_LOCAL_ELECTION_DATES,
  KS_LOCAL_HIDDEN_COUNT_SENTINEL,
  SOURCE,
  SOURCE_IDS,
  evaluateKsLocalTerm,
  isKsLocalTermActive,
  ksLocalExportFilesForDate,
  ksLocalPageKindFromStored,
  ksLocalTermWindow,
  parseKsLocalHtml,
  parseKsLocalHtmlDetailed,
  secondMondayInJanuary,
} from './ks-local-2023-2025.ts';
import { ExportSidecarSchema, exportKey, readDateTallies, statesCertified } from './store.ts';
import { ResultsFormatError } from './types.ts';

const ENV: PipelineEnv = Object.freeze({
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'fixture-run',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
});

function runCtx(
  bucket: DataBucket,
  fetcher: Fetcher = NO_FETCHER,
  now = '2026-12-26T16:00:00.000Z',
): RunContext {
  return createRunContext({
    env: ENV,
    now: new Date(now),
    bucket,
    fetcher,
    log: captureLogger().log,
  });
}

const CITY_COUNCIL_HTML = `<!doctype html>
<html>
<body>
<h1>2025 Kansas City Council Results</h1>
<h4>Goessel - City Council (Marion County):</h4><br>
Elena Navarro: 61*<br>
Pat Mercer (write-in): 12*<br>
Owen Halvorsen: 9<br>
Other (write-in): 2<br>
<h4>Overland Park - City Council - Ward 1 (Johnson County):</h4><br>
Miriam Kovacs: 4,210*<br>
Devon Alvarez: 3,890<br>
Write-In: 14<br>
<h4>Phillipsburg - City Treasurer (Phillips County):</h4><br>
Nadia Al-Mansoor: 420*<br>
Trevor Bakke: 195<br>
<h4>Hidden Count Town - City Council (Marion County):</h4><br>
Visible Winner: 40*<br>
Suppressed Runner: -2<br>
<h4>Hidden WriteIn Town - City Council (Marion County):</h4><br>
Clara Benton: 55*<br>
Other (write-in): -2<br>
<h4>WriteIn Winner Town - City Council (Marion County):</h4><br>
Other (write-in): 28*<br>
Clara Benton: 14<br>
<h4>Tied Cutoff Town - City Council (Marion County):</h4><br>
Samir Patel: 31*<br>
Hannah Brooks: 31<br>
<h4>Low Vote Town - City Council (Marion County):</h4><br>
Tiny Winner (write-in): 2*<br>
Other (write-in): 1<br>
<h4>Unstarred Town - City Council (Marion County):</h4><br>
Jordan Ellis: 88<br>
Taylor Quinn: 42<br>
<h4>Empty Town - City Council (Marion County):</h4><br>
No votes cast<br>
<h4>Goessel - City Council - Unexpired (Marion County):</h4><br>
Morgan Ruiz: 49*<br>
Casey Lindholm: 21<br>
</body>
</html>`;

const MAYOR_HTML = `<!doctype html>
<html>
<body>
<h1>2025 Kansas Mayor Results</h1>
<h4>Park (Gove County):</h4><br>
Avery Coleman: 34*<br>
Blake Foster: 12<br>
<h4>Park City (Sedgwick County):</h4><br>
Dana Morales: 980*<br>
Elliot Vance: 710<br>
Scattered: 5<br>
<h4>Mulvane (Sedgwick and Sumner Counties):</h4><br>
Reese Caldwell: 620*<br>
Drew Harmon: 410<br>
</body>
</html>`;

const USD_HTML = `<!doctype html>
<html>
<body>
<h1>2023 Kansas USD School Board Results</h1>
<h4>USD 411 (Goessel):</h4><br>
Leslie Grant: 245*<br>
Arthur Novak: 210*<br>
Sonia Reyes: 140<br>
Other (write-in): 3<br>
<h4>USD 512 (Shawnee Mission) - Position 2:</h4><br>
Victor Chang: 11,420*<br>
Gwen Holloway: 9,105<br>
</body>
</html>`;

const OTHER_HTML = `<!doctype html>
<html>
<body>
<h1>2025 Kansas Other Local Results</h1>
<h4>Community College - Johnson County Community College - Board of Trustees:</h4><br>
Priya Nair: 18,400*<br>
Caleb Thornton: 15,200*<br>
Lydia Cho: 11,050<br>
<h4>Water District - Water District 1 of Johnson County - Board - Member 3:</h4><br>
Marcus Bell: 14,900*<br>
Tessa Kline: 10,300<br>
<h4>Hospital District - Bucklin Hospital District - Board of Trustees - Ford County:</h4><br>
Nora Whitman: 312*<br>
Keith Okafor: 204<br>
</body>
</html>`;

describe('ks-local-results source metadata and uncertified copy guard', () => {
  it('declares university copy metadata and refuses certification even on official-worded bytes', async () => {
    expect(SOURCE_IDS).toEqual(['ks-local-results']);
    expect(SOURCE).toMatchObject({
      id: 'ks-local-results',
      state: 'KS',
      status: 'export',
      resolver: 'inventory',
      certifiedLabel: null,
      uncertifiedCopy: true,
      severalPerDate: true,
      backfillListedDates: true,
    });

    const stored = {
      date: '2025-11-04',
      objectKey: exportKey(SOURCE, '2025-11-04', '2026-12-26', 'complete_elex_20251104_mayor.html'),
      url: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`,
      sha256: 'a'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T16:00:00.000Z',
    };
    const officialWordedBytes = Buffer.from(
      '<html><h1>Official Certified Results</h1><h4>Goessel (Marion County):</h4><br>A: 10*<br></html>',
      'utf8',
    );
    await expect(SOURCE.certifiedStored?.(stored, officialWordedBytes)).resolves.toBe(false);
    await expect(statesCertified(SOURCE, stored, officialWordedBytes)).resolves.toBe(false);
  });

  it('lists 2023, 2024, and 2025 archive dates and builds expected URLs per date', async () => {
    const ctx = runCtx(createMemoryBucket());
    expect(KS_LOCAL_ELECTION_DATES).toEqual(['2023-11-07', '2024-11-05', '2025-11-04']);
    await expect(SOURCE.listDates(ctx)).resolves.toEqual([
      '2023-11-07',
      '2024-11-05',
      '2025-11-04',
    ]);
    expect(SOURCE.expectedExportUrls?.('2023-11-07')).toEqual([
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_mayor.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_citycouncil.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_usd.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20231107_other.html`,
    ]);
    expect(SOURCE.expectedExportUrls?.('2024-11-05')).toEqual([
      `${KS_LOCAL_BASE_URL}/complete_elex_2024_gen_other.html`,
    ]);
    expect(SOURCE.expectedExportUrls?.('2025-11-04')).toHaveLength(4);
    expect(ksLocalExportFilesForDate('2026-11-03')).toEqual([]);
    expect(
      ksLocalPageKindFromStored({
        objectKey: 'datasets/ks-local-results-20251104/2026-12-26/complete_elex_20251104_usd.html',
        url: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_usd.html`,
      }),
    ).toBe('usd');
  });
});

describe('ks-local-results HTML parsing and quality guards', () => {
  it('enforces -2 hidden-count fail-closed, write-in guards, and winner verification', () => {
    expect(KS_LOCAL_HIDDEN_COUNT_SENTINEL).toBe(-2);
    const parsed = parseKsLocalHtmlDetailed(CITY_COUNCIL_HTML, '2025-11-04', 'citycouncil');
    expect(parsed.certified).toBe(false);
    expect(parsed.sourceKind).toBe('university_copy');

    expect(parsed.tallies.map((t) => [t.contestName, t.districtText, t.magnitude])).toEqual([
      ['Goessel - City Council', null, 2],
      ['Goessel - City Council (Unexpired)', null, 1],
      ['Overland Park - City Council', 'Ward 1', 1],
      ['Phillipsburg - City Treasurer', null, 1],
    ]);

    const goessel = parsed.tallies.find((t) => t.contestName === 'Goessel - City Council');
    expect(goessel).toMatchObject({
      jurisdictionText: 'Marion County',
      districtText: null,
      electionLabel: '2025 Local Election (WSU IKE Lab University Copy)',
      magnitude: 2,
      writeInTotal: 2,
      candidates: [
        { name: 'Elena Navarro', partyText: null, votes: 61, writeIn: false },
        { name: 'Pat Mercer', partyText: null, votes: 12, writeIn: true },
        { name: 'Owen Halvorsen', partyText: null, votes: 9, writeIn: false },
      ],
    });
    // Aggregate write-in lines are NEVER placed in candidates.
    expect(goessel?.candidates.some((c) => /other|write-in|scattered/iu.test(c.name))).toBe(false);

    const overlandPark = parsed.tallies.find(
      (t) => t.contestName === 'Overland Park - City Council',
    );
    expect(overlandPark?.writeInTotal).toBe(14);
    expect(overlandPark?.candidates).toEqual([
      { name: 'Miriam Kovacs', partyText: null, votes: 4210, writeIn: false },
      { name: 'Devon Alvarez', partyText: null, votes: 3890, writeIn: false },
    ]);

    // Every hazardous contest fails closed with its explicit reason.
    expect(parsed.withheld).toEqual([
      { heading: 'Hidden Count Town - City Council (Marion County):', reason: 'hidden_vote_count' },
      {
        heading: 'Hidden WriteIn Town - City Council (Marion County):',
        reason: 'hidden_vote_count',
      },
      {
        heading: 'WriteIn Winner Town - City Council (Marion County):',
        reason: 'write_in_winner_unnamed',
      },
      { heading: 'Tied Cutoff Town - City Council (Marion County):', reason: 'tie_at_cutoff' },
      { heading: 'Low Vote Town - City Council (Marion County):', reason: 'low_vote_winner' },
      { heading: 'Unstarred Town - City Council (Marion County):', reason: 'no_verified_winner' },
      { heading: 'Empty Town - City Council (Marion County):', reason: 'empty_contest' },
    ]);
  });

  it('preserves literal "City" in Kansas city names ("Park" vs "Park City") and keeps multi-county cities unscoped', () => {
    const tallies = parseKsLocalHtml(MAYOR_HTML, '2025-11-04', 'mayor');
    expect(tallies.map((t) => [t.contestName, t.jurisdictionText, t.writeInTotal])).toEqual([
      ['Mulvane - Mayor', null, 0],
      ['Park - Mayor', 'Gove County', 0],
      ['Park City - Mayor', 'Sedgwick County', 5],
    ]);
  });

  it('parses USD school board and other special-district / community-college pages', () => {
    const usdTallies = parseKsLocalHtml(USD_HTML, '2023-11-07', 'usd');
    expect(usdTallies).toMatchObject([
      {
        contestName: 'USD 411 (Goessel) - Board of Education',
        jurisdictionText: null,
        districtText: null,
        electionLabel: '2023 Local Election (WSU IKE Lab University Copy)',
        magnitude: 2,
        writeInTotal: 3,
      },
      {
        contestName: 'USD 512 (Shawnee Mission) - Board of Education',
        jurisdictionText: null,
        districtText: 'Position 2',
        electionLabel: '2023 Local Election (WSU IKE Lab University Copy)',
        magnitude: 1,
        writeInTotal: 0,
      },
    ]);

    const otherTallies = parseKsLocalHtml(OTHER_HTML, '2025-11-04', 'other');
    expect(otherTallies.map((t) => [t.contestName, t.jurisdictionText, t.districtText])).toEqual([
      ['Bucklin Hospital District - Special District Board', 'Ford County', null],
      ['Johnson County Community College - Board of Trustees', null, null],
      ['Water District 1 of Johnson County - Water District Board', null, 'Position 3'],
    ]);
  });

  it('fails closed with ResultsFormatError on placeholder or empty HTML', () => {
    expect(() =>
      parseKsLocalHtml('<html><h1>Coming soon.</h1><p>No data yet.</p></html>', '2025-11-04'),
    ).toThrow(ResultsFormatError);
  });
});

describe('Kansas statutory term-end dates and ended-term guard', () => {
  it('computes exact second Mondays in January for Kansas local handovers', () => {
    expect(secondMondayInJanuary(2024)).toBe('2024-01-08');
    expect(secondMondayInJanuary(2025)).toBe('2025-01-13');
    expect(secondMondayInJanuary(2026)).toBe('2026-01-12');
    expect(secondMondayInJanuary(2027)).toBe('2027-01-11');
    expect(secondMondayInJanuary(2028)).toBe('2028-01-10');
    expect(secondMondayInJanuary(2029)).toBe('2029-01-08');
    expect(secondMondayInJanuary(2030)).toBe('2030-01-14');
  });

  it('enforces that 2-year 2023 terms ended Jan 2026, 4-year 2023 run to Jan 2028, and 2025 take office Jan 2026', () => {
    expect(ksLocalTermWindow('2023-11-07', 2)).toEqual({
      electionDate: '2023-11-07',
      termStart: '2024-01-08',
      termEnd: '2026-01-12',
      termYears: 2,
      unexpired: false,
    });
    expect(ksLocalTermWindow('2023-11-07', 4)).toEqual({
      electionDate: '2023-11-07',
      termStart: '2024-01-08',
      termEnd: '2028-01-10',
      termYears: 4,
      unexpired: false,
    });
    expect(ksLocalTermWindow('2025-11-04', 4)).toEqual({
      electionDate: '2025-11-04',
      termStart: '2026-01-12',
      termEnd: '2030-01-14',
      termYears: 4,
      unexpired: false,
    });
    expect(ksLocalTermWindow('2025-11-04', 4, true)).toEqual({
      electionDate: '2025-11-04',
      termStart: '2026-01-12',
      termEnd: '2028-01-10',
      termYears: 2,
      unexpired: true,
    });

    // On 2026-01-12 (handover day) and 2026-12-26:
    // - 2-year 2023 term has ENDED and must NOT stand as holder.
    expect(
      evaluateKsLocalTerm({ electionDate: '2023-11-07', termYears: 2, today: '2026-01-12' }),
    ).toBe('ended');
    expect(
      isKsLocalTermActive({ electionDate: '2023-11-07', termYears: 2, today: '2026-12-26' }),
    ).toBe(false);
    // - Unexpired 2023 term also ended on 2026-01-12.
    expect(
      isKsLocalTermActive({
        electionDate: '2023-11-07',
        termYears: 4,
        unexpired: true,
        today: '2026-01-12',
      }),
    ).toBe(false);
    // - 4-year 2023 term is active through 2028-01-09 and ends on 2028-01-10.
    expect(
      isKsLocalTermActive({ electionDate: '2023-11-07', termYears: 4, today: '2026-12-26' }),
    ).toBe(true);
    expect(
      evaluateKsLocalTerm({ electionDate: '2023-11-07', termYears: 4, today: '2028-01-10' }),
    ).toBe('ended');
    // - 2025 term is pending before 2026-01-12 and active from 2026-01-12 onward.
    expect(
      evaluateKsLocalTerm({ electionDate: '2025-11-04', termYears: 2, today: '2026-01-11' }),
    ).toBe('pending');
    expect(
      isKsLocalTermActive({ electionDate: '2025-11-04', termYears: 2, today: '2026-01-12' }),
    ).toBe(true);
    // - Unknown term length fails closed.
    expect(
      isKsLocalTermActive({ electionDate: '2023-11-07', termYears: null, today: '2026-12-26' }),
    ).toBe(false);
  });
});

describe('end-to-end runStateResults and deriveHolders guards', () => {
  it('loads 2023 and 2025 university archive results as certified: false and seats zero holders', async () => {
    const bucket = createMemoryBucket();
    const putPage = async (date: string, fileName: string, html: string) => {
      const k = exportKey(SOURCE, date, '2026-12-26', fileName);
      const written = await bucket.putBytes(k, Buffer.from(html, 'utf8'), 'text/html');
      await bucket.putJson(
        `${k}.json`,
        {
          url: `${KS_LOCAL_BASE_URL}/${fileName}`,
          fetched_at: '2026-12-26T12:00:00.000Z',
          sha256: written.sha256,
          etag: null,
          last_modified: null,
          bytes: written.bytes,
        },
        ExportSidecarSchema,
      );
    };

    await putPage('2025-11-04', 'complete_elex_20251104_mayor.html', MAYOR_HTML);
    await putPage('2025-11-04', 'complete_elex_20251104_citycouncil.html', CITY_COUNCIL_HTML);
    await putPage('2023-11-07', 'complete_elex_20231107_usd.html', USD_HTML);

    const ctx = runCtx(bucket, NO_FETCHER, '2026-12-26T16:00:00.000Z');
    const ksParse: ParseContext = {
      state: 'KS',
      today: '2026-12-26',
      checkedAt: '2026-12-26T16:00:00.000Z',
      jurisdictions: [],
      districts: [],
      offices: [
        {
          slug: 'ks-goessel-city-city-council',
          title: 'Goessel city City Council',
          jurisdictionKey: 'census:208118',
          districtKey: 'census:208118',
          officeTypeId: 'city-council',
          seats: 5,
          placeholder: false,
        },
        {
          slug: 'ks-park-city-mayor',
          title: 'Park city Mayor',
          jurisdictionKey: 'census:164740',
          districtKey: 'census:164740',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-park-city-city-mayor',
          title: 'Park City city Mayor',
          jurisdictionKey: 'census:164878',
          districtKey: 'census:164878',
          officeTypeId: 'mayor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'ks-goessel-usd-411-board-of-education',
          title: 'Goessel Unified School District 411 Board of Education',
          jurisdictionKey: 'census:213411',
          districtKey: 'census:213411',
          officeTypeId: 'school-board',
          seats: 7,
          placeholder: false,
        },
      ],
      elections: [
        {
          key: 'ks-goessel-city-city-council|2025-11-04|general|',
          officeSlug: 'ks-goessel-city-city-council',
          date: '2025-11-04',
          kind: 'general',
          party: null,
        },
      ],
      tracks: [],
      officeholders: [],
    };
    const ksInventory: InventoryResolveContext = {
      rules: [
        {
          state: 'KS',
          source: 'ks-local-results',
          office_pattern: '^(?<unit>.+) - Mayor(?: \\(Unexpired\\))?$',
          office_type_id: 'mayor',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'none',
          title: 'Mayor',
        },
        {
          state: 'KS',
          source: 'ks-local-results',
          office_pattern: '^(?<unit>.+) - City Council(?: \\(Unexpired\\))?$',
          office_type_id: 'city-council',
          unit_kind: 'city',
          unit_from: 'unit',
          strip_words: [],
          district_from: 'district',
          title: 'City Council',
        },
        {
          state: 'KS',
          source: 'ks-local-results',
          office_pattern:
            '^USD (?<usd>\\d{3})(?: \\([^)]*\\))? - Board of Education(?: \\(Unexpired\\))?$',
          office_type_id: 'school-board',
          unit_kind: 'school_district',
          unit_from: 'usd',
          strip_words: [],
          district_from: 'district',
          title: 'Board of Education',
        },
      ],
      units: [
        {
          key: 'census:201150',
          kind: 'county',
          name: 'Marion County',
          folded: foldUnitName('Marion County', []),
          countyGeoids: ['20115'],
          active: true,
        },
        {
          key: 'census:200630',
          kind: 'county',
          name: 'Gove County',
          folded: foldUnitName('Gove County', []),
          countyGeoids: ['20063'],
          active: true,
        },
        {
          key: 'census:201730',
          kind: 'county',
          name: 'Sedgwick County',
          folded: foldUnitName('Sedgwick County', []),
          countyGeoids: ['20173'],
          active: true,
        },
        {
          key: 'census:208118',
          kind: 'city',
          name: 'Goessel city',
          folded: foldUnitName('Goessel city', []),
          countyGeoids: ['20115'],
          active: true,
        },
        {
          key: 'census:164740',
          kind: 'city',
          name: 'Park city',
          folded: foldUnitName('Park city', []),
          countyGeoids: ['20063'],
          active: true,
        },
        {
          key: 'census:164878',
          kind: 'city',
          name: 'Park City city',
          folded: foldUnitName('Park City city', []),
          countyGeoids: ['20173'],
          active: true,
        },
        {
          key: 'census:213411',
          kind: 'school_district',
          name: 'Goessel Unified School District 411',
          folded: foldUnitName('Goessel Unified School District 411', []),
          countyGeoids: ['20115'],
          active: true,
        },
      ],
      offices: ksParse.offices.map((o) => ({
        slug: o.slug,
        identity: `${o.jurisdictionKey}|${o.officeTypeId}|${o.districtKey}`,
        jurisdiction_key: o.jurisdictionKey,
        office_type_id: o.officeTypeId,
        district_key: o.districtKey,
        title: o.title,
      })),
    };

    // Even with a past certification date AND archivedCertification returning a past date,
    // every university copy row MUST remain `certified: false`.
    const outcome = await runStateResults(ctx, 'KS', {
      parseContext: ksParse,
      certificationByElectionKey: new Map([
        ['ks-goessel-city-city-council|2025-11-04|general|', '2025-11-18'],
      ]),
      archivedCertification: () => '2023-11-21',
      inventory: ksInventory,
      sources: [
        { ...SOURCE, listDates: () => Promise.resolve([]), fetchDate: () => Promise.resolve(null) },
      ],
    });

    expect(outcome.rows.map((r) => [r.source_key, r.certified, r.winner_votes])).toEqual([
      ['ks-goessel-city-city-council|2025-11-04|general|', false, 12],
      ['ks-goessel-city-city-council|2025-11-04|special|', false, 49],
      ['ks-goessel-usd-411-board-of-education|2023-11-07|general|', false, 210],
      ['ks-park-city-city-mayor|2025-11-04|general|', false, 980],
      ['ks-park-city-mayor|2025-11-04|general|', false, 34],
    ]);

    // Verify cached tallies also recorded `certifiedStated: false`.
    const storedMayor = {
      date: '2025-11-04',
      objectKey: exportKey(SOURCE, '2025-11-04', '2026-12-26', 'complete_elex_20251104_mayor.html'),
      url: `${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`,
      sha256:
        (
          await bucket.getJson(
            `${exportKey(SOURCE, '2025-11-04', '2026-12-26', 'complete_elex_20251104_mayor.html')}.json`,
            ExportSidecarSchema,
          )
        )?.sha256 ?? '',
      etag: null,
      lastModified: null,
      fetchedAt: '2026-12-26T12:00:00.000Z',
    };
    const cached = await readDateTallies(ctx, SOURCE, '2025-11-04', [storedMayor], false);
    expect(cached.read[0]?.certifiedStated).toBe(false);

    // Passing these uncertified university rows to deriveHolders must seat ZERO officeholders.
    const offices: BOffice[] = ksParse.offices.map((o) => ({
      slug: o.slug,
      title: o.title,
      jurisdiction_key: o.jurisdictionKey,
      district_key: o.districtKey,
      office_type_id: o.officeTypeId,
      level: 'local',
      seats: o.seats,
      body_size: o.seats,
      seats_up_next: null,
      term_years: o.officeTypeId === 'mayor' ? 2 : 4,
      term_limit_terms: null,
      partisan: false,
      filing_url: null,
      roster_url: null,
      pay_annual_min: null,
      pay_annual_max: null,
      pay_per_meeting: null,
      pay_local: true,
      benefits: null,
      placeholder: false,
      field_meta: {},
      origin: { datasets: ['census-gus'] },
    }));
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'KS',
      offices,
      results: outcome.rows,
      resultsCheckedAt: '2026-12-26T16:00:00.000Z',
      datasetOf: () => 'ks-local-results',
      holders: [],
      people: new Map(),
    });
    expect(derived.officeholders).toEqual([]);
  });

  it('never seats an ended 2-year 2023 Kansas winner in deriveHolders while keeping active 4-year 2023 and 2025 winners', () => {
    const ksJanRule: TermStartRule = {
      month: 1,
      day: null,
      nth_weekday: { n: 2, weekday: 'mon' },
      year_offset: 1,
    };
    const makeOffice = (slug: string, termYears: number): BOffice => ({
      slug,
      title: slug,
      jurisdiction_key: 'census:208118',
      district_key: 'census:208118',
      office_type_id: 'mayor',
      level: 'local',
      seats: 1,
      body_size: 1,
      seats_up_next: null,
      term_years: termYears,
      term_limit_terms: null,
      partisan: false,
      filing_url: null,
      roster_url: null,
      pay_annual_min: null,
      pay_annual_max: null,
      pay_per_meeting: null,
      pay_local: true,
      benefits: null,
      placeholder: false,
      field_meta: {},
      origin: { datasets: ['census-gus'] },
    });
    const makeResult = (slug: string, date: string, name: string): BResult => ({
      source_key: `${slug}|${date}|general|`,
      office_key: slug,
      election_key: null,
      election_date: date,
      kind: 'general',
      party: null,
      turnout_class: 'odd_year_local',
      total_votes: 100,
      winner_votes: 60,
      margin_votes: 20,
      contested: true,
      yes_votes: null,
      no_votes: null,
      retained: null,
      candidates: [
        { name, party: null, votes: 60, winner: true },
        { name: 'Runner Up', party: null, votes: 40, winner: false },
      ],
      certified: true,
      source_url: 'https://example.test/canvass',
      checked_at: '2026-12-26T16:00:00.000Z',
      takes_office_on: null,
      takes_office_basis: null,
    });

    const offices = [
      makeOffice('ks-two-year-2023-mayor', 2),
      makeOffice('ks-four-year-2023-mayor', 4),
      makeOffice('ks-two-year-2025-mayor', 2),
    ];
    const termStarts = new Map<string, TermStartRule>(offices.map((o) => [o.slug, ksJanRule]));
    const derived = deriveHolders({
      today: '2026-12-26',
      state: 'KS',
      offices,
      termStarts,
      results: [
        makeResult('ks-two-year-2023-mayor', '2023-11-07', 'Expired Winner'),
        makeResult('ks-four-year-2023-mayor', '2023-11-07', 'Active FourYear'),
        makeResult('ks-two-year-2025-mayor', '2025-11-04', 'Active TwoYear'),
      ],
      resultsCheckedAt: '2026-12-26T16:00:00.000Z',
      datasetOf: () => 'ks-county-canvass',
      holders: [],
      people: new Map(),
    });

    expect(derived.officeholders.map((h) => [h.office_key, h.since, h.term_end])).toEqual([
      ['ks-four-year-2023-mayor', '2024-01-08', '2028-01-10'],
      ['ks-two-year-2025-mayor', '2026-01-12', '2028-01-10'],
    ]);
  });

  it('fetches all four category pages for 2025-11-04 via fetchDate', async () => {
    const bucket = createMemoryBucket();
    const requested: string[] = [];
    const pages = new Map<string, string>([
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`, MAYOR_HTML],
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_citycouncil.html`, CITY_COUNCIL_HTML],
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_usd.html`, USD_HTML],
      [`${KS_LOCAL_BASE_URL}/complete_elex_20251104_other.html`, OTHER_HTML],
    ]);
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      async download(req, key) {
        requested.push(req.url);
        const body = pages.get(req.url);
        if (body === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
        const written = await bucket.putBytes(key, Buffer.from(body, 'utf8'), 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey: key,
        };
      },
      stream: () => Promise.reject(new Error('unexpected stream')),
    };

    const ctx = runCtx(bucket, fetcher);
    const first = await SOURCE.fetchDate(ctx, '2025-11-04', null);
    expect(first).not.toBeNull();
    expect(requested).toEqual([
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_mayor.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_citycouncil.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_usd.html`,
      `${KS_LOCAL_BASE_URL}/complete_elex_20251104_other.html`,
    ]);
  });
});
