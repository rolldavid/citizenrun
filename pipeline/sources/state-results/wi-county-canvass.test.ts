import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../filings/types.ts';
import { loadSources, sourceHostRules } from '../../lib/data-files.ts';
import { loadLocalContestRules } from '../../stages/contests/rules.ts';
import type { InventoryOfficeRef, UnitIndexEntry } from '../../stages/contests/resolve.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import { resolveResultContest } from './contest.ts';
import { wiDaneCountyResults } from './dane-county-wi.ts';
import { ResultsFormatError } from './types.ts';
import type { ContestTally, StoredExport } from './types.ts';
import {
  SOURCE_IDS,
  WI_CANVASS_ELECTION_DATE,
  WI_CANVASS_SOURCE_ID,
  WI_COUNTIES,
  WI_COUNTY_CANVASS_CATALOG,
  classifyWiCountyOffice,
  discoverWiCountyCanvassLinks,
  evaluateWiCanvassOfficialStatus,
  lookupWiCounty,
  parseWiCountyCanvassCsv,
  parseWiCountyCanvassDocument,
  parseWiCountyCanvassHtml,
  parseWiCountyCanvassLines,
  stripPiiFromText,
  wiCountyCanvassResults,
} from './wi-county-canvass.ts';

const ENC = new TextEncoder();

const PORTAGE_OFFICIAL_SUMMARY = [
  'SUMMARY STATEMENT OF THE BOARD OF CANVASSERS',
  'PORTAGE COUNTY, WISCONSIN',
  'GENERAL ELECTION - NOVEMBER 3, 2026',
  'Official Results - Certified on November 10, 2026',
  '',
  'GOVERNOR / LIEUTENANT GOVERNOR (Vote for 1)',
  'Democratic    Candidate Gov A           18,500',
  'Republican    Candidate Gov B           17,100',
  'Total Votes Cast                        35,600',
  '',
  'SHERIFF (Vote for 1)',
  'Democratic    Mike Lukas                19,420',
  'Republican    Alex Mercer               16,105',
  'Scattering                                  42',
  'Total Votes Cast                        35,567',
  '',
  'CLERK OF CIRCUIT COURT (Vote for 1)',
  'Democratic    Lisa Roth                 28,910',
  'Scattering                                 185',
  'Total Votes Cast                        29,095',
  '',
  'CORONER (Vote for 1)',
  'Republican    Scott Rifleman            24,330',
  'Write-in: Jane Smith                        12',
  'Scattering                                  95',
  'Total Votes Cast                        24,437',
];

const MARQUETTE_TRAP_TEXT = [
  'MARQUETTE COUNTY, WISCONSIN',
  'November 3, 2026 General Election',
  'UNOFFICIAL RESULTS - SUBJECT TO CANVASS',
  'County Board of Canvassers Preliminary Worksheet',
  'SHERIFF (Vote for 1)',
  'Republican    Joseph Konrath             5,412',
  'Scattering                                  19',
  'Total Votes Cast                         5,431',
];

function makeStored(url: string, objectKey: string): StoredExport {
  return {
    date: WI_CANVASS_ELECTION_DATE,
    objectKey,
    url,
    sha256: '0'.repeat(64),
    etag: null,
    lastModified: null,
    fetchedAt: '2026-11-12T15:00:00.000Z',
  };
}

describe('wi-county-canvass', () => {
  it('covers all 72 WI counties and registers in data/sources.yaml as a county-scoped source', async () => {
    expect(SOURCE_IDS).toEqual(['wi-county-canvass']);
    expect(WI_COUNTIES).toHaveLength(72);
    expect(new Set(WI_COUNTIES.map((c) => c.fips)).size).toBe(72);
    expect(WI_COUNTIES.every((c) => /^55\d{3}$/u.test(c.fips))).toBe(true);

    expect(lookupWiCounty('55025')).toEqual({ fips: '55025', county: 'Dane County' });
    expect(lookupWiCounty('Portage')).toEqual({ fips: '55097', county: 'Portage County' });
    expect(lookupWiCounty('St Croix County')).toEqual({
      fips: '55109',
      county: 'St. Croix County',
    });
    expect(lookupWiCounty('Saint Croix')).toEqual({ fips: '55109', county: 'St. Croix County' });
    expect(lookupWiCounty('Fond Du Lac')).toEqual({ fips: '55039', county: 'Fond du Lac County' });

    const directCounties = WI_COUNTY_CANVASS_CATALOG.filter((c) => c.directCanvassUrl !== null);
    expect(directCounties.length).toBeGreaterThanOrEqual(16);
    expect(WI_COUNTY_CANVASS_CATALOG.find((c) => c.fips === '55077')?.knownUnofficialTrap).toBe(
      true,
    );
    expect(WI_COUNTY_CANVASS_CATALOG.find((c) => c.fips === '55025')?.separateReader).toBe(
      'wi-dane-results',
    );
    expect(WI_COUNTY_CANVASS_CATALOG.find((c) => c.fips === '55035')?.directCanvassUrl).toBe(
      'https://cms2.revize.com/revize/eauclairecountywi/Documents/Departments/Elected%20Offices/County%20Clerk/Elections/Election%20Results/EauClaireFinalCanvasCertifcation04012025.pdf',
    );
    expect(
      WI_COUNTY_CANVASS_CATALOG.every(
        (c) =>
          (c.directCanvassUrl === null || c.directCanvassUrl.startsWith('https://')) &&
          (c.indexPageUrl === null || c.indexPageUrl.startsWith('https://')),
      ),
    ).toBe(true);

    const entry = (await loadSources()).find((s) => s.id === WI_CANVASS_SOURCE_ID);
    expect(entry).toMatchObject({ state: 'WI', results_host: true });
    expect(wiCountyCanvassResults.countyScoped).toBe(true);
    expect(wiCountyCanvassResults.severalPerDate).toBe(true);
  });

  it('parses WEC County Board of Canvassers summary statements for Sheriff, Clerk of Circuit Court, and Coroner', () => {
    const parsed = parseWiCountyCanvassLines(PORTAGE_OFFICIAL_SUMMARY);
    expect(parsed.status).toBe('ok');
    expect(parsed.official).toBe(true);
    expect(parsed.certificationDate).toBe('2026-11-10');
    expect(parsed.county).toBe('Portage County');
    expect(parsed.fips).toBe('55097');
    expect(parsed.withheldCount).toBe(0);
    // Governor is excluded when countyOfficesOnly defaults to true; 3 county offices remain.
    expect(parsed.contests).toHaveLength(3);

    const sheriff = parsed.contests.find((c) => c.officeKey === 'sheriff');
    expect(sheriff).toMatchObject({
      contestName: 'SHERIFF',
      county: 'Portage County',
      fips: '55097',
      writeInTotal: 42,
      printedTotalVotes: 35567,
      computedTotalVotes: 35567,
      official: true,
      certificationDate: '2026-11-10',
    });
    expect(sheriff?.candidates).toEqual([
      { name: 'Alex Mercer', partyText: 'Republican', votes: 16105, writeIn: false },
      { name: 'Mike Lukas', partyText: 'Democratic', votes: 19420, writeIn: false },
    ]);

    const clerk = parsed.contests.find((c) => c.officeKey === 'clerk-of-circuit-court');
    expect(clerk?.candidates).toEqual([
      { name: 'Lisa Roth', partyText: 'Democratic', votes: 28910, writeIn: false },
    ]);
    expect(clerk?.writeInTotal).toBe(185);

    const coroner = parsed.contests.find((c) => c.officeKey === 'coroner');
    expect(coroner?.candidates).toEqual([
      { name: 'Jane Smith', partyText: null, votes: 12, writeIn: true },
      { name: 'Scott Rifleman', partyText: 'Republican', votes: 24330, writeIn: false },
    ]);
    expect(coroner?.writeInTotal).toBe(95);
    expect(coroner?.computedTotalVotes).toBe(24437);
  });

  it('rejects the Marquette trap: a file named CANVASSED whose body prints Unofficial is never official', async () => {
    const marquetteUrl =
      'https://www.marquettecountywi.gov/wp-content/uploads/2026/11/November-3-2026-General-Election-Results-CANVASSED.pdf';
    const stored = makeStored(
      marquetteUrl,
      'datasets/wi-county-canvass-20261103/2026-11-12/55077-canvass-CANVASSED.pdf',
    );
    const bytes = ENC.encode(MARQUETTE_TRAP_TEXT.join('\n'));

    const doc = await parseWiCountyCanvassDocument(bytes, {
      county: 'Marquette County',
      fips: '55077',
    });
    expect(doc.status).toBe('rejected_unofficial');
    expect(doc.official).toBe(false);
    expect(doc.tallies).toEqual([]);
    expect(doc.contests).toEqual([]);

    await expect(wiCountyCanvassResults.parseStored?.(stored, bytes)).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(wiCountyCanvassResults.certifiedStored?.(stored, bytes)).resolves.toBe(false);

    // Even if UNOFFICIAL appears only in a late footer past 6,000 characters, it MUST be rejected.
    const lateFooter = [
      'SUMMARY STATEMENT OF THE BOARD OF CANVASSERS',
      'MARQUETTE COUNTY, WISCONSIN',
      'Official Results',
      'SHERIFF',
      'Republican Joseph Konrath 5,412',
      'Total Votes Cast 5,412',
      ' '.repeat(7000),
      'Page 8 - Unofficial Results',
    ].join('\n');
    expect(evaluateWiCanvassOfficialStatus(lateFooter)).toMatchObject({
      official: false,
      accepted: false,
      reason: 'rejected_unofficial',
    });

    // Unmarked text with no explicit Board of Canvassers / Official confirmation fails closed.
    const unmarked = ['GRANT COUNTY, WISCONSIN', 'SHERIFF', 'Republican Nate Dreckman 12,400'].join(
      '\n',
    );
    expect(evaluateWiCanvassOfficialStatus(unmarked)).toMatchObject({
      official: false,
      accepted: false,
      reason: 'missing_official_certification',
    });
  });

  it('parses wide multi-column tables, withholds arithmetic mismatches, and strips PII', () => {
    const washburnWide = [
      'WASHBURN COUNTY BOARD OF CANVASSERS - OFFICIAL FINAL RESULTS',
      'Certified 11/10/2026',
      'Candidate Party Election Day Absentee Total Vote %',
      'Sheriff',
      'Dennis Stuart (REP) 4,100 1,250 5,350 99.1%',
      'Scattering 35 15 50 0.9%',
      'Total Votes Cast 4,135 1,265 5,400',
      'Clerk of Courts',
      'Address: 10 4th Ave, Shell Lake, WI 54871',
      'Phone: (715) 555-0199',
      'Shannon Anderson clerk@washburn.example.org 715-555-0199 (REP) 4,000 1,100 5,100',
      'Total Votes Cast 4,000 1,100 5,100',
      'Coroner',
      'Bad Sum Candidate (REP) 1,000 200 1,200',
      'Total Votes Cast 9,999',
    ];
    const parsed = parseWiCountyCanvassLines(washburnWide);
    expect(parsed.status).toBe('ok');
    expect(parsed.official).toBe(true);
    expect(parsed.certificationDate).toBe('2026-11-10');
    expect(parsed.county).toBe('Washburn County');
    expect(parsed.withheldCount).toBe(1);
    expect(parsed.contests).toHaveLength(2);

    const clerk = parsed.contests.find((c) => c.officeKey === 'clerk-of-circuit-court');
    expect(clerk?.candidates).toEqual([
      { name: 'Shannon Anderson', partyText: 'Republican', votes: 5100, writeIn: false },
    ]);
    expect(
      stripPiiFromText('Jane Doe 123 Main St, Madison, WI 53703 jane@example.com (608) 555-1234'),
    ).toBe('Jane Doe');
  });

  it('parses official HTML tables and CSV exports while rejecting unofficial ones', () => {
    const officialHtml = `<!doctype html>
      <html><body>
        <h1>Barron County Official Canvass Results - Certified 2026-11-09</h1>
        <h2>County Sheriff</h2>
        <table>
          <tr><th>Candidate</th><th>Party</th><th>Votes</th></tr>
          <tr><td>Chris Fitzgerald</td><td>Republican</td><td>18,210</td></tr>
          <tr><td>Scattering</td><td></td><td>94</td></tr>
          <tr><td>Total Votes Cast</td><td></td><td>18,304</td></tr>
        </table>
        <h2>Clerk of Courts</h2>
        <table>
          <tr><th>Candidate</th><th>Party</th><th>Votes</th></tr>
          <tr><td>Sharon Millermon</td><td>Republican</td><td>17,950</td></tr>
          <tr><td>Total Votes Cast</td><td></td><td>17,950</td></tr>
        </table>
      </body></html>`;
    const htmlRes = parseWiCountyCanvassHtml(officialHtml);
    expect(htmlRes.status).toBe('ok');
    expect(htmlRes.official).toBe(true);
    expect(htmlRes.certificationDate).toBe('2026-11-09');
    expect(htmlRes.county).toBe('Barron County');
    expect(htmlRes.contests).toHaveLength(2);

    const unofficialHtml = officialHtml.replace('Official Canvass Results', 'Unofficial Results');
    expect(parseWiCountyCanvassHtml(unofficialHtml).status).toBe('rejected_unofficial');

    const officialCsv = [
      'Official Board of Canvassers Results - Grant County - Certified 11/10/2026',
      'County,Contest,Candidate,Party,Votes',
      'Grant County,Sheriff,Nate Dreckman,Republican,15220',
      'Grant County,Sheriff,Scattering,,55',
      'Grant County,Clerk of Circuit Court,Tina McDonald,Republican,14990',
      'Grant County,Coroner,Phyllis Fuerstenberg,Republican,15105',
      'Grant County,Governor,State Cand,Democratic,11000',
    ].join('\n');
    const csvRes = parseWiCountyCanvassCsv(officialCsv);
    expect(csvRes.status).toBe('ok');
    expect(csvRes.official).toBe(true);
    expect(csvRes.county).toBe('Grant County');
    expect(csvRes.contests).toHaveLength(3);

    const unofficialCsv = officialCsv.replace('Official Board', 'Unofficial Board');
    expect(parseWiCountyCanvassCsv(unofficialCsv).status).toBe('rejected_unofficial');

    // Index page discovery picks official Nov 3, 2026 links and skips unofficial & cross-host links.
    const indexHtml = `<html><body>
      <a href="/files/2026-11-03-Official-Canvass.pdf">November 3, 2026 General Election Official Canvass (PDF)</a>
      <a href="/files/2026-11-03-Unofficial.pdf">November 3, 2026 Unofficial Results</a>
      <a href="/files/2024-11-05-Official.pdf">November 5, 2024 Official Results</a>
      <a href="https://news.example.com/2026-11-03-results.pdf">External News Copy</a>
    </body></html>`;
    const links = discoverWiCountyCanvassLinks(
      indexHtml,
      'https://www.browncountywi.gov/departments/county-clerk/elections/',
    );
    expect(links).toEqual([
      {
        url: 'https://www.browncountywi.gov/files/2026-11-03-Official-Canvass.pdf',
        label: 'November 3, 2026 General Election Official Canvass (PDF)',
        format: 'pdf',
      },
    ]);
  });

  it('classifies WI county constitutional offices cleanly and excludes non-target offices', () => {
    expect(classifyWiCountyOffice('Sheriff')).toBe('sheriff');
    expect(classifyWiCountyOffice('Dane County Sheriff')).toBe('sheriff');
    expect(classifyWiCountyOffice('County Sheriff (Vote for 1)')).toBe('sheriff');
    expect(classifyWiCountyOffice('Sheriff - Portage County')).toBe('sheriff');
    expect(classifyWiCountyOffice('Clerk of Circuit Court')).toBe('clerk-of-circuit-court');
    expect(classifyWiCountyOffice('Clerk of Courts')).toBe('clerk-of-circuit-court');
    expect(classifyWiCountyOffice('Grant County Clerk of Circuit Courts')).toBe(
      'clerk-of-circuit-court',
    );
    expect(classifyWiCountyOffice('Coroner')).toBe('coroner');
    expect(classifyWiCountyOffice('Shawano County Coroner')).toBe('coroner');

    expect(classifyWiCountyOffice('County Clerk')).toBeNull();
    expect(classifyWiCountyOffice('City Clerk')).toBeNull();
    expect(classifyWiCountyOffice('Deputy Sheriff')).toBeNull();
    expect(classifyWiCountyOffice('Governor')).toBeNull();
    expect(classifyWiCountyOffice('State Treasurer')).toBeNull();
    expect(classifyWiCountyOffice('District Attorney')).toBeNull();
  });

  it('fails closed on individual county fetch errors so remaining counties still succeed', async () => {
    const portageUrl =
      'https://www.co.portage.wi.gov/DocumentCenter/View/7666/Official-Resutls---Summary-11-3-26';
    const burnettUrl = 'https://www.burnettcountywi.gov/DocumentCenter/View/18860/Canvass-Results';

    const { ctx } = scriptedRun((url) => {
      if (url === portageUrl) {
        return {
          kind: 'body',
          contentType: 'text/plain',
          body: PORTAGE_OFFICIAL_SUMMARY.join('\n'),
        };
      }
      if (url === burnettUrl) {
        return { kind: 'error', status: 503, reason: 'http_status' };
      }
      return { kind: 'error', status: 404, reason: 'http_status' };
    });

    await expect(wiCountyCanvassResults.listDates(ctx)).resolves.toEqual([
      WI_CANVASS_ELECTION_DATE,
    ]);
    const stored = await wiCountyCanvassResults.fetchDate(ctx, WI_CANVASS_ELECTION_DATE, null);
    expect(stored?.url).toBe(portageUrl);
    const raw = await ctx.bucket.getBytes(stored?.objectKey ?? '');
    if (stored === null || raw === null) throw new Error('expected Portage export');
    const tallies = await wiCountyCanvassResults.parseStored?.(stored, raw);
    expect(tallies).toHaveLength(3);
    expect(await wiCountyCanvassResults.certifiedStored?.(stored, raw)).toBe(true);
  });

  it('resolves Dane County Sheriff and all 72 WI counties through data/local-contests.yaml', async () => {
    const rules = await loadLocalContestRules();

    const units: UnitIndexEntry[] = WI_COUNTIES.map((c, idx) => ({
      key: `census:${String(900001 + idx)}`,
      kind: 'county',
      name: c.county,
      folded: c.county
        .toLowerCase()
        .replace(/[^a-z0-9]+/gu, ' ')
        .trim(),
      countyGeoids: [c.fips],
      active: true,
    }));
    const jurisdictions: ContestJurisdiction[] = [
      { key: 'state:WI', kind: 'state', name: 'Wisconsin', parentKey: null },
      ...units.map((u) => ({ key: u.key, kind: 'county' as const, name: u.name, parentKey: null })),
    ];

    const offices: ContestOffice[] = [];
    const officeRefs: InventoryOfficeRef[] = [];
    for (const u of units) {
      const slugBase = u.name.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
      const items: readonly { suffix: string; type: string; key: string }[] = [
        { suffix: 'Sheriff', type: 'sheriff', key: 'sheriff' },
        {
          suffix: 'Clerk of Circuit Court',
          type: 'county-row-other',
          key: 'clerk-of-circuit-court',
        },
        { suffix: 'Coroner', type: 'county-row-other', key: 'coroner' },
      ];
      for (const item of items) {
        const slug = `wi-${slugBase}-${item.key}`;
        const title = `${u.name} ${item.suffix}`;
        offices.push({
          slug,
          title,
          jurisdictionKey: u.key,
          districtKey: `tiger:county:${u.countyGeoids[0] ?? ''}`,
          officeTypeId: item.type,
          seats: 1,
          placeholder: false,
        });
        officeRefs.push({
          slug,
          identity: `${u.key}|${item.key}|tiger:county:${u.countyGeoids[0] ?? ''}`,
          jurisdiction_key: u.key,
          office_type_id: item.type,
          district_key: `tiger:county:${u.countyGeoids[0] ?? ''}`,
          title,
        });
      }
    }

    const parse: ParseContext = {
      state: 'WI',
      today: '2026-11-20',
      checkedAt: '2026-11-20T00:00:00Z',
      jurisdictions,
      districts: [],
      offices,
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const inventory = { rules, units, offices: officeRefs };

    const makeTally = (contestName: string, county: string): ContestTally => ({
      contestName,
      jurisdictionText: county,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [{ name: 'Sample Winner', partyText: 'Democratic', votes: 1000, writeIn: false }],
      writeInTotal: 5,
    });

    // Dane County Sheriff resolves via BOTH wi-dane-results AND wi-county-canvass!
    const daneViaApi = resolveResultContest(
      'WI',
      makeTally('Dane County Sheriff', 'Dane County'),
      WI_CANVASS_ELECTION_DATE,
      'https://api.danecounty.gov/api/v1/elections/electionresults/2026-11-03',
      parse,
      wiDaneCountyResults,
      inventory,
    );
    expect(daneViaApi).toMatchObject({
      officeSlug: 'wi-dane-county-sheriff',
      kind: 'general',
    });

    const daneClerkViaApi = resolveResultContest(
      'WI',
      makeTally('Clerk of Courts', 'Dane County'),
      WI_CANVASS_ELECTION_DATE,
      'https://api.danecounty.gov/api/v1/elections/electionresults/2026-11-03',
      parse,
      wiDaneCountyResults,
      inventory,
    );
    expect(daneClerkViaApi).toMatchObject({
      officeSlug: 'wi-dane-county-clerk-of-circuit-court',
      kind: 'general',
    });

    // Every single one of Wisconsin's 72 counties resolves Sheriff, Clerk of Circuit Court, and Coroner.
    for (const ref of WI_COUNTIES) {
      const slugBase = ref.county.toLowerCase().replace(/[^a-z0-9]+/gu, '-');
      const sheriff = resolveResultContest(
        'WI',
        makeTally('Sheriff', ref.county),
        WI_CANVASS_ELECTION_DATE,
        'https://www.co.portage.wi.gov/DocumentCenter/View/7666/Official-Resutls---Summary-11-3-26',
        parse,
        wiCountyCanvassResults,
        inventory,
      );
      expect(sheriff?.officeSlug, ref.county).toBe(`wi-${slugBase}-sheriff`);

      const clerk = resolveResultContest(
        'WI',
        makeTally('Clerk of Courts', ref.county),
        WI_CANVASS_ELECTION_DATE,
        'https://www.co.portage.wi.gov/DocumentCenter/View/7666/Official-Resutls---Summary-11-3-26',
        parse,
        wiCountyCanvassResults,
        inventory,
      );
      expect(clerk?.officeSlug, ref.county).toBe(`wi-${slugBase}-clerk-of-circuit-court`);

      const coroner = resolveResultContest(
        'WI',
        makeTally('County Coroner', ref.county),
        WI_CANVASS_ELECTION_DATE,
        'https://www.co.portage.wi.gov/DocumentCenter/View/7666/Official-Resutls---Summary-11-3-26',
        parse,
        wiCountyCanvassResults,
        inventory,
      );
      expect(coroner?.officeSlug, ref.county).toBe(`wi-${slugBase}-coroner`);
    }
  });

  it('includes the exact county FIPS and name when parseStored rejects an unreadable or unofficial county file', async () => {
    const stored = {
      date: WI_CANVASS_ELECTION_DATE,
      objectKey: 'datasets/wi-county-canvass-20261103/2026-11-15/55077-canvass.pdf',
      url: 'https://example.test/55077-canvass.pdf',
      sha256: '0'.repeat(64),
      etag: null,
      lastModified: null,
      fetchedAt: '2026-11-15T12:00:00.000Z',
    };
    const unofficialBytes = Buffer.from(
      'Marquette County UNOFFICIAL Election Results\nSheriff\nCandidate One 500\n',
      'utf8',
    );
    await expect(
      wiCountyCanvassResults.parseStored?.(stored, new Uint8Array(unofficialBytes)),
    ).rejects.toThrow(/55077.*Marquette County/);
  });

  it('parses WEC EL-106 prose summary statements and never turns town rows into candidates', () => {
    const combinedDocument = [
      'Grant County Sheriff',
      'GRANT COUNTY',
      '2026 General Election',
      'Municipality Reporting Unit',
      'Town of SAMPLEVILLE Wards 1-2 237 0',
      'Town of OAKDALE Wards 1-3 412 6',
      'SUMMARY STATEMENT OF THE BOARD OF CANVASSERS',
      'The total number of votes cast Grant County Sheriff was 16,051',
      'for',
      'of which',
      'Jordan Sample received 15,885',
      'SCATTERING received 166',
      'The total number of votes cast Grant County Clerk of Circuit Court was 15,887',
      'for',
      'of which',
      'Morgan Example received 15,785',
      'SCATTERING received 102',
      'The total number of votes cast Grant County Coroner was 15,877',
      'for',
      'of which',
      'Casey Fictional received 15,764',
      'SCATTERING received 113',
    ];
    const parsed = parseWiCountyCanvassLines(combinedDocument, {
      county: 'Grant County',
      fips: '55043',
    });
    expect(parsed.status).toBe('ok');
    expect(parsed.official).toBe(true);
    expect(parsed.contests).toHaveLength(3);
    expect(parsed.contests.find((c) => c.officeKey === 'sheriff')?.candidates).toEqual([
      { name: 'Jordan Sample', partyText: null, votes: 15885, writeIn: false },
    ]);
    expect(
      parsed.contests.find((c) => c.officeKey === 'clerk-of-circuit-court')?.candidates,
    ).toEqual([{ name: 'Morgan Example', partyText: null, votes: 15785, writeIn: false }]);
    expect(parsed.contests.find((c) => c.officeKey === 'coroner')?.candidates).toEqual([
      { name: 'Casey Fictional', partyText: null, votes: 15764, writeIn: false },
    ]);
  });

  it('parses Buffalo-style horizontal town-column tables with arithmetic reconciliation', () => {
    const buffaloLines = [
      'Tabular Statement of Votes Cast',
      'Buffalo County, WI - November 3, 2026',
      'Official',
      'Election',
      'Results',
      'PARTY TW OF ALPHA TW OF BETA CITY OF GAMMA TOTALS PRECINCTS REPORTING',
      'Sheriff 1000',
      'Avery Sample Rep. 300 400 200 900 90.0% 0',
      'Write-in 5 10 5 20 2.0% 3',
      'Undervotes/Overvotes 20 30 30 80 8.0% 3',
      'Coroner 1000',
      'Taylor Example Rep. 280 390 210 880 88.0% 0',
      'Write-Ins 4 6 5 15 1.5% 3',
      'Undervotes 30 35 40 105 10.5% 3',
      'Clerk of Circuit Court 1000',
      'Quinn Fictional Rep. 290 405 195 890 89.0% 0',
      'Write-Ins 3 4 3 10 1.0% 3',
      'Undervotes 30 35 35 100 10.0% 3',
    ];
    const parsed = parseWiCountyCanvassLines(buffaloLines);
    expect(parsed.status).toBe('ok');
    expect(parsed.county).toBe('Buffalo County');
    expect(parsed.contests).toHaveLength(3);
    expect(parsed.contests.find((c) => c.officeKey === 'sheriff')).toMatchObject({
      candidates: [{ name: 'Avery Sample', partyText: 'Republican', votes: 900, writeIn: false }],
      writeInTotal: 20,
      printedTotalVotes: 920,
      computedTotalVotes: 920,
    });
    expect(parsed.contests.find((c) => c.officeKey === 'coroner')).toMatchObject({
      candidates: [{ name: 'Taylor Example', partyText: 'Republican', votes: 880, writeIn: false }],
      writeInTotal: 15,
      printedTotalVotes: 895,
      computedTotalVotes: 895,
    });
    expect(parsed.contests.find((c) => c.officeKey === 'clerk-of-circuit-court')).toMatchObject({
      candidates: [
        { name: 'Quinn Fictional', partyText: 'Republican', votes: 890, writeIn: false },
      ],
      writeInTotal: 10,
      printedTotalVotes: 900,
      computedTotalVotes: 900,
    });
  });

  it('preserves Menominee Sheriff 3-column vote totals without phone-regex corruption', () => {
    const menomineeLines = [
      'Official Results for Menominee County',
      'Keshena Neopit TOTAL',
      'Sheriff',
      'Riley Example 911 131 1042',
      'Clerk of Court',
      'Jamie Sample 852 133 985',
    ];
    const parsed = parseWiCountyCanvassLines(menomineeLines);
    expect(parsed.status).toBe('ok');
    expect(parsed.county).toBe('Menominee County');
    expect(parsed.contests).toHaveLength(2);
    expect(parsed.contests.find((c) => c.officeKey === 'sheriff')?.candidates).toEqual([
      { name: 'Riley Example', partyText: null, votes: 1042, writeIn: false },
    ]);
    expect(
      parsed.contests.find((c) => c.officeKey === 'clerk-of-circuit-court')?.candidates,
    ).toEqual([{ name: 'Jamie Sample', partyText: null, votes: 985, writeIn: false }]);
    expect(stripPiiFromText('Riley Example 911 131 1042')).toBe('Riley Example 911 131 1042');
    expect(stripPiiFromText('Riley Example 715-555-0199')).toBe('Riley Example');
  });

  it('accepts Board of Canvassers and post-canvass adjustment certificates while rejecting UNOFICIAL typos', () => {
    const mkeSummary = [
      '2026 General Election',
      'Overall Countywide Adjustments to Final Results',
      'Election Night Adjustments Totals',
      'GOVERNOR',
      'DEM Gov Candidate 271,129 14 271,143',
      'Canvass Adjustments - 2026 General Election',
      'DEM COUNTY SHERIFF (Democratic)',
      'DEM Robin Sample 283,568 12 283,580',
      'DEM COUNTY CLERK OF COURT',
      'DEM Drew Example 278,275 12 278,287',
      'Canvass Adjustments - 2026 General Election',
      'GOVERNOR',
      'DEM Gov Candidate 1 1',
      'MILWAUKEE COUNTY SHERIFF',
      'DEM Robin Sample 1 1',
    ];
    const mkeParsed = parseWiCountyCanvassLines(mkeSummary, {
      county: 'Milwaukee County',
      fips: '55079',
    });
    expect(mkeParsed.status).toBe('ok');
    expect(mkeParsed.official).toBe(true);
    expect(mkeParsed.contests).toHaveLength(2);
    expect(mkeParsed.contests.find((c) => c.officeKey === 'sheriff')?.candidates).toEqual([
      { name: 'Robin Sample', partyText: 'Democratic', votes: 283580, writeIn: false },
    ]);
    expect(
      mkeParsed.contests.find((c) => c.officeKey === 'clerk-of-circuit-court')?.candidates,
    ).toEqual([{ name: 'Drew Example', partyText: 'Democratic', votes: 278287, writeIn: false }]);

    const certificateText = [
      'Certificate of the County Board of Canvass',
      'We, the undersigned, do hereby certify that the foregoing is a true and correct statement of the votes.',
      'Kewaunee County Sheriff',
      'Pat Fictional (REP) 8,390',
    ].join('\n');
    expect(evaluateWiCanvassOfficialStatus(certificateText)).toMatchObject({
      official: true,
      accepted: true,
      reason: 'certified_board_of_canvassers',
    });

    const singleFTypo = [
      'DISCLAIMER: ELECTION RESULTS ARE UNOFICIAL UNTIL AFTER COUNTY BOARD OF CANVASS MEETS',
      'SHERIFF',
      'Pat Fictional 8,390',
    ].join('\n');
    expect(evaluateWiCanvassOfficialStatus(singleFTypo)).toMatchObject({
      official: false,
      accepted: false,
      reason: 'rejected_unofficial',
    });
  });

  it('uses OCR fallback lines for image-only scanned county PDFs and rejects quiet zero-contest files', async () => {
    // Minimal structurally valid 1-page blank PDF (0 text glyphs, simulating a scanned image PDF).
    const fakeBlankPdf = ENC.encode(
      [
        '%PDF-1.4',
        '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >> endobj',
        'xref',
        '0 4',
        '0000000000 65535 f ',
        '0000000009 00000 n ',
        '0000000058 00000 n ',
        '0000000115 00000 n ',
        'trailer << /Size 4 /Root 1 0 R >>',
        'startxref',
        '186',
        '%%EOF',
      ].join('\n'),
    );
    const ocrLines = [
      'SUMMARY STATEMENT OF THE BOARD OF CANVASSERS',
      'DUNN COUNTY, WISCONSIN',
      'Official Results - Certified on November 10, 2026',
      'SHERIFF',
      'Republican Dakota Example 14,200',
      'Scattering 80',
      'Total Votes Cast 14,280',
    ];
    const ocrParsed = await parseWiCountyCanvassDocument(fakeBlankPdf, {
      county: 'Dunn County',
      fips: '55033',
      format: 'pdf',
      ocrPdfLines: () => Promise.resolve(ocrLines),
    });
    expect(ocrParsed.status).toBe('ok');
    expect(ocrParsed.official).toBe(true);
    expect(ocrParsed.contests).toHaveLength(1);
    expect(ocrParsed.contests[0]?.candidates).toEqual([
      { name: 'Dakota Example', partyText: 'Republican', votes: 14200, writeIn: false },
    ]);

    // Turnout-only PDF with zero county officer contests must return no_contests and throw on parseStored/parse.
    const statsOnly = ENC.encode(
      [
        '3-Nov-26',
        'OFFICIAL RESULTS',
        'STATISTICS',
        'Shawano County',
        'Total Votes Cast = 17514',
      ].join('\n'),
    );
    const statsRes = await parseWiCountyCanvassDocument(statsOnly, {
      county: 'Shawano County',
      fips: '55115',
    });
    expect(statsRes.status).toBe('no_contests');
    expect(statsRes.reason).toBe('no_county_officer_contests_found');
    expect(statsRes.tallies).toEqual([]);

    const storedStats = makeStored(
      'https://www.co.shawano.wi.us/i/f/files/County%20Clerk/Summary%20Statement%20and%20Certification%2011-03-2026%20Shawano%20County%20for%20Web.pdf',
      'datasets/wi-county-canvass-20261103/2026-11-15/55115-canvass.pdf',
    );
    await expect(wiCountyCanvassResults.parseStored?.(storedStats, statsOnly)).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(wiCountyCanvassResults.parse(statsOnly, '2026-11-03')).rejects.toThrow(
      ResultsFormatError,
    );
    await expect(wiCountyCanvassResults.certifiedStored?.(storedStats, statsOnly)).resolves.toBe(
      false,
    );
  });

  it('updates Waupaca URL, registers all direct county hosts in data/sources.yaml, and resolves variant WI headings', async () => {
    const waupaca = WI_COUNTY_CANVASS_CATALOG.find((c) => c.fips === '55135');
    expect(waupaca?.directCanvassUrl).toContain('Certified%20Results%20-%20County%20.pdf');
    expect(waupaca?.indexPageUrl).toBe(
      'https://www.waupacacounty-wi.gov/departments/government_departments/county_clerk/past_election_results.php',
    );

    const sources = await loadSources();
    const resultsHosts = new Set(sourceHostRules(sources).resultsHosts);
    expect(resultsHosts.has('cms1files.revize.com')).toBe(true);
    for (const item of WI_COUNTY_CANVASS_CATALOG) {
      if (item.directCanvassUrl !== null) {
        const host = new URL(item.directCanvassUrl).hostname;
        expect(resultsHosts.has(host), `missing results host ${host} for ${item.county}`).toBe(
          true,
        );
      }
    }

    // Verify county-contained WI contest-map fallback places variant county headings even if
    // local-contests.yaml rules do not match.
    const units: UnitIndexEntry[] = [
      {
        key: 'census:177070',
        kind: 'county',
        name: 'Menominee County',
        folded: 'menominee county',
        countyGeoids: ['55078'],
        active: true,
      },
      {
        key: 'census:136511',
        kind: 'county',
        name: 'Portage County',
        folded: 'portage county',
        countyGeoids: ['55097'],
        active: true,
      },
    ];
    const parse: ParseContext = {
      state: 'WI',
      today: '2026-11-20',
      checkedAt: '2026-11-20T00:00:00Z',
      jurisdictions: [
        { key: 'state:WI', kind: 'state', name: 'Wisconsin', parentKey: null },
        { key: 'census:177070', kind: 'county', name: 'Menominee County', parentKey: null },
        { key: 'census:136511', kind: 'county', name: 'Portage County', parentKey: null },
      ],
      districts: [],
      offices: [
        {
          slug: 'wi-governor',
          title: 'Governor of Wisconsin',
          jurisdictionKey: 'state:WI',
          districtKey: 'state:WI',
          officeTypeId: 'governor',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wi-menominee-county-sheriff',
          title: 'Menominee County Sheriff',
          jurisdictionKey: 'census:177070',
          districtKey: 'tiger:county:55078',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'wi-portage-county-sheriff',
          title: 'Portage County Sheriff',
          jurisdictionKey: 'census:136511',
          districtKey: 'tiger:county:55097',
          officeTypeId: 'sheriff',
          seats: 1,
          placeholder: false,
        },
      ],
      elections: [],
      tracks: [],
      officeholders: [],
    };
    const emptyRulesInventory = { rules: [], units, offices: [] };
    const makeTally = (contestName: string, county: string): ContestTally => ({
      contestName,
      jurisdictionText: county,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election',
      magnitude: 1,
      candidates: [{ name: 'Jordan Sample', partyText: null, votes: 1000, writeIn: false }],
      writeInTotal: 0,
    });

    expect(
      resolveResultContest(
        'WI',
        makeTally('Office of Menominee Sheriff (4-Year Term)', 'Menominee County'),
        WI_CANVASS_ELECTION_DATE,
        'https://www.co.menominee.wi.us/canvass.pdf',
        parse,
        wiCountyCanvassResults,
        emptyRulesInventory,
      )?.officeSlug,
    ).toBe('wi-menominee-county-sheriff');

    // Statewide and cross-county contests MUST NOT resolve on a county-scoped source.
    expect(
      resolveResultContest(
        'WI',
        makeTally('Governor', 'Menominee County'),
        WI_CANVASS_ELECTION_DATE,
        'https://www.co.menominee.wi.us/canvass.pdf',
        parse,
        wiCountyCanvassResults,
        emptyRulesInventory,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'WI',
        makeTally('Portage County Sheriff', 'Menominee County'),
        WI_CANVASS_ELECTION_DATE,
        'https://www.co.menominee.wi.us/canvass.pdf',
        parse,
        wiCountyCanvassResults,
        emptyRulesInventory,
      ),
    ).toBeNull();
  });
});
