import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { MA_OCPF_SOURCE_PAGE } from '../../../sources/ma-ocpf.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  MA_OCPF_ACTIVE_LISTINGS_URL,
  MA_OCPF_CHANGES_OF_PURPOSE_URL,
  MA_OCPF_FINANCE_SOURCE_ID,
  createMaOcpfFinance,
  extractMaOcpfCandidates,
  isSplitBodyMunicipalCouncilHeld,
  maOcpfFilerDetailUrl,
  parseMaOcpfFinance,
  projectMaOcpfFilerDetail,
  resolveMaOcpfCandidateOffice,
  splitMaOfficeAndMunicipality,
} from './adapter.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'MA',
    today: '2026-12-30',
    checkedAt: '2026-12-30T12:00:00.000Z',
    jurisdictions: [
      { key: 'state:MA', name: 'Massachusetts', kind: 'state', parentKey: null },
      { key: 'tiger:place:2507000', name: 'Boston city', kind: 'city', parentKey: 'state:MA' },
      { key: 'tiger:place:2582000', name: 'Worcester city', kind: 'city', parentKey: 'state:MA' },
      { key: 'tiger:place:2511000', name: 'Cambridge city', kind: 'city', parentKey: 'state:MA' },
      { key: 'tiger:place:2562535', name: 'Somerville city', kind: 'city', parentKey: 'state:MA' },
      { key: 'tiger:place:2537000', name: 'Lowell city', kind: 'city', parentKey: 'state:MA' },
      { key: 'tiger:place:2555745', name: 'Quincy city', kind: 'city', parentKey: 'state:MA' },
      { key: 'tiger:place:2523000', name: 'Fall River city', kind: 'city', parentKey: 'state:MA' },
      {
        key: 'tiger:place:2550390',
        name: 'Oak Bluffs town',
        kind: 'township',
        parentKey: 'state:MA',
      },
    ],
    districts: [
      { key: 'boston:district:4', jurisdictionKey: 'tiger:place:2507000', name: 'District 4' },
    ],
    offices: [
      {
        slug: 'ma-governor',
        title: 'Governor of Massachusetts',
        officeTypeId: 'governor',
        jurisdictionKey: 'state:MA',
        districtKey: 'state:MA',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-attorney-general',
        title: 'Attorney General of Massachusetts',
        officeTypeId: 'attorney-general',
        jurisdictionKey: 'state:MA',
        districtKey: 'state:MA',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-massachusetts-governor-s-councillor-district-5',
        title: "Governor's Councillor, District 5",
        officeTypeId: 'statewide-executive-other',
        jurisdictionKey: 'state:MA',
        districtKey: 'state:MA',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-boston-mayor',
        title: 'Mayor of Boston',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:2507000',
        districtKey: 'tiger:place:2507000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-boston-city-council-at-large',
        title: 'Boston City Council At Large',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:2507000',
        districtKey: 'tiger:place:2507000',
        seats: 4,
        placeholder: false,
      },
      {
        slug: 'ma-boston-city-council-district-4',
        title: 'Boston City Council District 4',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:2507000',
        districtKey: 'boston:district:4',
        seats: 1,
        placeholder: false,
      },
      // Single council seat present for Worcester — generic Worcester City Councilor must STILL be held!
      {
        slug: 'ma-worcester-city-council-district-1',
        title: 'Worcester City Council District 1',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:2582000',
        districtKey: 'worcester:district:1',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'ma-worcester-mayor',
        title: 'Mayor of Worcester',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:2582000',
        districtKey: 'tiger:place:2582000',
        seats: 1,
        placeholder: false,
      },
      // Body-wide Cambridge 9-seat council matches cleanly.
      {
        slug: 'ma-cambridge-city-council',
        title: 'Cambridge City Council',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:2511000',
        districtKey: 'tiger:place:2511000',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'ma-quincy-school-committee',
        title: 'Quincy School Committee',
        officeTypeId: 'school-board',
        jurisdictionKey: 'tiger:place:2555745',
        districtKey: 'tiger:place:2555745',
        seats: 6,
        placeholder: false,
      },
      {
        slug: 'ma-fall-river-city-council',
        title: 'Fall River City Council',
        officeTypeId: 'city-council',
        jurisdictionKey: 'tiger:place:2523000',
        districtKey: 'tiger:place:2523000',
        seats: 9,
        placeholder: false,
      },
      {
        slug: 'ma-oak-bluffs-select-board',
        title: 'Oak Bluffs Select Board',
        officeTypeId: 'township-board',
        jurisdictionKey: 'tiger:place:2550390',
        districtKey: 'tiger:place:2550390',
        seats: 5,
        placeholder: false,
      },
    ],
    elections: [
      {
        key: 'ma-boston-council-2027',
        officeSlug: 'ma-boston-city-council-district-4',
        date: '2027-11-02',
        kind: 'general',
        party: null,
      },
    ],
    tracks: [],
    officeholders: [],
  };
}

function fakeUrlFetcher(
  responses: Readonly<Record<string, string>>,
  requestedUrls: string[] = [],
): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    requestedUrls.push(req.url);
    const payload = responses[req.url];
    if (payload === undefined) {
      return { kind: 'error', status: 404, reason: 'http_status' };
    }
    const body = Readable.from([Buffer.from(payload, 'utf8')]);
    const outcome = await consume(body, {
      status: 200,
      contentType: 'application/json',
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

describe('ma-ocpf-finance adapter (CR-92)', () => {
  it('resolves same-day multi-hop purpose chains via linked endpoints + /filer/{cpfId}, reconciles active listings + closures without erasing history, strips PII, and emits actual API source URLs', async () => {
    // Run 1: listings has active committees 18001 (Governor), 18002 (Mayoral Boston), 18003 (Cambridge
    // City Council), 18004 (active now, will close on Run 2), plus 18500 (same-day multi-hop change
    // of purpose in SCRAMBLED array order: Hop 2 listed BEFORE Hop 1!).
    const listingsRun1 = JSON.stringify([
      {
        cpfId: 18001,
        firstName: 'Alex',
        lastName: 'Rivera',
        officeSought: {
          officeDescription: 'Governor',
          districtDescription: '',
          districtCode: '1109',
        },
        partyAffiliation: 'Democratic',
        isActive: true,
        closedDate: null,
        tags: ['2028 Governor Ballot'],
        organizationDate: '2026-12-11T00:00:00',
        streetAddress: 'PRIVATE_STREET_REDACTED',
        email: 'fixture@example.test',
        depositoryBankName: 'PRIVATE_BANK_REDACTED',
      },
      {
        cpfId: 18002,
        firstName: 'Jordan',
        lastName: 'Chen',
        officeSought: {
          officeDescription: 'Mayoral',
          districtDescription: 'Boston',
          districtCode: '5010',
        },
        partyAffiliation: 'Unenrolled',
        isActive: true,
        organizationDate: '2026-12-18T00:00:00',
      },
      {
        cpfId: 18003,
        firstName: 'Morgan',
        lastName: 'Patel',
        officeSought: {
          officeDescription: 'City Councilor',
          districtDescription: 'Cambridge',
          districtCode: '5055',
        },
        isActive: true,
        organizationDate: '2026-12-19T00:00:00',
      },
      {
        cpfId: 18004,
        firstName: 'Taylor',
        lastName: 'Brooks',
        officeSought: {
          officeDescription: 'Attorney General',
          districtDescription: '',
          districtCode: '1112',
        },
        isActive: true,
        tags: ['2028 Attorney General Ballot'],
        organizationDate: '2025-05-01T00:00:00',
      },
      {
        cpfId: 18500,
        firstName: 'Casey',
        lastName: 'Alvarez',
        officeSought: {
          officeDescription: "Governor's Council",
          districtDescription: '5th District',
          districtCode: '1105',
        },
        isActive: true,
        organizationDate: '2020-03-10T00:00:00',
      },
    ]);

    // Same-day multi-hop purpose chain for 18500 in SCRAMBLED array order:
    // Actual chain: House, 8th Suffolk -> Senate, 1st Suffolk -> Governor's Council, 5th District.
    const changesRun1 = JSON.stringify([
      {
        cpfId: 18500,
        changeDate: '2026-12-15T00:00:00',
        previousOffice: 'Senate, 1st Suffolk',
        newOffice: "Governor's Council, 5th District",
        newDistrictCode: '1105',
      },
      {
        cpfId: 18500,
        changeDate: '2026-12-15T00:00:00',
        previousOffice: 'House, 8th Suffolk',
        newOffice: 'Senate, 1st Suffolk',
      },
    ]);

    const detail18500 = JSON.stringify({
      cpfId: 18500,
      firstName: 'Casey',
      lastName: 'Alvarez',
      organizationDate: '2020-03-10T00:00:00',
      isActive: true,
      closedDate: null,
      officeSought: {
        officeDescription: "Governor's Council",
        districtDescription: '5th District',
        districtCode: '1105',
      },
      // Old House ballot tag + stale 2026 tag must NOT transfer; current Governor's Council 2028 tag stays!
      tags: ['2026 State Representative Ballot', '2026 Ballot', "2028 Governor's Council Ballot"],
      streetAddress: 'PRIVATE_DETAIL_STREET',
      phone: '617-555-0199',
      treasurerName: 'PRIVATE_TREASURER',
    });

    const requestedUrls: string[] = [];
    const fetcher1 = fakeUrlFetcher(
      {
        [MA_OCPF_ACTIVE_LISTINGS_URL]: listingsRun1,
        [MA_OCPF_CHANGES_OF_PURPOSE_URL]: changesRun1,
        [maOcpfFilerDetailUrl('18500')]: detail18500,
      },
      requestedUrls,
    );
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: fetcher1, now: new Date(parse.checkedAt) });
    const adapter = createMaOcpfFinance({ fetcher: fetcher1 });

    const snap1 = await adapter.fetch({ run, parse, previous: null });
    expect(snap1).not.toBeNull();
    if (snap1 === null) throw new Error('expected snapshot 1');
    expect(adapter.id).toBe(MA_OCPF_FINANCE_SOURCE_ID);

    const raw1 = await bucket.getBytes(snap1.bodyKey);
    if (raw1 === null) throw new Error('expected snapshot 1 bytes');
    const storedText1 = Buffer.from(raw1).toString('utf8');
    expect(storedText1).not.toContain('PRIVATE_STREET_REDACTED');
    expect(storedText1).not.toContain('PRIVATE_BANK_REDACTED');
    expect(storedText1).not.toContain('PRIVATE_DETAIL_STREET');
    expect(storedText1).not.toContain('PRIVATE_TREASURER');
    expect(storedText1).not.toContain('fixture@example.test');
    expect(storedText1).not.toContain('2026 State Representative Ballot');
    expect(storedText1).not.toContain(MA_OCPF_SOURCE_PAGE);

    // Check snapshot record for 18500: preserves original organizationDate + latest changeDate,
    // no intermediate Senate race created!
    const snapJson1 = JSON.parse(storedText1) as {
      records: {
        cpfId: string;
        office: string;
        registeredOn: string;
        officeChangedOn?: string;
        tags?: string[];
      }[];
    };
    const recs18500 = snapJson1.records.filter((r) => r.cpfId === '18500');
    expect(recs18500).toHaveLength(1);
    expect(recs18500[0]).toMatchObject({
      cpfId: '18500',
      office: "Governor's Council",
      registeredOn: '2020-03-10',
      officeChangedOn: '2026-12-15',
      tags: ["2028 Governor's Council Ballot"],
    });

    const parsed1 = adapter.parse(raw1, parse);
    expect(parsed1.errors).toBe(0);
    expect(parsed1.rows).toHaveLength(5);
    expectNoPersonalData(parsed1.rows);

    const byName1 = new Map(parsed1.rows.map((r) => [r.row.name, r]));
    expect(byName1.get('Alex Rivera')?.officeHint).toBe('ma-governor');
    expect(byName1.get('Alex Rivera')?.row.source_url).toBe(MA_OCPF_ACTIVE_LISTINGS_URL);
    expect(byName1.get('Jordan Chen')?.officeHint).toBe('ma-boston-mayor');
    expect(byName1.get('Jordan Chen')?.row.election_date).toBe('2027-11-02');
    expect(byName1.get('Morgan Patel')?.officeHint).toBe('ma-cambridge-city-council');
    expect(byName1.get('Morgan Patel')?.row.election_date).toBe('2027-11-02');
    expect(byName1.get('Taylor Brooks')?.officeHint).toBe('ma-attorney-general');
    // Purpose-changed committee 18500 routes to Governor's Councillor District 5 with change date
    // (not backdated to 2020) and detail source_url!
    expect(byName1.get('Casey Alvarez')?.officeHint).toBe(
      'ma-massachusetts-governor-s-councillor-district-5',
    );
    expect(byName1.get('Casey Alvarez')?.row.filed_on).toBe('2026-12-15');
    expect(byName1.get('Casey Alvarez')?.row.source_url).toBe(maOcpfFilerDetailUrl('18500'));

    // Run 2: Committee 18004 disappears from active listings -> triggers `/filer/18004` detail
    // check, recording `closedDate` / `isActive: false` without erasing history!
    const listingsRun2 = JSON.stringify(
      (JSON.parse(listingsRun1) as { cpfId: number }[]).filter((r) => r.cpfId !== 18004),
    );
    const detail18004Closed = JSON.stringify({
      cpfId: 18004,
      firstName: 'Taylor',
      lastName: 'Brooks',
      organizationDate: '2025-05-01T00:00:00',
      isActive: false,
      closedDate: '2026-12-28T00:00:00',
      officeSought: {
        officeDescription: 'Attorney General',
        districtDescription: '',
        districtCode: '1112',
      },
    });
    const urlsRun2: string[] = [];
    const fetcher2 = fakeUrlFetcher(
      {
        [MA_OCPF_ACTIVE_LISTINGS_URL]: listingsRun2,
        [MA_OCPF_CHANGES_OF_PURPOSE_URL]: changesRun1,
        [maOcpfFilerDetailUrl('18500')]: detail18500,
        [maOcpfFilerDetailUrl('18004')]: detail18004Closed,
      },
      urlsRun2,
    );
    const adapter2 = createMaOcpfFinance({ fetcher: fetcher2 });
    const run2 = fixtureContext({
      bucket,
      fetcher: fetcher2,
      now: new Date('2026-12-31T12:00:00.000Z'),
    });
    const snap2 = await adapter2.fetch({
      run: run2,
      parse,
      previous: {
        url: snap1.url,
        rawKey: snap1.bodyKey,
        sha256: snap1.sha256,
        etag: null,
        lastModified: null,
        fetchedAt: snap1.fetchedAt,
      },
    });
    expect(snap2).not.toBeNull();
    expect(urlsRun2).toContain(maOcpfFilerDetailUrl('18004'));

    const raw2 = await bucket.getBytes(snap2?.bodyKey ?? '');
    if (raw2 === null) throw new Error('expected snapshot 2 bytes');
    const snapJson2 = JSON.parse(Buffer.from(raw2).toString('utf8')) as {
      records: {
        cpfId: string;
        isActive?: boolean;
        closedDate?: string | null;
        registeredOn: string | null;
      }[];
    };
    // History of 18004 is preserved with isActive: false and closedDate!
    const rec18004 = snapJson2.records.find((r) => r.cpfId === '18004');
    expect(rec18004).toMatchObject({
      cpfId: '18004',
      isActive: false,
      closedDate: '2026-12-28',
      registeredOn: '2025-05-01',
    });
    // Closed 18004 is withheld from active candidacy rows on parse.
    const parsed2 = adapter2.parse(raw2, parse);
    expect(parsed2.rows.some((r) => r.row.name === 'Taylor Brooks')).toBe(false);
    expect(parsed2.withheld).toBe(1);
  });

  it('fixes splitMaOfficeAndMunicipality for multi-comma districts, nested officeSought, Mayoral spelling, and statewide profiles without Statewide prefix', () => {
    // Multi-comma legislative districts split on ONLY the first comma.
    expect(
      splitMaOfficeAndMunicipality('Senate, Norfolk, Worcester and Middlesex', null, null),
    ).toEqual({
      office: 'Senate',
      district: 'Norfolk, Worcester and Middlesex',
      districtCode: null,
      municipality: null,
    });
    expect(
      splitMaOfficeAndMunicipality('House, Barnstable, Dukes & Nantucket', null, null),
    ).toEqual({
      office: 'House',
      district: 'Barnstable, Dukes & Nantucket',
      districtCode: null,
      municipality: null,
    });
    // Statewide profile without "Statewide," prefix.
    expect(splitMaOfficeAndMunicipality('Attorney General', null, null)).toEqual({
      office: 'Statewide',
      district: 'Attorney General',
      districtCode: null,
      municipality: null,
    });
    // Prefer nested officeSought.* fields.
    expect(
      splitMaOfficeAndMunicipality('Fallback String', null, null, {
        officeDescription: "Governor's Council",
        districtDescription: '5th District',
        districtCode: '1105',
      }),
    ).toEqual({
      office: "Governor's Council",
      district: '5th District',
      districtCode: '1105',
      municipality: null,
    });
    // Mayoral spelling supported alongside Mayor.
    expect(splitMaOfficeAndMunicipality('Mayoral, Worcester', null, null)).toEqual({
      office: 'Mayoral',
      district: null,
      districtCode: null,
      municipality: 'Worcester',
    });
    expect(
      resolveMaOcpfCandidateOffice(
        { office: 'Mayoral', district: null, municipality: 'Worcester' },
        buildParseContext(),
      ),
    ).toBe('ma-worcester-mayor');
  });

  it('retains closed committees and keeps untagged state rows without fabricating 2028 dates', () => {
    const payload = JSON.stringify([
      {
        cpfId: 19101,
        firstName: 'Avery',
        lastName: 'Santos',
        officeSoughtDescription: 'Mayor, Boston',
        organizationDate: '2026-12-10T00:00:00',
        isActive: true,
      },
      {
        // Untagged state committee — must NOT get a fabricated 2028 election date!
        cpfId: 19103,
        firstName: 'Casey',
        lastName: 'Brooks',
        officeSoughtDescription: 'Senate, Norfolk, Worcester and Middlesex',
        organizationDate: '2026-12-21T00:00:00',
        isActive: true,
      },
      {
        // Closed committee — must NOT be dropped during extraction!
        cpfId: 19104,
        firstName: 'Devon',
        lastName: 'Keller',
        officeSoughtDescription: 'Governor',
        organizationDate: '2022-01-10T00:00:00',
        isActive: false,
        closedDate: '2024-12-01T00:00:00',
      },
      {
        // Unknown-calendar town without context election — no fabricated November fallback.
        cpfId: 19105,
        firstName: 'Quinn',
        lastName: 'Murphy',
        officeSoughtDescription: 'Select Board, Oak Bluffs',
        organizationDate: '2026-12-19T00:00:00',
        isActive: true,
      },
    ]);

    const records = extractMaOcpfCandidates(payload, 2026);
    const byId = new Map(records.map((r) => [r.cpfId, r]));
    expect(byId.get('19101')?.electionYear).toBe(2027);
    expect(byId.get('19103')).toMatchObject({
      office: 'Senate',
      district: 'Norfolk, Worcester and Middlesex',
      electionYear: null,
      isActive: true,
    });
    expect(byId.get('19104')).toMatchObject({
      office: 'Statewide',
      district: 'Governor',
      isActive: false,
      closedDate: '2024-12-01',
    });
    expect(byId.get('19105')?.electionYear).toBeNull();

    const parsed = parseMaOcpfFinance(
      Buffer.from(JSON.stringify({ version: 1, records }), 'utf8'),
      buildParseContext(),
    );
    expect(parsed.errors).toBe(0);
    // Only Boston Mayor (verified odd-year city calendar -> 2027-11-02) emits an active dated row;
    // untagged state row, closed committee, and unknown-calendar town are withheld without fabrication.
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.name).toBe('Avery Santos');
    expect(parsed.rows[0]?.row.election_date).toBe('2027-11-02');
    expect(parsed.withheld).toBe(3);
  });

  it('holds split-body municipal council codes (Boston, Worcester, Somerville, Lowell) while matching body-wide Cambridge cleanly', () => {
    const parse = buildParseContext();

    for (const city of ['Boston', 'Worcester', 'Somerville', 'Lowell']) {
      expect(
        isSplitBodyMunicipalCouncilHeld({
          office: 'City Councilor',
          district: null,
          municipality: city,
        }),
      ).toBe(true);
      expect(
        resolveMaOcpfCandidateOffice(
          { office: 'City Councilor', district: null, municipality: city },
          parse,
        ),
      ).toBeNull();
    }

    // Explicit district seat in Boston still resolves cleanly.
    expect(
      resolveMaOcpfCandidateOffice(
        { office: 'City Councilor', district: 'District 4', municipality: 'Boston' },
        parse,
      ),
    ).toBe('ma-boston-city-council-district-4');

    // Body-wide Cambridge 9-seat council matches cleanly.
    expect(
      isSplitBodyMunicipalCouncilHeld({
        office: 'City Councilor',
        district: null,
        municipality: 'Cambridge',
      }),
    ).toBe(false);
    expect(
      resolveMaOcpfCandidateOffice(
        { office: 'City Councilor', district: null, municipality: 'Cambridge' },
        parse,
      ),
    ).toBe('ma-cambridge-city-council');
  });

  it('projects only public fields in /filer/{cpfId} detail and rejects HTML, invalid snapshots, and fetch challenges', async () => {
    const detail = projectMaOcpfFilerDetail({
      cpfId: 19901,
      firstName: 'Sam',
      lastName: 'Diaz',
      organizationDate: '2026-10-01T00:00:00',
      isActive: true,
      closedDate: null,
      officeSought: {
        officeDescription: "Governor's Council",
        districtDescription: '5th District',
        districtCode: '1105',
      },
      tags: ["2028 Governor's Council Ballot", '2026 Mayor Ballot'],
      streetAddress: 'PRIVATE_ADDR',
      phone: '617-555-0100',
      email: 'private@example.test',
      depositoryBankName: 'PRIVATE_BANK',
    });
    expect(detail).toMatchObject({
      cpfId: '19901',
      candidateName: 'Sam Diaz',
      organizationDate: '2026-10-01',
      isActive: true,
      closedDate: null,
      office: "Governor's Council",
      district: '5th District',
      districtCode: '1105',
      tags: ["2028 Governor's Council Ballot"],
      sourceUrl: maOcpfFilerDetailUrl('19901'),
    });
    const detailJson = JSON.stringify(detail);
    expect(detailJson).not.toContain('PRIVATE_ADDR');
    expect(detailJson).not.toContain('PRIVATE_BANK');
    expect(detailJson).not.toContain('private@example.test');

    expect(() => extractMaOcpfCandidates('<html>error</html>', 2028)).toThrow(FilingFormatError);
    expect(() => parseMaOcpfFinance(Buffer.from('bad'), buildParseContext())).toThrow(
      FilingFormatError,
    );
    const challenged = {
      stream: () => Promise.resolve({ kind: 'challenge' as const }),
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const run = fixtureContext({ bucket, fetcher: challenged, now: new Date(parse.checkedAt) });
    await expect(
      createMaOcpfFinance({ fetcher: challenged }).fetch({ run, parse, previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });
});
