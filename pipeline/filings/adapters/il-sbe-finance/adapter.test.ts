import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../../lib/fetch/types.ts';
import type { ParseContext } from '../../types.ts';
import {
  IL_SBE_CANDIDATES_URL,
  IL_SBE_CAN_ELECTIONS_URL,
  createIlSbeFinance,
  ilConsolidatedDate,
  joinIlSbeTables,
  parseIlSbeJoinedRecords,
} from './adapter.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import { fixtureContext } from '../../../templates/__fixtures__/zz-fake-fetcher.ts';

function buildParseContext(): ParseContext {
  return {
    state: 'IL',
    today: '2026-12-29',
    checkedAt: '2026-12-29T12:00:00.000Z',
    jurisdictions: [
      { key: 'census:102545', name: 'Cook County', kind: 'county', parentKey: 'state:IL' },
      { key: 'census:162164', name: 'Peoria County', kind: 'county', parentKey: 'state:IL' },
      { key: 'census:162169', name: 'Winnebago County', kind: 'county', parentKey: 'state:IL' },
      { key: 'census:162236', name: 'Chicago city', kind: 'city', parentKey: 'census:102545' },
      { key: 'census:124885', name: 'Evanston city', kind: 'city', parentKey: 'census:102545' },
      { key: 'census:102882', name: 'Rockford city', kind: 'city', parentKey: 'census:162169' },
      { key: 'census:162280', name: 'Oak Park village', kind: 'city', parentKey: 'census:102545' },
      { key: 'census:125069', name: 'Peoria city', kind: 'city', parentKey: 'census:162164' },
      {
        key: 'census:175214',
        name: 'Township High School District 214',
        kind: 'school_district',
        parentKey: 'census:102545',
      },
      {
        key: 'census:175069',
        name: 'Skokie School District 69',
        kind: 'school_district',
        parentKey: 'census:102545',
      },
    ],
    districts: [],
    offices: [
      {
        slug: 'il-chicago-city-mayor',
        title: 'Chicago city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:162236',
        districtKey: 'tiger:place:1714000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-chicago-city-clerk',
        title: 'Chicago city Clerk',
        officeTypeId: 'city-officer',
        jurisdictionKey: 'census:162236',
        districtKey: 'tiger:place:1714000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-chicago-city-treasurer',
        title: 'Chicago city Treasurer',
        officeTypeId: 'city-officer',
        jurisdictionKey: 'census:162236',
        districtKey: 'tiger:place:1714000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-chicago-city-alderperson-ward-8',
        title: 'Chicago city Alderperson, Ward 8',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:162236',
        districtKey: 'parent_fallback:census:162236:ward-8',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-chicago-city-alderperson-ward-9',
        title: 'Chicago city Alderperson, Ward 9',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:162236',
        districtKey: 'parent_fallback:census:162236:ward-9',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-chicago-city-alderperson-ward-20',
        title: 'Chicago city Alderperson, Ward 20',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:162236',
        districtKey: 'parent_fallback:census:162236:ward-20',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-evanston-city-mayor',
        title: 'Evanston city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:124885',
        districtKey: 'tiger:place:1724582',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-rockford-city-mayor',
        title: 'Rockford city Mayor',
        officeTypeId: 'mayor',
        jurisdictionKey: 'census:102882',
        districtKey: 'tiger:place:1765000',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-oak-park-village-board-of-trustees',
        title: 'Oak Park village Board of Trustees',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:162280',
        districtKey: 'tiger:place:1754885',
        seats: 6,
        placeholder: false,
      },
      {
        slug: 'il-peoria-city-alderperson-ward-2',
        title: 'Peoria city Alderperson, Ward 2',
        officeTypeId: 'city-council',
        jurisdictionKey: 'census:125069',
        districtKey: 'parent_fallback:census:125069:ward-2',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'il-township-high-school-district-214-board-of-education',
        title: 'Township High School District 214 Board of Education',
        officeTypeId: 'school-board',
        jurisdictionKey: 'census:175214',
        districtKey: 'tiger:scsd:1739360',
        seats: 7,
        placeholder: false,
      },
      {
        slug: 'il-skokie-school-district-69-board-of-education',
        title: 'Skokie School District 69 Board of Education',
        officeTypeId: 'school-board',
        jurisdictionKey: 'census:175069',
        districtKey: 'tiger:elsd:1736600',
        seats: 7,
        placeholder: false,
      },
    ],
    elections: [
      {
        key: 'e-chi-mayor',
        officeSlug: 'il-chicago-city-mayor',
        date: '2027-02-23',
        kind: 'primary',
        party: null,
      },
      {
        key: 'e-chi-w9',
        officeSlug: 'il-chicago-city-alderperson-ward-9',
        date: '2027-02-23',
        kind: 'primary',
        party: null,
      },
      {
        key: 'e-chi-w20',
        officeSlug: 'il-chicago-city-alderperson-ward-20',
        date: '2027-02-23',
        kind: 'primary',
        party: null,
      },
      {
        key: 'e-evanston',
        officeSlug: 'il-evanston-city-mayor',
        date: '2027-02-23',
        kind: 'primary',
        party: null,
      },
      {
        key: 'e-rockford',
        officeSlug: 'il-rockford-city-mayor',
        date: '2027-02-23',
        kind: 'primary',
        party: 'democratic',
      },
      {
        key: 'e-oakpark',
        officeSlug: 'il-oak-park-village-board-of-trustees',
        date: '2027-04-06',
        kind: 'general',
        party: null,
      },
      {
        key: 'e-sd214',
        officeSlug: 'il-township-high-school-district-214-board-of-education',
        date: '2027-04-06',
        kind: 'general',
        party: null,
      },
    ],
    tracks: [],
    officeholders: [],
  };
}

const CANDIDATES_TSV = [
  'ID\tLastName\tFirstName\tAddress1\tAddress2\tCity\tState\tZip\tOffice\tDistrictType\tDistrict\tResidenceCounty\tPartyAffiliation\tRedactionRequested',
  '101\tSample\tAlex\t123 Main St\t\tChicago\tIL\t60601\tMayor\tCity\tChicago\tCook\tNon Partisan\tFalse',
  '102\tExample\tJordan\t123 Main St\tApt 2\tChicago\tIL\t60602\tClerk\tCity\tChicago\tCook\tNon Partisan\tFalse',
  '103\tHolder\tTaylor\t123 Main St\t\tChicago\tIL\t60603\tTreasurer\tCity\tChicago\tCook\tNon Partisan\tFalse',
  '104\tAlder\tCasey\t123 Main St\t\tChicago\tIL\t60628\tAlderperson\tWard\tChicago 9\tCook\tNon Partisan\tFalse',
  '105\tBareward\tMorgan\t123 Main St\t\tChicago\tIL\t60637\tAlderperson\tWard\t20\tCook\tNon Partisan\tFalse',
  '106\tNoward\tRiley\t123 Main St\t\tChicago\tIL\t60605\tAlderperson\tCity\tChicago\tCook\tNon Partisan\tFalse',
  '107\tParty\tDrew\t123 Main St\t\tChicago\tIL\t60619\tWard Committeeperson\tWard\tChicago 8\tCook\tDemocratic\tFalse',
  '108\tCouncil\tQuinn\t123 Main St\t\tChicago\tIL\t60629\tPolice District Council\tCity\t8\tCook\tNon Partisan\tFalse',
  '109\tPeoriaguy\tAvery\t123 Main St\t\tPeoria\tIL\t61602\tCouncilman\tCity\tPeoria 2\tPeoria\tNon Partisan\tFalse',
  '110\tTrustee\tPat\t123 Main St\t\tOak Park\tIL\t60302\tTrustee\tVillage\tOak Park\tCook\tNon Partisan\tFalse',
  '111\tSchooler\tSam\t123 Main St\t\tArlington Heights\tIL\t60004\tMember\tSchool\t214\tCook\tNon Partisan\tFalse',
  '112\tRockfordian\tRobin\t123 Main St\t\tRockford\tIL\t61101\tMayor\tCity\tRockford\tWinnebago\tDemocratic\tFalse',
  '113\tEvanstonian\tJamie\t123 Main St\t\tEvanston\tIL\t60201\tMayor\tCity\tEvanston\tCook\tNon Partisan\tFalse',
  '114\tRedacted\tHidden\t123 Main St\t\tChicago\tIL\t60601\tMayor\tCity\tChicago\tCook\tNon Partisan\tTrue',
  '115\tLatin\tJos\u00e9\t123 Main St\t\tSkokie\tIL\t60077\tMember\tSchool\t69\tCook\tNon Partisan\tFalse',
].join('\n');

const CAN_ELECTIONS_TSV = [
  'ID\tCandidateID\tElectionType\tElectionYear\tIncChallOpen\tWonLost\tFairCampaign\tLimitsOff\tLimitsOffReason',
  '1\t101\tCP\t2027\tO\t\t\t\t',
  '2\t102\tCP\t2027\tI\t\t\t\t',
  '3\t103\tCP\t2027\tI\t\t\t\t',
  '4\t104\tCP\t2027\tC\t\t\t\t',
  '5\t105\tCP\t2027\tC\t\t\t\t',
  '6\t106\tCP\t2027\tC\t\t\t\t',
  '7\t107\tCP\t2027\tC\t\t\t\t',
  '8\t108\tCP\t2027\tC\t\t\t\t',
  '9\t109\tCE\t2027\tC\t\t\t\t',
  '10\t110\tCE\t2027\tC\t\t\t\t',
  '11\t111\tCE\t2027\tC\t\t\t\t',
  '12\t112\tCP\t2027\tC\t\t\t\t',
  '13\t113\tCP\t2027\tO\t\t\t\t',
  '14\t114\tCP\t2027\tO\t\t\t\t',
  '15\t115\tCE\t2027\tC\t\t\t\t',
  '16\t101\tGE\t2026\tO\t\t\t\t',
].join('\n');

describe('Illinois SBE campaign-disclosure candidate registration adapter', () => {
  it('computes 2027 Consolidated Primary (Feb 23) and Consolidated Election (Apr 6) dates', () => {
    expect(ilConsolidatedDate(2027, 'CP')).toEqual({ date: '2027-02-23', kind: 'primary' });
    expect(ilConsolidatedDate(2027, 'CE')).toEqual({ date: '2027-04-06', kind: 'general' });
  });

  it('joins latin1 TSVs, strips all address columns, labels committee_registered, and honors all matching guards', () => {
    const joined = joinIlSbeTables(
      Buffer.from(CANDIDATES_TSV, 'latin1'),
      Buffer.from(CAN_ELECTIONS_TSV, 'latin1'),
      2027,
    );
    // Redacted candidate 114 and non-CP/CE 2026 GE row are excluded.
    expect(joined.map((r) => r.candidateId)).not.toContain('114');
    expect(joined).toHaveLength(14);
    const serialized = JSON.stringify(joined);
    expect(serialized).not.toContain('123 Main St');
    expect(serialized).not.toContain('Apt 2');
    expect(serialized).not.toContain('60601');

    const result = parseIlSbeJoinedRecords(joined, buildParseContext());
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(14);

    const byName = new Map(result.rows.map((r) => [r.row.name, r]));
    // Every row is labeled committee_registered (raising money, not certified ballot qualification).
    for (const item of result.rows) {
      expect(item.row.status).toBe('committee_registered');
    }

    // Chicago mayor, clerk, treasurer, and ward alderpersons (explicit and bare Cook ward)
    expect(byName.get('Alex Sample')).toMatchObject({
      officeHint: 'il-chicago-city-mayor',
      electionKind: 'primary',
      row: { election_date: '2027-02-23', status: 'committee_registered' },
    });
    expect(byName.get('Jordan Example')?.officeHint).toBe('il-chicago-city-clerk');
    expect(byName.get('Taylor Holder')?.officeHint).toBe('il-chicago-city-treasurer');
    expect(byName.get('Casey Alder')?.officeHint).toBe('il-chicago-city-alderperson-ward-9');
    expect(byName.get('Morgan Bareward')?.officeHint).toBe('il-chicago-city-alderperson-ward-20');

    // Wardless Chicago council row must NEVER guess a ward.
    expect(byName.get('Riley Noward')?.officeHint).toBeNull();
    // Ward committeeperson and Police District Council must NEVER land on Chicago Ward 8 alderperson.
    expect(byName.get('Drew Party')?.officeHint).toBeNull();
    expect(byName.get('Quinn Council')?.officeHint).toBeNull();
    // Peoria 2 (`DistrictType: City`) must NEVER land on Ward 2.
    expect(byName.get('Avery Peoriaguy')?.officeHint).toBeNull();

    // Suburban municipalities, confirmed primaries, and county-matched school districts
    expect(byName.get('Pat Trustee')).toMatchObject({
      officeHint: 'il-oak-park-village-board-of-trustees',
      electionKind: 'general',
      row: { election_date: '2027-04-06' },
    });
    expect(byName.get('Sam Schooler')).toMatchObject({
      officeHint: 'il-township-high-school-district-214-board-of-education',
      electionKind: 'general',
      row: { election_date: '2027-04-06' },
    });
    expect(byName.get('José Latin')?.officeHint).toBe(
      'il-skokie-school-district-69-board-of-education',
    );
    expect(byName.get('Robin Rockfordian')).toMatchObject({
      officeHint: 'il-rockford-city-mayor',
      electionKind: 'primary',
      row: { party: 'democratic', election_date: '2027-02-23' },
    });
    expect(byName.get('Jamie Evanstonian')).toMatchObject({
      officeHint: 'il-evanston-city-mayor',
      electionKind: 'primary',
      row: { election_date: '2027-02-23' },
    });
  });

  it('fetch streams raw TSVs in memory and writes only a contact-free JSON snapshot to the bucket', async () => {
    const bucket = createMemoryBucket();
    const bodies: Readonly<Record<string, Uint8Array>> = {
      [IL_SBE_CANDIDATES_URL]: Buffer.from(CANDIDATES_TSV, 'latin1'),
      [IL_SBE_CAN_ELECTIONS_URL]: Buffer.from(CAN_ELECTIONS_TSV, 'latin1'),
    };
    const streamCalls: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('raw TSV must never be fetched into raw cache')),
      download: () => Promise.reject(new Error('raw TSV must never be downloaded to bucket')),
      async stream(req, consume) {
        streamCalls.push(req);
        const bytes = bodies[req.url];
        if (bytes === undefined) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const decision = await consume(Readable.from([bytes]), {
          status: 200,
          contentType: 'text/plain; charset=iso-8859-1',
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
          aborted: decision === 'abort',
        };
      },
    };
    const run = fixtureContext({ fetcher, bucket, now: new Date('2026-12-29T12:00:00Z') });
    const adapter = createIlSbeFinance({ fetcher });
    const snap = await adapter.fetch({ run, parse: buildParseContext(), previous: null });
    expect(snap).not.toBeNull();
    if (snap === null) throw new Error('expected non-null snapshot');
    expect(streamCalls).toHaveLength(2);
    expect(streamCalls.every((r) => r.transientStream === true)).toBe(true);
    const stored = await bucket.getBytes(snap.bodyKey);
    expect(stored).not.toBeNull();
    if (stored === null) throw new Error('expected stored snapshot bytes');
    const storedText = Buffer.from(stored).toString('utf8');
    expect(storedText).not.toContain('123 Main St');
    expect(storedText).not.toContain('Apt 2');
    expect(storedText).not.toContain('Address1');
    const parsed = adapter.parse(stored, buildParseContext());
    expectNoPersonalData(parsed.rows);
    expect(parsed.rows).toHaveLength(14);
  });

  it('streams Candidates.txt before CanElections.txt, aborts immediately on challenge/403, and drops rows with embedded personal contact in mapped fields', async () => {
    const requestedUrls: string[] = [];
    const challengeFetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unused')),
      download: () => Promise.reject(new Error('unused')),
      stream(req) {
        requestedUrls.push(req.url);
        return Promise.resolve({ kind: 'challenge', status: 403 });
      },
    };
    const run = fixtureContext({
      fetcher: challengeFetcher,
      bucket: createMemoryBucket(),
      now: new Date('2026-12-31T12:00:00Z'),
    });
    const adapter = createIlSbeFinance({ fetcher: challengeFetcher });
    await expect(
      adapter.fetch({ run, parse: buildParseContext(), previous: null }),
    ).rejects.toThrow('challenge');
    // Must stop after the first file and never attempt CanElections.txt on a challenge.
    expect(requestedUrls).toEqual([IL_SBE_CANDIDATES_URL]);

    // Defense-in-depth: even if a home address or email leaked into a non-address column, drop it.
    const dirtyCandidates = [
      'ID\tLastName\tFirstName\tAddress1\tAddress2\tCity\tState\tZip\tOffice\tDistrictType\tDistrict\tResidenceCounty\tPartyAffiliation\tRedactionRequested',
      '201\tClean\tAlex\t742 Evergreen Ter\t\tChicago\tIL\t60601\tMayor\tCity\tChicago\tCook\tNon Partisan\tFalse',
      '202\tLeaky\tSam\t100 Elm St\t\tChicago\tIL\t60601\tMayor (312) 555-0199\tCity\tChicago\tCook\tNon Partisan\tFalse',
      '203\tMail\tPat\t200 Oak Ave\t\tChicago\tIL\t60601\tMayor\tCity\tpat@example.test\tCook\tNon Partisan\tFalse',
    ].join('\n');
    const dirtyElections = [
      'ID\tCandidateID\tElectionType\tElectionYear\tIncChallOpen\tWonLost\tFairCampaign\tLimitsOff\tLimitsOffReason',
      '1\t201\tCP\t2027\tO\t\t\t\t',
      '2\t202\tCP\t2027\tO\t\t\t\t',
      '3\t203\tCP\t2027\tO\t\t\t\t',
    ].join('\n');
    const joined = joinIlSbeTables(
      Buffer.from(dirtyCandidates, 'latin1'),
      Buffer.from(dirtyElections, 'latin1'),
      2027,
    );
    expect(joined.map((r) => r.candidateId)).toEqual(['201']);
    expect(JSON.stringify(joined)).not.toMatch(/742 Evergreen|555-0199|pat@example\.test|60601/i);
    const parsed = parseIlSbeJoinedRecords(joined, buildParseContext());
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.status).toBe('committee_registered');
  });
});
