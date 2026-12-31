import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { NYC_LIBRARY_PAGE } from '../../../sources/states/ny-nyccfb.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  NYC_CFB_CANDIDATE_LIST_URL,
  NYC_CFB_CYCLE_LABELS_URL,
  NYC_CFB_SOURCE_ID,
  createNycCfbCandidates,
  discoverNycCfbCsvUrls,
  extractNycCfbCandidatesFromApi,
  extractNycCfbCandidatesFromCsv,
  parseNycCfbCandidates,
  parseNycCfbCycleLabels,
  resolveNycCfbOffice,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'NY',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:NY', name: 'New York', kind: 'state', parentKey: null },
      { key: 'tiger:place:3651000', name: 'New York city', kind: 'city', parentKey: 'state:NY' },
    ],
    districts: [],
    offices: [
      {
        slug: 'ny-nyc-mayor',
        title: 'New York City Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:3651000',
        districtKey: 'tiger:place:3651000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-nyc-council-district-4',
        title: 'New York City Council District 4',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:3651000',
        districtKey: 'parent_fallback:nyc:4',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-nyc-brooklyn-borough-president',
        title: 'Brooklyn Borough President',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'tiger:county:36047',
        districtKey: 'tiger:county:36047',
        seats: 1,
        placeholder: false,
      },
    ],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

function fakeMapFetcher(pages: Readonly<Record<string, string>>): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    const payload = pages[req.url];
    if (payload === undefined) return { kind: 'error', status: 404, reason: 'http_status' };
    const body = Readable.from([Buffer.from(payload, 'utf8')]);
    const outcome = await consume(body, {
      status: 200,
      contentType: 'text/plain',
      etag: null,
      lastModified: null,
      contentRange: null,
      contentLength: null,
    });
    return {
      kind: 'streamed',
      status: 200,
      finalUrl: req.url,
      bytes: Buffer.byteLength(payload, 'utf8'),
      aborted: outcome === 'abort',
    };
  };
  return { stream } as unknown as Fetcher;
}

describe('nyc-cfb-candidates adapter', () => {
  it('discovers upcoming NYC CFB analysis CSVs, strips contact columns, and emits committee_registered', async () => {
    const csvUrl = 'https://www.nyccfb.info/datalibrary/EC2029_FinancialAnalysis.csv';
    const libraryHtml = `<a href="/datalibrary/EC2025_FinancialAnalysis.csv">2025</a><a href="${csvUrl}">2029</a>`;
    const csv = [
      'el_cycle,office,cand_name,cand_id,boro_dist,STRNO,STRNAME,EMAIL,PHONE',
      '2029,1,"Rivera, Alex (ID:901-P)",901,(),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
      '2029,5,"Chen, Jordan (ID:902-P)",902,(04),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
      '2029,4,"Patel, Morgan (ID:903-P)",903,(K),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
      '2029,6,"Undeclared, Person",904,(),PRIVATE_NO,PRIVATE_ST,fixture@example.test,PRIVATE_PHONE',
    ].join('\n');

    expect(discoverNycCfbCsvUrls(libraryHtml, 2026)).toEqual([csvUrl]);

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeMapFetcher({ [NYC_LIBRARY_PAGE]: libraryHtml, [csvUrl]: csv });
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createNycCfbCandidates({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(NYC_CFB_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_ST');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(3);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Rivera, Alex')?.officeHint).toBe('ny-nyc-mayor');
    expect(byName.get('Chen, Jordan')?.officeHint).toBe('ny-nyc-council-district-4');
    expect(byName.get('Patel, Morgan')?.officeHint).toBe('ny-nyc-brooklyn-borough-president');
  });

  it('rejects HTML in CSV, bad snapshots, and blocked requests', async () => {
    expect(() => extractNycCfbCandidatesFromCsv('<html>oops</html>', 2026)).toThrow(
      FilingFormatError,
    );
    expect(() => parseNycCfbCandidates(Buffer.from('bad'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const blocked = {
      stream: () => Promise.resolve({ kind: 'disallowed' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: blocked, now: new Date(parse.checkedAt) });
    await expect(
      createNycCfbCandidates({ fetcher: blocked }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);

    const empty = parseNycCfbCandidates(
      Buffer.from(JSON.stringify({ version: 1, records: [] }), 'utf8'),
      buildParseContext(),
    );
    expect(empty).toMatchObject({ rows: [], errors: 0, listedEmpty: true });
  });

  it('CR-50: resolves all 59 NYC office probes cleanly, rejects District 1 when only District 11 exists, and maps M/K/S/X/Q to county titles without widening statewide', () => {
    const offices: ParseContext['offices'] = [
      {
        slug: 'ny-new-york-city-mayor',
        title: 'New York city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:194805',
        districtKey: 'tiger:place:3651000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-new-york-city-public-advocate',
        title: 'New York city Public Advocate',
        officeTypeId: 'city-officer',
        jurisdictionKey: 'census:194805',
        districtKey: 'tiger:place:3651000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ny-new-york-city-comptroller',
        title: 'New York city Comptroller',
        officeTypeId: 'city-officer',
        jurisdictionKey: 'census:194805',
        districtKey: 'tiger:place:3651000',
        seats: 1,
        placeholder: false,
      },
      // Five Borough Presidents using official NY county names (New York, Kings, Queens, Bronx, Richmond)
      ...(
        [
          ['new-york', 'New York Borough President', 'tiger:county:36061'],
          ['kings', 'Kings Borough President', 'tiger:county:36047'],
          ['queens', 'Queens Borough President', 'tiger:county:36081'],
          ['bronx', 'Bronx Borough President', 'tiger:county:36005'],
          ['richmond', 'Richmond Borough President', 'tiger:county:36085'],
        ] as const
      ).map(([slugPart, title, jur]) => ({
        slug: `ny-${slugPart}-borough-president`,
        title,
        officeTypeId: 'county-executive',
        jurisdictionKey: jur,
        districtKey: jur,
        seats: 1,
        placeholder: false,
      })),
      // Unrelated upstate NY county executive (must NEVER match NYC borough president)
      {
        slug: 'ny-albany-county-executive',
        title: 'Albany County Executive',
        officeTypeId: 'county-executive',
        jurisdictionKey: 'tiger:county:36001',
        districtKey: 'tiger:county:36001',
        seats: 1,
        placeholder: false,
      },
      // All 51 City Council districts
      ...Array.from({ length: 51 }, (_, idx) => {
        const n = idx + 1;
        return {
          slug: `ny-new-york-city-council-member-district-${String(n)}`,
          title: `New York city Council Member, District ${String(n)}`,
          officeTypeId: 'city-council',
          jurisdictionKey: 'census:194805',
          districtKey: `ward:3651000:district-${String(n)}`,
          seats: 1,
          placeholder: false,
        };
      }),
    ];

    const fullContext: ParseContext = {
      ...buildParseContext(),
      jurisdictions: [
        { key: 'state:NY', name: 'New York', kind: 'state', parentKey: null },
        { key: 'census:194805', name: 'New York city', kind: 'city', parentKey: 'state:NY' },
        { key: 'tiger:county:36001', name: 'Albany County', kind: 'county', parentKey: 'state:NY' },
      ],
      offices,
    };

    // 3 citywide + 5 borough presidents + 51 council districts = 59 positive probes
    expect(
      resolveNycCfbOffice({ officeCode: '1', officeLabel: 'Mayor', district: null }, fullContext),
    ).toBe('ny-new-york-city-mayor');
    expect(
      resolveNycCfbOffice(
        { officeCode: '2', officeLabel: 'Public Advocate', district: null },
        fullContext,
      ),
    ).toBe('ny-new-york-city-public-advocate');
    expect(
      resolveNycCfbOffice(
        { officeCode: '3', officeLabel: 'Comptroller', district: null },
        fullContext,
      ),
    ).toBe('ny-new-york-city-comptroller');

    for (const [code, expectedSlug] of [
      ['M', 'ny-new-york-borough-president'],
      ['K', 'ny-kings-borough-president'],
      ['Q', 'ny-queens-borough-president'],
      ['X', 'ny-bronx-borough-president'],
      ['S', 'ny-richmond-borough-president'],
    ] as const) {
      expect(
        resolveNycCfbOffice(
          { officeCode: '4', officeLabel: 'Borough President', district: code },
          fullContext,
        ),
        code,
      ).toBe(expectedSlug);
    }

    for (let n = 1; n <= 51; n += 1) {
      expect(
        resolveNycCfbOffice(
          { officeCode: '5', officeLabel: 'City Council', district: String(n).padStart(2, '0') },
          fullContext,
        ),
        `district ${String(n)}`,
      ).toBe(`ny-new-york-city-council-member-district-${String(n)}`);
    }

    // Adverse control: when ONLY District 11 is present, requesting District 1 MUST return null.
    const onlyDistrict11: ParseContext = {
      ...fullContext,
      offices: offices.filter((o) => o.slug === 'ny-new-york-city-council-member-district-11'),
    };
    expect(
      resolveNycCfbOffice(
        { officeCode: '5', officeLabel: 'City Council', district: '1' },
        onlyDistrict11,
      ),
    ).toBeNull();
    // Out-of-range district or unknown borough returns null (never widens to upstate county exec).
    expect(
      resolveNycCfbOffice(
        { officeCode: '5', officeLabel: 'City Council', district: '52' },
        fullContext,
      ),
    ).toBeNull();
    expect(
      resolveNycCfbOffice(
        { officeCode: '4', officeLabel: 'Borough President', district: 'Z' },
        fullContext,
      ),
    ).toBeNull();
  });

  it('CR-50: reads literal cycle-labels and candidate-list APIs, excludes 2025T/2026T, preserves terminations, and rejects silent zero discovery', async () => {
    const cyclesJson = JSON.stringify([
      '2025',
      '2025A',
      '2025B',
      '2025T',
      '2026',
      '2026A',
      '2026T',
      '2029',
    ]);
    expect(parseNycCfbCycleLabels(cyclesJson, 2025)).toEqual([
      '2025',
      '2025A',
      '2025B',
      '2026',
      '2026A',
      '2029',
    ]);
    expect(parseNycCfbCycleLabels(cyclesJson, 2026)).toEqual(['2026', '2026A', '2029']);

    // Build 39 synthetic 2029 registrations (including 1 explicitly terminated) + 2026A special.
    const synth2029 = Array.from({ length: 39 }, (_, i) => ({
      candId: String(9000 + i),
      candName: `Candidate${String(i + 1)}, Alex`,
      office: i < 3 ? String(i + 1) : i < 8 ? '4' : '5',
      boroDist:
        i < 3
          ? ''
          : i < 8
            ? (['M', 'K', 'Q', 'X', 'S'][i - 3] ?? 'M')
            : String((i % 20) + 1).padStart(2, '0'),
      status: i === 0 ? 'Terminated' : 'Active',
      terminationDate: i === 0 ? '2026-07-13' : '',
      classification: 'P',
    }));
    const synth2026A = [
      {
        candId: '8801',
        candName: 'Brooks, Taylor',
        office: '5',
        boroDist: '03',
        status: 'Terminated',
        terminationDate: '2026-05-21',
      },
    ];

    const extracted2029 = extractNycCfbCandidatesFromApi(JSON.stringify(synth2029), '2029');
    expect(extracted2029).toHaveLength(39);
    expect(extracted2029.filter((r) => r.terminated === true)).toHaveLength(1);
    expect(extracted2029.filter((r) => r.terminated !== true)).toHaveLength(38);

    const pages: Record<string, string> = {
      [NYC_CFB_CYCLE_LABELS_URL]: JSON.stringify(['2025T', '2026T', '2026A', '2029']),
      [`${NYC_CFB_CANDIDATE_LIST_URL}?cycle=2026A`]: JSON.stringify(synth2026A),
      [`${NYC_CFB_CANDIDATE_LIST_URL}?cycle=2029`]: JSON.stringify(synth2029),
    };
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeMapFetcher(pages);
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createNycCfbCandidates({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected snapshot bytes');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    // 39 upcoming 2029 registrations emitted (including the terminated one); past 2026-04-28 special withheld on 2026-12-30.
    expect(parsed.rows).toHaveLength(39);
    expect(parsed.withheld).toBe(1);
    expectNoPersonalData(parsed.rows);

    // Silent zero discovery (Data Library page with only 2025 CSV on a 2026-12-30 clock) MUST fail rather than write 0 rows.
    const emptyFetcher = fakeMapFetcher({
      [NYC_LIBRARY_PAGE]: `<a href="/datalibrary/EC2025_FinancialAnalysis.csv">2025</a>`,
    });
    const emptyRun = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: emptyFetcher,
      now: new Date('2026-12-30T12:00:00.000Z'),
    });
    await expect(
      createNycCfbCandidates({ fetcher: emptyFetcher }).fetch({
        run: emptyRun,
        parse,
        previous: null,
      }),
    ).rejects.toThrow(FilingFetchError);
  });

  it('parses live object-map cycle-labels and snake_case candidate-list API records', () => {
    const cycleMapJson = JSON.stringify({
      '2025': 'Citywide Elections',
      '2026': 'City Council District 3 Election',
      '2026A': 'City Council District 3 Special Election',
      '2026T': 'City Council District 3 Transition and Inaugural Cycle',
      '2029': 'Citywide Elections',
    });
    expect(parseNycCfbCycleLabels(cycleMapJson, 2026)).toEqual(['2026', '2026A', '2029']);

    const apiJson = JSON.stringify([
      {
        cand_name: 'Alex M. Rivera',
        office_cd: '5     ',
        office_name: 'City Council',
        boro_cd: '      ',
        boro_name: null,
        district_cd: '04    ',
        cand_id: '9101 ',
        termination_date: null,
        candidate_classification_cd: 'UN',
        class_name: 'Undetermined',
        office_sought: 'City Council District 04',
      },
      {
        cand_name: 'Morgan Patel',
        office_cd: '4     ',
        office_name: 'Borough President',
        boro_cd: 'K     ',
        boro_name: 'Brooklyn',
        district_cd: '      ',
        cand_id: '9102 ',
        termination_date: null,
        candidate_classification_cd: 'P',
        class_name: 'Participant',
        office_sought: 'Borough President Brooklyn',
      },
    ]);
    const extracted = extractNycCfbCandidatesFromApi(apiJson, '2029');
    expect(extracted).toHaveLength(2);
    expect(extracted[0]).toMatchObject({
      candId: '9101',
      candidateName: 'Alex M. Rivera',
      officeCode: '5',
      officeLabel: 'City Council',
      district: '4',
      participationClass: 'Undetermined',
    });
    expect(extracted[1]).toMatchObject({
      candId: '9102',
      candidateName: 'Morgan Patel',
      officeCode: '4',
      officeLabel: 'Borough President',
      district: 'K',
    });
  });
});
