import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../filings/types.ts';
import { loadSources } from '../../lib/data-files.ts';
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
});
