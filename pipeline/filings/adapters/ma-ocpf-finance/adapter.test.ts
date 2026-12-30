import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  MA_OCPF_CANDIDATES_FEED_URL,
  MA_OCPF_FINANCE_SOURCE_ID,
  createMaOcpfFinance,
  extractMaOcpfCandidates,
  parseMaOcpfFinance,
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
      {
        slug: 'ma-worcester-mayor',
        title: 'Mayor of Worcester',
        officeTypeId: 'mayor',
        jurisdictionKey: 'tiger:place:2582000',
        districtKey: 'tiger:place:2582000',
        seats: 1,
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

function fakeFetcher(payload: string, contentType = 'application/json'): Fetcher {
  const stream: Fetcher['stream'] = async (req: FetchRequest, consume) => {
    expect(req.url).toBe(MA_OCPF_CANDIDATES_FEED_URL);
    const body = Readable.from([Buffer.from(payload, 'utf8')]);
    const outcome = await consume(body, {
      status: 200,
      contentType,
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

describe('ma-ocpf-finance adapter', () => {
  it('streams Massachusetts OCPF recentlyOrganized API JSON/CSV/TSV feeds in memory, strips contact & bank fields, and emits committee_registered', async () => {
    expect(MA_OCPF_CANDIDATES_FEED_URL).toBe(
      'https://api.ocpf.us/filers/recentlyOrganized/C?category=C',
    );
    const jsonFeed = JSON.stringify([
      {
        cpfId: 18001,
        firstName: 'Alex',
        lastName: 'Rivera',
        officeSoughtDescription: 'Statewide',
        districtName: 'Governor',
        partyAffiliation: 'Democratic',
        electionYear: '2028',
        organizationDate: '2026-12-11T00:00:00',
        streetAddress: 'PRIVATE_STREET_REDACTED',
        email: 'fixture@example.test',
        depositoryBankName: 'PRIVATE_BANK_REDACTED',
      },
      {
        cpfId: 18002,
        firstName: 'Jordan',
        lastName: 'Chen',
        officeSoughtDescription: 'Mayor',
        municipality: 'Boston',
        partyAffiliation: 'Unenrolled',
        electionYear: '2028',
        organizationDate: '12/18/2026',
      },
      {
        cpfId: 18003,
        firstName: 'Closed',
        lastName: 'Account',
        officeSoughtDescription: 'Statewide',
        districtName: 'Governor',
        status: 'Dissolved',
        electionYear: '2028',
      },
    ]);

    const bucket = createMemoryBucket();
    const parse = buildParseContext();
    const fetcher = fakeFetcher(jsonFeed);
    const run = fixtureContext({ bucket, fetcher, now: new Date(parse.checkedAt) });
    const adapter = createMaOcpfFinance({ fetcher });

    const snap = await adapter.fetch({ run, parse, previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected snapshot');
    expect(adapter.id).toBe(MA_OCPF_FINANCE_SOURCE_ID);

    const raw = await bucket.getBytes(snap.bodyKey);
    if (raw === null) throw new Error('expected raw snapshot bytes');
    const storedText = Buffer.from(raw).toString('utf8');
    expect(storedText).not.toContain('PRIVATE_STREET_REDACTED');
    expect(storedText).not.toContain('PRIVATE_BANK_REDACTED');
    expect(storedText).not.toContain('fixture@example.test');

    const parsed = adapter.parse(raw, parse);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);

    const byName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(byName.get('Alex Rivera')?.officeHint).toBe('ma-governor');
    expect(byName.get('Alex Rivera')?.row.status).toBe('committee_registered');
    expect(byName.get('Alex Rivera')?.row.filed_on).toBe('2026-12-11');
    expect(byName.get('Jordan Chen')?.officeHint).toBe('ma-boston-mayor');
    expect(byName.get('Jordan Chen')?.row.party).toBe('independent');

    // Also verifies TSV (`reports.txt`) extraction.
    const tsv = [
      'CPF_ID\tOCPF_Candidate_First_Name\tOCPF_Candidate_Last_Name\tOCPF_Office\tOCPF_District\tReport_Year',
      '18009\tMorgan\tPatel\tSenate\t1st Suffolk\t2028',
    ].join('\n');
    const fromTsv = extractMaOcpfCandidates(tsv, 2028);
    expect(fromTsv).toHaveLength(1);
    expect(fromTsv[0]?.candidateName).toBe('Morgan Patel');
  });

  it('keeps odd-year 2027 local/municipal candidates in 2027 while rounding state candidates to 2028', () => {
    const payload = JSON.stringify([
      {
        cpfId: 19101,
        firstName: 'Avery',
        lastName: 'Santos',
        officeSoughtDescription: 'Mayor',
        municipality: 'Boston',
        organizationDate: '2027-01-14T00:00:00',
        electionYear: '2027',
      },
      {
        cpfId: 19102,
        firstName: 'Taylor',
        lastName: 'Okafor',
        officeSoughtDescription: 'City Council, Fall River',
        organizationDate: '2027-02-02T00:00:00',
      },
      {
        cpfId: 19103,
        firstName: 'Casey',
        lastName: 'Brooks',
        officeSoughtDescription: 'State Senate',
        districtName: '1st Suffolk',
        organizationDate: '2027-03-01T00:00:00',
      },
    ]);
    const records = extractMaOcpfCandidates(payload, 2026);
    const byId = new Map(records.map((r) => [r.cpfId, r]));
    expect(byId.get('19101')?.electionYear).toBe(2027);
    expect(byId.get('19102')?.electionYear).toBe(2027);
    expect(byId.get('19102')?.municipality).toBe('Fall River');
    expect(byId.get('19103')?.electionYear).toBe(2028);

    const snap = Buffer.from(JSON.stringify({ version: 1, records }), 'utf8');
    const parsed = parseMaOcpfFinance(snap, buildParseContext());
    const rowsByName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(rowsByName.get('Avery Santos')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Taylor Okafor')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Casey Brooks')?.row.election_date).toBe('2028-11-07');
  });

  it('splits combined office-and-city labels and resolves Nov/Dec 2026 municipal registrants to November 2027 without discarding them as past', () => {
    expect(splitMaOfficeAndMunicipality('City Councilor, Boston', null, null)).toEqual({
      office: 'City Councilor',
      district: null,
      municipality: 'Boston',
    });
    expect(splitMaOfficeAndMunicipality('City Councilor, District 4, Boston', null, null)).toEqual({
      office: 'City Councilor',
      district: 'District 4',
      municipality: 'Boston',
    });
    expect(splitMaOfficeAndMunicipality('State Representative, 1st Suffolk', null, null)).toEqual({
      office: 'State Representative',
      district: '1st Suffolk',
      municipality: null,
    });

    // Contact-free fixture modeling live recentlyOrganized/C JSON (no electionYear, no city field).
    const liveLikePayload = JSON.stringify([
      {
        cpfId: 19201,
        firstName: 'Jordan',
        lastName: 'Alvarez',
        officeSoughtDescription: 'City Councilor, Boston',
        organizationDate: '2026-11-18T00:00:00',
      },
      {
        cpfId: 19202,
        firstName: 'Morgan',
        lastName: 'Keller',
        officeSoughtDescription: 'City Councilor, District 4, Boston',
        organizationDate: '2026-12-04T00:00:00',
      },
      {
        cpfId: 19203,
        firstName: 'Devon',
        lastName: 'Patel',
        officeSoughtDescription: 'Mayor, Worcester',
        organizationDate: '2026-12-09T00:00:00',
      },
      {
        cpfId: 19204,
        firstName: 'Riley',
        lastName: 'Nguyen',
        officeSoughtDescription: 'School Committee, Quincy',
        organizationDate: '2026-12-14T00:00:00',
      },
      {
        cpfId: 19205,
        firstName: 'Cameron',
        lastName: 'Diaz',
        officeSoughtDescription: 'City Councilor, Fall River',
        organizationDate: '2026-11-25T00:00:00',
      },
      {
        cpfId: 19206,
        firstName: 'Quinn',
        lastName: 'Murphy',
        officeSoughtDescription: 'Select Board, Oak Bluffs',
        organizationDate: '2026-12-19T00:00:00',
      },
      {
        cpfId: 19207,
        firstName: 'Parker',
        lastName: 'Lin',
        officeSoughtDescription: 'State Senator, 1st Suffolk',
        organizationDate: '2026-12-21T00:00:00',
      },
      {
        cpfId: 19208,
        firstName: 'Past',
        lastName: 'Cycle',
        officeSoughtDescription: 'Mayor, Boston',
        electionYear: '2026',
        organizationDate: '2026-04-10T00:00:00',
      },
    ]);

    const records = extractMaOcpfCandidates(liveLikePayload, 2026);
    const byId = new Map(records.map((r) => [r.cpfId, r]));

    expect(byId.get('19201')).toMatchObject({
      office: 'City Councilor',
      municipality: 'Boston',
      electionYear: 2027,
      registeredOn: '2026-11-18',
    });
    expect(byId.get('19202')).toMatchObject({
      office: 'City Councilor',
      district: 'District 4',
      municipality: 'Boston',
      electionYear: 2027,
    });
    expect(byId.get('19203')).toMatchObject({
      office: 'Mayor',
      municipality: 'Worcester',
      electionYear: 2027,
    });
    expect(byId.get('19204')).toMatchObject({
      office: 'School Committee',
      municipality: 'Quincy',
      electionYear: 2027,
    });
    expect(byId.get('19205')).toMatchObject({
      office: 'City Councilor',
      municipality: 'Fall River',
      electionYear: 2027,
    });
    // Unknown municipal calendar leaves electionYear null rather than stamping 2026.
    expect(byId.get('19206')).toMatchObject({
      office: 'Select Board',
      municipality: 'Oak Bluffs',
      electionYear: null,
      registeredOn: '2026-12-19',
    });
    // State office registered after November 2026 moves to 2028.
    expect(byId.get('19207')).toMatchObject({
      office: 'State Senator',
      district: '1st Suffolk',
      municipality: null,
      electionYear: 2028,
    });

    const snap = Buffer.from(JSON.stringify({ version: 1, records }), 'utf8');
    const parsed = parseMaOcpfFinance(snap, buildParseContext());
    expect(parsed.errors).toBe(0);
    // Only the explicit past 2026 cycle is withheld; all 7 Nov/Dec 2026 registrants are kept.
    expect(parsed.withheld).toBe(1);
    expect(parsed.rows).toHaveLength(7);
    expectNoPersonalData(parsed.rows);

    const rowsByName = new Map(parsed.rows.map((r) => [r.row.name, r]));
    expect(rowsByName.get('Jordan Alvarez')?.row).toMatchObject({
      office_text: 'City Councilor, Boston',
      jurisdiction_text: 'Boston',
      election_date: '2027-11-02',
      status: 'committee_registered',
      filed_on: '2026-11-18',
    });
    expect(rowsByName.get('Morgan Keller')?.officeHint).toBe('ma-boston-city-council-district-4');
    expect(rowsByName.get('Morgan Keller')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Devon Patel')?.officeHint).toBe('ma-worcester-mayor');
    expect(rowsByName.get('Devon Patel')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Riley Nguyen')?.officeHint).toBe('ma-quincy-school-committee');
    expect(rowsByName.get('Riley Nguyen')?.row.election_date).toBe('2027-11-02');
    expect(rowsByName.get('Cameron Diaz')?.officeHint).toBe('ma-fall-river-city-council');
    expect(rowsByName.get('Cameron Diaz')?.row.election_date).toBe('2027-11-02');
    // Unknown calendar town is still kept as committee_registered rather than discarded as past.
    expect(rowsByName.get('Quinn Murphy')?.officeHint).toBe('ma-oak-bluffs-select-board');
    expect(rowsByName.get('Quinn Murphy')?.row.status).toBe('committee_registered');
    expect(rowsByName.get('Quinn Murphy')?.row.jurisdiction_text).toBe('Oak Bluffs');
    expect(rowsByName.get('Parker Lin')?.row.election_date).toBe('2028-11-07');
  });

  it('rejects HTML pages, invalid snapshots, and fetch challenges', async () => {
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
