import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { captureLogger } from '../../testing/capture-log.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import { scriptedRun } from '../dataset.fixtures.ts';
import {
  CO_OSA_CACHE_KEY,
  CO_OSA_EXEMPTIONS_KEY,
  CO_OSA_MAX_BATCH_SIZE,
  CO_OSA_SEARCH_URL,
  buildCoOsaSearchUrl,
  chunkBoardIds,
  detectCoOsaFormFiscalYear,
  extractCoOsaExemptionPages,
  extractCoOsaPdfPages,
  isAcceptedCoOsaFiscalYear,
  isAllowedCoOsaPdfUrl,
  isAllowedCoOsaPortalUrl,
  isCoOsaTownEligibleOn,
  isExcludedCountyRecreationDistrict,
  lastColoradoAprilMunicipalElection,
  matchCoOsaEntities,
  parseCoOsaEntityOptions,
  parseCoOsaSearchResultsHtml,
  parseCoOsaSubmissionDetailHtml,
  readCoOsaExemptions,
} from './co-osa-exemptions.ts';

describe('Colorado OSA audit exemption forms adapter', () => {
  it('batches up to 80 board IDs per request with percent-encoded brackets for 2025 and 2026 only', () => {
    const ids = Array.from({ length: 165 }, (_, i) => String(1000 + i));
    const chunks = chunkBoardIds([...ids, '1000', 'bad-id', '']);
    expect(chunks).toHaveLength(3);
    expect(chunks[0]).toHaveLength(CO_OSA_MAX_BATCH_SIZE);
    expect(chunks[1]).toHaveLength(CO_OSA_MAX_BATCH_SIZE);
    expect(chunks[2]).toHaveLength(5);

    const url2025 = buildCoOsaSearchUrl({ fiscalYear: 2025, localGovIds: chunks[0] ?? [] });
    expect(url2025).not.toBeNull();
    expect(url2025).toContain('q%5Bsub_type_eq%5D=0');
    expect(url2025).toContain('q%5Byear_eq%5D=2025');
    expect(url2025).toContain('q%5Blocal_gov_id_in%5D%5B%5D=1000');
    expect(url2025).toContain('q%5Blocal_gov_id_in%5D%5B%5D=1079');
    expect(url2025).not.toContain('[');
    expect(url2025).not.toContain(']');

    const url2026 = buildCoOsaSearchUrl({
      fiscalYear: 2026,
      localGovIds: ['2001', '2002'],
      page: 2,
    });
    expect(url2026).not.toBeNull();
    expect(url2026).toContain('q%5Byear_eq%5D=2026');
    expect(url2026).toContain('page=2');

    // Fiscal year 2024 and earlier are always refused.
    expect(isAcceptedCoOsaFiscalYear(2024)).toBe(false);
    expect(isAcceptedCoOsaFiscalYear(2023)).toBe(false);
    expect(isAcceptedCoOsaFiscalYear(2025)).toBe(true);
    expect(isAcceptedCoOsaFiscalYear(2026)).toBe(true);
    expect(buildCoOsaSearchUrl({ fiscalYear: 2024, localGovIds: ['1000'] })).toBeNull();
    expect(buildCoOsaSearchUrl({ fiscalYear: 2022 })).toBeNull();
  });

  it('enforces strict portal and S3 PDF URL allowlists', () => {
    expect(isAllowedCoOsaPortalUrl('https://apps.leg.co.gov/osa/lg/submissions/58669')).toBe(true);
    expect(isAllowedCoOsaPortalUrl('https://apps.leg.co.gov/other/path')).toBe(false);
    expect(isAllowedCoOsaPortalUrl('https://example.com/osa/lg/submissions/58669')).toBe(false);

    expect(
      isAllowedCoOsaPdfUrl(
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1983.00%20West%20Cheyenne%20Fire%20Protection%20District.pdf',
      ),
    ).toBe(true);
    expect(
      isAllowedCoOsaPdfUrl('https://s3.us-east-2.amazonaws.com/other-bucket/2025/file.pdf'),
    ).toBe(false);
    expect(isAllowedCoOsaPdfUrl('https://evil.example.org/file.pdf')).toBe(false);
  });

  it('parses portal entity options, matches unambiguously, and excludes county recreation districts', () => {
    const html = `
      <form>
        <select id="q_local_gov_id_eq" name="q[local_gov_id_eq]">
          <option value="">All Local Governments</option>
          <option value="101">West Cheyenne Fire Protection District</option>
          <option value="102">High Plains Metro. Dist. No. 3</option>
          <option value="103">West Kiowa Recreation District</option>
          <option value="104">Sheridan Lake-Brandon Recreation District</option>
          <option value="105">Ambiguous Water District</option>
          <option value="106">Ambiguous Water District</option>
          <option value="107">Town of Sawpit</option>
        </select>
      </form>
    `;

    const options = parseCoOsaEntityOptions(html);
    expect(options).toHaveLength(7);
    expect(isExcludedCountyRecreationDistrict('West Kiowa Recreation District')).toBe(true);
    expect(isExcludedCountyRecreationDistrict('Sheridan Lake-Brandon Recreation District')).toBe(
      true,
    );

    const matches = matchCoOsaEntities(options, [
      {
        source_key: 'census:101484',
        state: 'CO',
        kind: 'special_district',
        name: 'West Cheyenne Fire Protection District',
      },
      {
        source_key: 'census:123456',
        state: 'CO',
        kind: 'special_district',
        name: 'High Plains Metropolitan District 3',
      },
      {
        source_key: 'census:196156',
        state: 'CO',
        kind: 'special_district',
        name: 'West Kiowa Recreation District',
      },
      {
        source_key: 'census:196158',
        state: 'CO',
        kind: 'special_district',
        name: 'Sheridan Lake-Brandon Recreation District',
      },
      {
        source_key: 'census:999001',
        state: 'CO',
        kind: 'special_district',
        name: 'Ambiguous Water District',
      },
      {
        source_key: 'census:180001',
        state: 'CO',
        kind: 'city',
        name: 'Town of Sawpit',
      },
    ]);

    expect(matches.map((m) => [m.localGovId, m.unitKey, m.unitKind])).toEqual([
      ['101', 'census:101484', 'special_district'],
      ['102', 'census:123456', 'special_district'],
      ['107', 'census:180001', 'town'],
    ]);
  });

  it('parses search results HTML, refusing FY 2024, rejected rows, and full audits', () => {
    const html = `
      <table>
        <thead>
          <tr>
            <th>Local Government</th>
            <th>Fiscal Year</th>
            <th>Submission Type</th>
            <th>Status</th>
            <th>Received</th>
            <th>Submission</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>Ovid Fire Protection District</td>
            <td>2025</td>
            <td>Exemption</td>
            <td>Approved</td>
            <td>03/18/2026</td>
            <td><a href="/osa/lg/submissions/60101">View 60101</a></td>
          </tr>
          <tr>
            <td>Two Buttes Recreation District</td>
            <td>2024</td>
            <td>Exemption</td>
            <td>Approved</td>
            <td>03/10/2025</td>
            <td><a href="/osa/lg/submissions/50101">View 50101</a></td>
          </tr>
          <tr>
            <td>Flagler Rural Fire Protection District</td>
            <td>2025</td>
            <td>Exemption</td>
            <td>Rejected</td>
            <td>02/15/2026</td>
            <td><a href="/osa/lg/submissions/60102">View 60102</a></td>
          </tr>
          <tr>
            <td>Campo Park and Recreation District</td>
            <td>2025</td>
            <td>Audit</td>
            <td>Approved</td>
            <td>06/01/2026</td>
            <td><a href="/osa/lg/submissions/60103">View 60103</a></td>
          </tr>
          <tr>
            <td>Vona Fire Protection District</td>
            <td>2026</td>
            <td>Exemption</td>
            <td>Submitted</td>
            <td>11/20/2026</td>
            <td><a href="/osa/lg/submissions/70101">View 70101</a></td>
          </tr>
        </tbody>
      </table>
      <div class="pagination"><a rel="next" href="/osa/lg/submissions/search?page=2&amp;q%5Byear_eq%5D=2025">Next</a></div>
    `;

    const parsed = parseCoOsaSearchResultsHtml(html);
    expect(parsed.refusedFiscalYearCount).toBe(1);
    expect(parsed.skippedRejectedCount).toBe(1);
    expect(parsed.entries.map((e) => [e.submissionId, e.entityName, e.fiscalYear])).toEqual([
      ['60101', 'Ovid Fire Protection District', 2025],
      ['70101', 'Vona Fire Protection District', 2026],
    ]);
    expect(parsed.nextPageUrl).toBe(
      'https://apps.leg.co.gov/osa/lg/submissions/search?page=2&q%5Byear_eq%5D=2025',
    );
  });

  it('selects revised non-rejected PDF on submission detail page and refuses 2024 or rejected files', () => {
    const revisedHtml = `
      <div>
        <p>Local Government: Ovid Fire Protection District</p>
        <p>Fiscal Year: 2025</p>
        <p>Status: Approved</p>
        <p>Received: 03/18/2026</p>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1900.00%20Ovid%20Fire%20REJECTED.pdf">1900.00 Ovid Fire REJECTED.pdf</a>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1900.00%20Ovid%20Fire%20Board%20Minutes.pdf">Board Minutes.pdf</a>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1900.00%20Ovid%20Fire.pdf">1900.00 Ovid Fire.pdf</a>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1900.00%20Ovid%20Fire%20REVISED.pdf">1900.00 Ovid Fire REVISED.pdf</a>
      </div>
    `;

    const detail = parseCoOsaSubmissionDetailHtml(revisedHtml);
    expect(detail.refusedReason).toBeNull();
    expect(detail.fiscalYear).toBe(2025);
    expect(detail.filedDate).toBe('2026-03-18');
    expect(detail.pdfUrl).toBe(
      'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1900.00%20Ovid%20Fire%20REVISED.pdf',
    );

    const fy2024Detail = parseCoOsaSubmissionDetailHtml(`
      <div>
        <p>Fiscal Year: 2024</p>
        <p>Status: Approved</p>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2024/3400.00%20Old.pdf">2024 Form</a>
      </div>
    `);
    expect(fy2024Detail.pdfUrl).toBeNull();
    expect(fy2024Detail.refusedReason).toBe('refused_fiscal_year_2024');

    const fy2024PathOnly = parseCoOsaSubmissionDetailHtml(`
      <div>
        <p>Status: Approved</p>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2024/3400.00%20Old.pdf">Form PDF</a>
      </div>
    `);
    expect(fy2024PathOnly.pdfUrl).toBeNull();
    expect(fy2024PathOnly.refusedReason).toBe('refused_fiscal_year_2024');
  });

  it('extracts Governing Body Signatures, strips contact/preparer PII, handles vacancies, expired terms, and 2028 misprint hold', () => {
    const pages = [
      [
        'APPLICATION FOR EXEMPTION FROM AUDIT - SHORT FORM',
        'FOR THE YEAR ENDED DECEMBER 31, 2025',
        'Name of Government: Ovid Fire Protection District',
        'Contact Person: Pat Example  Email: pat@example.invalid  Phone: (970) 555-0199',
        'Mailing Address: 123 Main St, Ovid, CO 80744',
      ].join('\n'),
      [
        'PART 10 - PREPARER INFORMATION',
        'Name of Person Preparing Application: Morgan Auditor, CPA',
        'Firm Name: Front Range Accounting LLC',
        'Telephone: 303-555-0122  Email: cpa@example.invalid',
      ].join('\n'),
      [
        'PART 12 - GOVERNING BODY SIGNATURES',
        'Print the names of ALL members of current governing body below:',
        "1. Board member's name: Alice Miller, President   alice@example.invalid (970) 555-0101",
        'My term expires on: May 2027',
        'Signed: /s/ Alice Miller',
        "2. Board member's name: Robert Vance - Vice President",
        'My term expires on: 05/2029',
        'Signed: /s/ Robert Vance',
        "3. Board member's name: Clara Ortiz, Secretary/Treasurer",
        'My term expires on: May 2028',
        "4. Board member's name: David Brooks",
        'My term expires on: May 2025',
        "5. Board member's name: Vacant",
        'Dated: March 18, 2026',
      ].join('\n'),
    ];

    const res = extractCoOsaExemptionPages(pages, {
      entityName: 'Ovid Fire Protection District',
      fiscalYear: 2025,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1900.00%20Ovid.pdf',
      today: '2026-12-26',
    });

    expect(res.rejectedReason).toBeNull();
    expect(res.extractedFrom).toBe('signature_page');
    expect(res.detectedFiscalYear).toBe(2025);
    expect(res.asOfDate).toBe('2026-03-18');
    expect(res.vacantSlots).toBe(1);
    expect(res.droppedExpired).toBe(1);
    expect(res.droppedPiiCount).toBeGreaterThan(0);

    // David Brooks (term ended May 2025) dropped; Clara Ortiz (2028 misprint on Title 32 district) kept with termEnd null.
    expect(
      res.rows.map((r) => ({
        name: r.holder?.full,
        role: r.role,
        termEnd: r.termEnd,
      })),
    ).toEqual([
      { name: 'Alice Miller', role: 'President', termEnd: '2027-05' },
      { name: 'Robert Vance', role: 'Vice President', termEnd: '2029-05' },
      { name: 'Clara Ortiz', role: 'Secretary/Treasurer', termEnd: null },
    ]);

    const serialized = JSON.stringify(res.rows);
    expect(serialized).not.toContain('example.invalid');
    expect(serialized).not.toContain('555-');
    expect(serialized).not.toContain('123 Main');
    expect(serialized).not.toContain('Morgan Auditor');
    expect(serialized).not.toContain('Vacant');
  });

  it('refuses a fiscal year 2024 PDF even when submitted under a 2025 portal listing', () => {
    const fy2024Pages = [
      [
        'APPLICATION FOR EXEMPTION FROM AUDIT - SHORT FORM',
        'FOR THE YEAR ENDED DECEMBER 31, 2024',
        'Name of Government: Two Buttes Recreation District',
      ].join('\n'),
      [
        'PART 12 - GOVERNING BODY SIGNATURES',
        "1. Board member's name: Thomas Green",
        'My term expires on: May 2027',
        "2. Board member's name: Hannah Lane",
        'My term expires on: May 2027',
      ].join('\n'),
    ];

    expect(detectCoOsaFormFiscalYear(fy2024Pages)).toBe(2024);

    const res = extractCoOsaExemptionPages(fy2024Pages, {
      entityName: 'Two Buttes Recreation District',
      fiscalYear: 2025,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/3470.00%20Two%20Buttes.pdf',
      today: '2026-12-26',
    });

    expect(res.rejectedReason).toBe('refused_fiscal_year_2024');
    expect(res.detectedFiscalYear).toBe(2024);
    expect(res.rows).toHaveLength(0);
  });

  it('falls back to the attached board resolution when the Governing Body Signatures page is blank', () => {
    const pagesWithBlankSigAndResolution = [
      [
        'APPLICATION FOR EXEMPTION FROM AUDIT - SHORT FORM',
        'FOR THE YEAR ENDED DECEMBER 31, 2025',
        'Name of Government: West Cheyenne Fire Protection District',
      ].join('\n'),
      [
        'PART 12 - GOVERNING BODY SIGNATURES',
        'Print the names of ALL members of current governing body below:',
        "1. Board member's name:",
        'My term expires on:',
        "2. Board member's name:",
        'My term expires on:',
        "3. Board member's name:",
        'My term expires on:',
      ].join('\n'),
      [
        'RESOLUTION FOR EXEMPTION FROM AUDIT',
        'WHEREAS, the Board of Directors of West Cheyenne Fire Protection District wishes to claim exemption from the audit requirements of Section 29-1-603, C.R.S.;',
        'NOW, THEREFORE, BE IT RESOLVED by the Board of Directors of the West Cheyenne Fire Protection District:',
        'ADOPTED this 18th day of March, 2026.',
        'Printed Name\tTitle\tTerm Expires\tSignature',
        'Samuel Carter\tPresident\tMay 2027\t/s/ Samuel Carter',
        'Evelyn Grant\tVice President\tMay 2029\t/s/ Evelyn Grant',
        'Arthur Hayes\tSecretary/Treasurer\tMay 2027\t/s/ Arthur Hayes',
        'Nora Bennett\tDirector\tMay 2029\t/s/ Nora Bennett',
        'Owen Foster\tDirector\tMay 2027\t/s/ Owen Foster',
        'Preparer: Dana Accountant, CPA\t303-555-0190\tdana@example.invalid',
      ].join('\n'),
    ];

    const res = extractCoOsaExemptionPages(pagesWithBlankSigAndResolution, {
      entityName: 'West Cheyenne Fire Protection District',
      fiscalYear: 2025,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1983.00%20West%20Cheyenne.pdf',
      today: '2026-12-26',
    });

    expect(res.rejectedReason).toBeNull();
    expect(res.extractedFrom).toBe('resolution');
    expect(res.asOfDate).toBe('2026-03-18');
    expect(res.rows).toHaveLength(5);
    expect(res.rows.map((r) => [r.holder?.full, r.role, r.termEnd, r.bodySize])).toEqual([
      ['Samuel Carter', 'President', '2027-05', 5],
      ['Evelyn Grant', 'Vice President', '2029-05', 5],
      ['Arthur Hayes', 'Secretary/Treasurer', '2027-05', 5],
      ['Nora Bennett', 'Director', '2029-05', 5],
      ['Owen Foster', 'Director', '2027-05', 5],
    ]);

    const serialized = JSON.stringify(res.rows);
    expect(serialized).not.toContain('Dana Accountant');
    expect(serialized).not.toContain('dana@example.invalid');
    expect(serialized).not.toContain('555-0190');
  });

  it('reads role-labeled board resolutions when the name page is blank and excludes non-board staff', () => {
    const pages = [
      'APPLICATION FOR EXEMPTION FROM AUDIT\nFOR THE YEAR ENDED DECEMBER 31, 2026',
      "GOVERNING BODY SIGNATURES\n1. Board member's name:\n2. Board member's name:",
      [
        'RESOLUTION/ORDINANCE FOR EXEMPTION FROM AUDIT',
        'BE IT RESOLVED by the Board of Trustees of the Town of Sawpit.',
        'Approved this 10th day of June, 2026.',
        'Mayor: Grace Holloway - May 2028',
        'Trustee: Martin Reed - May 2028',
        'Trustee: Paula Kim - May 2030',
        'Notary Public: Frank Notary',
        'District Manager: Kelly Manager',
      ].join('\n'),
    ];

    const res = extractCoOsaExemptionPages(pages, {
      entityName: 'Town of Sawpit',
      unitKind: 'town',
      fiscalYear: 2026,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2026/0500.00%20Sawpit.pdf',
      today: '2026-12-26',
    });

    expect(res.extractedFrom).toBe('resolution');
    expect(res.rows.map((r) => [r.holder?.full, r.role, r.termEnd, r.officeTitle])).toEqual([
      ['Grace Holloway', 'Mayor', '2028-05', 'Board of Trustees'],
      ['Martin Reed', 'Trustee', '2028-05', 'Board of Trustees'],
      ['Paula Kim', 'Trustee', '2030-05', 'Board of Trustees'],
    ]);
    expect(JSON.stringify(res.rows)).not.toContain('Frank Notary');
    expect(JSON.stringify(res.rows)).not.toContain('Kelly Manager');
  });

  it('end-to-end batches 85 boards into 2 requests per year (2025 & 2026), refuses 2024, prefers 2026, and reads resolutions', async () => {
    const requestedUrls: string[] = [];
    const boardIds = Array.from({ length: 85 }, (_, i) => String(2000 + i));

    const searchHtml2025Batch1 = `
      <table>
        <thead>
          <tr><th>Local Government</th><th>Fiscal Year</th><th>Submission Type</th><th>Status</th><th>Received</th><th>Link</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Ovid Fire Protection District</td>
            <td>2025</td>
            <td>Exemption</td>
            <td>Approved</td>
            <td>03/15/2026</td>
            <td><a href="/osa/lg/submissions/80001">View</a></td>
          </tr>
          <tr>
            <td>Two Buttes Recreation District</td>
            <td>2024</td>
            <td>Exemption</td>
            <td>Approved</td>
            <td>03/10/2025</td>
            <td><a href="/osa/lg/submissions/70001">View</a></td>
          </tr>
          <tr>
            <td>West Cheyenne Fire Protection District</td>
            <td>2025</td>
            <td>Exemption</td>
            <td>Approved</td>
            <td>03/18/2026</td>
            <td><a href="/osa/lg/submissions/80002">View</a></td>
          </tr>
        </tbody>
      </table>
    `;

    const searchHtml2026Batch1 = `
      <table>
        <thead>
          <tr><th>Local Government</th><th>Fiscal Year</th><th>Submission Type</th><th>Status</th><th>Received</th><th>Link</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Ovid Fire Protection District</td>
            <td>2026</td>
            <td>Exemption</td>
            <td>Submitted</td>
            <td>11/25/2026</td>
            <td><a href="/osa/lg/submissions/90001">View</a></td>
          </tr>
        </tbody>
      </table>
    `;

    const emptySearchHtml = '<table><tbody></tbody></table>';

    const detail90001 = `
      <div>
        <p>Fiscal Year: 2026</p>
        <p>Status: Submitted</p>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2026/1900.00%20Ovid%202026.pdf">PDF</a>
      </div>
    `;

    const detail80002 = `
      <div>
        <p>Fiscal Year: 2025</p>
        <p>Status: Approved</p>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1983.00%20West%20Cheyenne.pdf">PDF</a>
      </div>
    `;

    const { ctx } = scriptedRun((url) => {
      requestedUrls.push(url);
      if (url.startsWith(`${CO_OSA_SEARCH_URL}?`)) {
        if (url.includes('q%5Byear_eq%5D=2025') && url.includes('2000')) {
          return { kind: 'body', contentType: 'text/html', body: searchHtml2025Batch1 };
        }
        if (url.includes('q%5Byear_eq%5D=2026') && url.includes('2000')) {
          return { kind: 'body', contentType: 'text/html', body: searchHtml2026Batch1 };
        }
        return { kind: 'body', contentType: 'text/html', body: emptySearchHtml };
      }
      if (url === 'https://apps.leg.co.gov/osa/lg/submissions/90001') {
        return { kind: 'body', contentType: 'text/html', body: detail90001 };
      }
      if (url === 'https://apps.leg.co.gov/osa/lg/submissions/80002') {
        return { kind: 'body', contentType: 'text/html', body: detail80002 };
      }
      if (url.endsWith('Ovid%202026.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'OVID_2026' };
      }
      if (url.endsWith('West%20Cheyenne.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'WEST_CHEYENNE_2025' };
      }
      return undefined;
    }, new Date('2026-12-26T15:00:00Z'));

    const read = await readCoOsaExemptions(ctx, {
      localGovIds: boardIds,
      fiscalYears: [2024, 2025, 2026],
      extractPages: (bytes) => {
        const marker = Buffer.from(bytes).toString('utf8');
        if (marker === 'OVID_2026') {
          return Promise.resolve([
            'APPLICATION FOR EXEMPTION FROM AUDIT\nFOR THE YEAR ENDED DECEMBER 31, 2026',
            [
              'GOVERNING BODY SIGNATURES',
              "1. Board member's name: Alice Miller, President",
              'My term expires on: May 2029',
              "2. Board member's name: Robert Vance, Director",
              'My term expires on: May 2027',
            ].join('\n'),
          ]);
        }
        return Promise.resolve([
          'APPLICATION FOR EXEMPTION FROM AUDIT\nFOR THE YEAR ENDED DECEMBER 31, 2025',
          "GOVERNING BODY SIGNATURES\n1. Board member's name:\n2. Board member's name:",
          [
            'RESOLUTION FOR EXEMPTION FROM AUDIT',
            'BE IT RESOLVED by the Board of Directors of West Cheyenne Fire Protection District.',
            'Printed Name\tTitle\tTerm Expires',
            'Samuel Carter\tPresident\tMay 2027',
            'Evelyn Grant\tDirector\tMay 2029',
          ].join('\n'),
        ]);
      },
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(CO_OSA_EXEMPTIONS_KEY);
    // 85 boards = 2 batches (80 + 5) * 2 accepted years (2025 & 2026) = 4 search calls; zero 2024 calls!
    const searchCalls = requestedUrls.filter((u) => u.startsWith(`${CO_OSA_SEARCH_URL}?`));
    expect(searchCalls).toHaveLength(4);
    expect(searchCalls.every((u) => !u.includes('q%5Byear_eq%5D=2024'))).toBe(true);

    // Ovid 2025 submission (80001) superseded by Ovid 2026 submission (90001); 70001 (FY 2024) refused.
    expect(requestedUrls).not.toContain('https://apps.leg.co.gov/osa/lg/submissions/80001');
    expect(requestedUrls).not.toContain('https://apps.leg.co.gov/osa/lg/submissions/70001');
    expect(read.counts.documents).toBe(2);
    expect(read.rows.map((r) => [r.unit.name, r.holder?.full, r.role, r.termEnd])).toEqual([
      ['Ovid Fire Protection District', 'Alice Miller', 'President', '2029-05'],
      ['Ovid Fire Protection District', 'Robert Vance', 'Director', '2027-05'],
      ['West Cheyenne Fire Protection District', 'Samuel Carter', 'President', '2027-05'],
      ['West Cheyenne Fire Protection District', 'Evelyn Grant', 'Director', '2029-05'],
    ]);
  });

  it('resolves CO units from the portal select dropdown and makes zero requests when only FY 2024 is requested', async () => {
    const requestedUrls: string[] = [];
    const landingHtml = `
      <select name="q[local_gov_id_eq]">
        <option value="">All</option>
        <option value="501">Flagler Rural Fire Protection District</option>
        <option value="502">West Kiowa Recreation District</option>
      </select>
    `;
    const searchHtml = `
      <table>
        <thead>
          <tr><th>Local Government</th><th>Fiscal Year</th><th>Submission Type</th><th>Status</th><th>Submission</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Flagler Rural Fire Protection District</td>
            <td>2025</td>
            <td>Exemption</td>
            <td>Approved</td>
            <td><a href="/osa/lg/submissions/81001">View</a></td>
          </tr>
        </tbody>
      </table>
    `;
    const detailHtml = `
      <div>
        <p>Fiscal Year: 2025</p>
        <p>Status: Approved</p>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/1782.00%20Flagler.pdf">PDF</a>
      </div>
    `;

    const { ctx } = scriptedRun((url) => {
      requestedUrls.push(url);
      if (url === CO_OSA_SEARCH_URL) {
        return { kind: 'body', contentType: 'text/html', body: landingHtml };
      }
      if (url.includes('q%5Byear_eq%5D=2025') && url.includes('q%5Blocal_gov_id_in%5D%5B%5D=501')) {
        return { kind: 'body', contentType: 'text/html', body: searchHtml };
      }
      if (url.includes('q%5Byear_eq%5D=2026')) {
        return { kind: 'body', contentType: 'text/html', body: '<table><tbody></tbody></table>' };
      }
      if (url === 'https://apps.leg.co.gov/osa/lg/submissions/81001') {
        return { kind: 'body', contentType: 'text/html', body: detailHtml };
      }
      if (url.endsWith('Flagler.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: 'FLAGLER_2025' };
      }
      return undefined;
    }, new Date('2026-12-26T15:00:00Z'));

    const refusedOnly = await readCoOsaExemptions(ctx, { fiscalYears: [2024] });
    expect(refusedOnly.kind).toBe('ok');
    if (refusedOnly.kind === 'ok') {
      expect(refusedOnly.rows).toHaveLength(0);
    }
    expect(requestedUrls).toHaveLength(0);

    const read = await readCoOsaExemptions(ctx, {
      units: [
        {
          source_key: 'census:143817',
          state: 'CO',
          kind: 'special_district',
          name: 'Flagler Rural Fire Protection District',
        },
        {
          source_key: 'census:196156',
          state: 'CO',
          kind: 'special_district',
          name: 'West Kiowa Recreation District',
        },
      ],
      extractPages: () =>
        Promise.resolve([
          'FOR THE YEAR ENDED DECEMBER 31, 2025',
          [
            'GOVERNING BODY SIGNATURES',
            "1. Board member's name: Daniel Clark, President",
            'My term expires on: May 2027',
          ].join('\n'),
        ]),
    });

    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.rows.map((r) => [r.unit.name, r.holder?.full, r.role])).toEqual([
      ['Flagler Rural Fire Protection District', 'Daniel Clark', 'President'],
    ]);
    // County recreation district 502 was excluded from the batched query.
    expect(requestedUrls.some((u) => u.includes('502'))).toBe(false);
  });

  it('parses the saved live OSA div.submission-item search page and pagination link', async () => {
    const fixturePath = join(import.meta.dirname, '__fixtures__/co-osa-search-2025.html');
    const { bytes } = await readSavedSample(fixturePath);
    const html = Buffer.from(bytes).toString('utf8');
    const parsed = parseCoOsaSearchResultsHtml(html);

    expect(parsed.entries).toHaveLength(25);
    expect(parsed.refusedFiscalYearCount).toBe(0);
    expect(parsed.entries[0]).toMatchObject({
      submissionId: '50119',
      submissionUrl: 'https://apps.leg.co.gov/osa/lg/submissions/50119',
      entityName: 'Sedgwick County Conservation District',
      fiscalYear: 2025,
    });
    expect(parsed.nextPageUrl).toBe(
      'https://apps.leg.co.gov/osa/lg/submissions/search?page=2&q%5Bsub_type_eq%5D=0&q%5Byear_eq%5D=2025',
    );
  });

  it('parses live submission detail HTML with strong labels and unencoded spaces in S3 PDF hrefs', () => {
    const html = `
      <div class="submission-wrapper">
        <h4>2025 Exemption submission for Pine Creek Sanitation District #2246.00</h4>
        <p><strong>Submission Type</strong> Exemption</p>
        <p><strong>Submission Year</strong> 2025</p>
        <p><strong>Submission Status</strong> Processed</p>
        <p><strong>Local Government</strong> <a href="https://apps.leg.co.gov/osa/lg/local_govs/1679">Pine Creek Sanitation District #2246.00</a></p>
        <div class="file-attachment">
          <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/2246.00 Pine Creek Sanitation District.pdf">Download</a>
        </div>
      </div>
    `;
    const detail = parseCoOsaSubmissionDetailHtml(html);
    expect(detail).toMatchObject({
      entityName: 'Pine Creek Sanitation District',
      fiscalYear: 2025,
      status: 'Processed',
      refusedReason: null,
      pdfUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/2246.00%20Pine%20Creek%20Sanitation%20District.pdf',
    });
  });

  it('reads standalone board member names printed above tab-separated My term expires on lines', () => {
    const pages = [
      'Application for Exemption From Audit\nFor the year ended December 31, 2025\nName of government\tPine Creek Sanitation District',
      [
        'Print or type the names of all members of current governing body below.',
        'A majority of the members of the governing body must sign below.',
        'Alice Example',
        'My term expires on\tMay 2027',
        'I attest that I am a duly elected or appointed board\tSignature\tDate',
        'member, and that I have personally reviewed and',
        'approved this application for exemption from audit.',
        'Bob Fixture',
        'My term expires on\t2029',
        'I attest that I am a duly elected or appointed board\tSignature\tDate',
        'member, and that I have personally reviewed and',
        'approved this application for exemption from audit.',
        'Carol Sample',
        'My term expires on\tMay 2027',
        'I attest that I am a duly elected or appointed board\tSignature\tDate',
        'member, and that I have personally reviewed and',
        'approved this application for exemption from audit.',
        'My term expires on',
        'I attest that I am a duly elected or appointed board\tSignature\tDate',
        'Part 10: Governing Body Approval\tPage 16 of 16',
      ].join('\n'),
    ];

    const res = extractCoOsaExemptionPages(pages, {
      entityName: 'Pine Creek Sanitation District',
      fiscalYear: 2025,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/2246.00%20Pine%20Creek.pdf',
      today: '2026-12-28',
    });

    expect(res.rejectedReason).toBeNull();
    expect(res.extractedFrom).toBe('signature_page');
    expect(res.vacantSlots).toBe(0);
    expect(res.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Alice Example', '2027-05'],
      ['Bob Fixture', '2029'],
      ['Carol Sample', '2027-05'],
    ]);
  });

  it('invokes the OCR fallback when embedded PDF text has no signature or resolution page', async () => {
    let ocrCalled = false;
    const pages = await extractCoOsaPdfPages(new Uint8Array(Buffer.from('not-a-pdf')), () => {
      ocrCalled = true;
      return Promise.resolve([
        'For the year ended December 31, 2025',
        'Print or type the names of all members of current governing body below.\nAlice Example\nMy term expires on May 2027',
      ]);
    });
    expect(ocrCalled).toBe(true);
    expect(pages).toHaveLength(2);
    const extracted = extractCoOsaExemptionPages(pages, {
      entityName: 'Pine Creek Sanitation District',
      fiscalYear: 2025,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/2246.00%20Pine%20Creek.pdf',
      today: '2026-12-28',
    });
    expect(extracted.rows.map((r) => [r.holder?.full, r.termEnd])).toEqual([
      ['Alice Example', '2027-05'],
    ]);
  });

  it('logs a warning alarm when search succeeds with zero forms', async () => {
    const captured = captureLogger();
    const { ctx } = scriptedRun(
      () => ({
        kind: 'body',
        contentType: 'text/html',
        body: '<div class="submissions-list"></div>',
      }),
      new Date('2026-12-28T15:00:00Z'),
    );
    const read = await readCoOsaExemptions(
      { ...ctx, log: captured.log },
      { localGovIds: ['1679'], fiscalYears: [2025] },
    );
    expect(read.kind).toBe('ok');
    expect(captured.lines.map((l) => l.raw).join('\n')).toContain('co_osa_exemptions.zero_forms');
  });

  it('refuses Colorado town forms signed before the last April municipal election and defers non-allowlisted towns until after 31 March 2027', () => {
    expect(lastColoradoAprilMunicipalElection('2026-12-29')).toBe('2026-04-07');
    expect(lastColoradoAprilMunicipalElection('2026-04-06')).toBe('2024-04-02');
    expect(lastColoradoAprilMunicipalElection('2027-04-01')).toBe('2026-04-07');

    expect(isCoOsaTownEligibleOn('Town of Starkville', '2026-12-29')).toBe(true);
    expect(isCoOsaTownEligibleOn('Town of Sawpit', '2026-12-29')).toBe(true);
    expect(isCoOsaTownEligibleOn('Town of Cedarville', '2026-12-29')).toBe(false);
    expect(isCoOsaTownEligibleOn('Town of Cedarville', '2027-04-01')).toBe(true);

    const matched = matchCoOsaEntities(
      [
        { localGovId: '101', name: 'Town of Starkville' },
        { localGovId: '102', name: 'Town of Sawpit' },
        { localGovId: '103', name: 'Town of Cedarville' },
        { localGovId: '104', name: 'Pine Creek Fire Protection District' },
      ],
      [
        { source_key: 'co-starkville', state: 'CO', kind: 'city', name: 'Town of Starkville' },
        { source_key: 'co-sawpit', state: 'CO', kind: 'city', name: 'Town of Sawpit' },
        { source_key: 'co-cedarville', state: 'CO', kind: 'city', name: 'Town of Cedarville' },
        {
          source_key: 'co-pine-creek',
          state: 'CO',
          kind: 'special_district',
          name: 'Pine Creek Fire Protection District',
        },
      ],
      '2026-12-29',
    );
    expect(matched.map((m) => m.localGovId).sort()).toEqual(['101', '102', '104']);

    // Town form signed March 20, 2026 (before April 7, 2026 municipal election) is refused even for Starkville.
    const preAprilTownPages = [
      'APPLICATION FOR EXEMPTION FROM AUDIT\nFOR THE YEAR ENDED DECEMBER 31, 2025',
      [
        'GOVERNING BODY SIGNATURES',
        'Approved this 20th day of March, 2026.',
        "1. Board member's name: Jordan Mercer, Mayor",
        "2. Board member's name: Morgan Brooks, Trustee",
      ].join('\n'),
    ];
    const refusedPreApril = extractCoOsaExemptionPages(preAprilTownPages, {
      entityName: 'Town of Starkville',
      unitKind: 'town',
      fiscalYear: 2025,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2025/starkville.pdf',
      today: '2026-12-29',
    });
    expect(refusedPreApril.rows).toHaveLength(0);
    expect(refusedPreApril.rejectedReason).toBe('town_signed_before_april_election');

    // Non-allowlisted town is deferred before 1 April 2027, then accepted after 31 March 2027 if signed post-election.
    const postAprilTownPages = [
      'APPLICATION FOR EXEMPTION FROM AUDIT\nFOR THE YEAR ENDED DECEMBER 31, 2026',
      [
        'GOVERNING BODY SIGNATURES',
        'Approved this 15th day of June, 2026.',
        "1. Board member's name: Taylor Brooks, Mayor",
        'My term expires on: April 2028',
      ].join('\n'),
    ];
    const deferred = extractCoOsaExemptionPages(postAprilTownPages, {
      entityName: 'Town of Cedarville',
      unitKind: 'town',
      fiscalYear: 2026,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2026/cedarville.pdf',
      today: '2026-12-29',
    });
    expect(deferred.rows).toHaveLength(0);
    expect(deferred.rejectedReason).toBe('town_deferred_until_april_2027');

    const unlocked = extractCoOsaExemptionPages(postAprilTownPages, {
      entityName: 'Town of Cedarville',
      unitKind: 'town',
      fiscalYear: 2026,
      sourceUrl:
        'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2026/cedarville.pdf',
      today: '2027-04-01',
    });
    expect(unlocked.rejectedReason).toBeNull();
    expect(unlocked.rows.map((r) => r.holder?.full)).toEqual(['Taylor Brooks']);
  });

  it('caches parsed forms per URL + SHA-256, streams PDFs transiently, and respects weekly cadence', async () => {
    const searchHtml = `
      <div class="submission-item">
        <div class="submission-title"><a href="/osa/lg/submissions/99100">Exemption for Clear Creek Fire Protection District</a></div>
        <div class="submission-lg">Clear Creek Fire Protection District</div>
        <div>Year: 2026 | Received: 11/10/2026</div>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2026/clear-creek.pdf">PDF</a>
      </div>
    `;
    const pdfPayload = 'CLEAR_CREEK_BYTES_V1';
    let parseCalls = 0;

    const { bucket, fetcher, ctx } = scriptedRun((url) => {
      if (url.startsWith(`${CO_OSA_SEARCH_URL}?`)) {
        return { kind: 'body', contentType: 'text/html', body: searchHtml };
      }
      if (url.endsWith('clear-creek.pdf')) {
        return { kind: 'body', contentType: 'application/pdf', body: pdfPayload };
      }
      return undefined;
    }, new Date('2026-12-26T15:00:00Z'));

    const extractPages = (): Promise<readonly string[]> => {
      parseCalls += 1;
      return Promise.resolve([
        'APPLICATION FOR EXEMPTION FROM AUDIT\nFOR THE YEAR ENDED DECEMBER 31, 2026',
        [
          'GOVERNING BODY SIGNATURES',
          "1. Board member's name: Arthur Vance, President",
          'My term expires on: May 2029',
        ].join('\n'),
      ]);
    };

    const first = await readCoOsaExemptions(ctx, {
      localGovIds: ['3001'],
      fiscalYears: [2026],
      extractPages,
    });
    expect(first.kind).toBe('ok');
    expect(parseCalls).toBe(1);
    // Raw PDF was streamed with transientStream: true, never stored in bucket cache/raw.
    const pdfStreamReq = fetcher.requests.find((r) => r.url.endsWith('clear-creek.pdf'));
    expect(pdfStreamReq?.mode).toBe('stream');
    expect(pdfStreamReq?.req.transientStream).toBe(true);
    expect(await bucket.getBytes(CO_OSA_CACHE_KEY)).not.toBeNull();

    // Second run 2 days later (within weekly cadence): zero network requests and zero PDF parses.
    const reqCountBeforeWeekly = fetcher.requests.length;
    const ctxDay2 = { ...ctx, today: '2026-12-28', now: new Date('2026-12-28T15:00:00Z') };
    const second = await readCoOsaExemptions(ctxDay2, {
      localGovIds: ['3001'],
      fiscalYears: [2026],
      extractPages,
    });
    expect(second.kind).toBe('ok');
    if (second.kind === 'ok') {
      expect(second.rows.map((r) => r.holder?.full)).toEqual(['Arthur Vance']);
    }
    expect(fetcher.requests.length).toBe(reqCountBeforeWeekly);
    expect(parseCalls).toBe(1);

    // Third run 8 days later (weekly refresh due): skips downloading the already-cached PDF entirely!
    const pdfReqsBeforeDay8 = fetcher.requests.filter((r) =>
      r.url.endsWith('clear-creek.pdf'),
    ).length;
    const ctxDay8 = { ...ctx, today: '2027-01-03', now: new Date('2027-01-03T15:00:00Z') };
    const third = await readCoOsaExemptions(ctxDay8, {
      localGovIds: ['3001'],
      fiscalYears: [2026],
      extractPages,
    });
    expect(third.kind).toBe('ok');
    if (third.kind === 'ok') {
      expect(third.rows.map((r) => r.holder?.full)).toEqual(['Arthur Vance']);
    }
    expect(fetcher.requests.filter((r) => r.url.endsWith('clear-creek.pdf')).length).toBe(
      pdfReqsBeforeDay8,
    );
    expect(parseCalls).toBe(1);
  });

  it('skips already-stored form numbers without fetching and checkpoints cleanly when the time budget expires', async () => {
    const searchHtml = `
      <div class="submission-item">
        <div class="submission-title"><a href="/osa/lg/submissions/10001">Exemption for Alpha Fire District</a></div>
        <div class="submission-lg">Alpha Fire District</div>
        <div>Year: 2026 | Received: 11/10/2026</div>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2026/alpha.pdf">PDF</a>
      </div>
      <div class="submission-item">
        <div class="submission-title"><a href="/osa/lg/submissions/10002">Exemption for Beta Fire District</a></div>
        <div class="submission-lg">Beta Fire District</div>
        <div>Year: 2026 | Received: 11/10/2026</div>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/published_exemptions/2026/beta.pdf">PDF</a>
      </div>
    `;
    const fetchedPdfs: string[] = [];
    let fakeNow = 0;

    const { fetcher, ctx } = scriptedRun((url) => {
      if (url.startsWith(`${CO_OSA_SEARCH_URL}?`)) {
        return { kind: 'body', contentType: 'text/html', body: searchHtml };
      }
      if (url.endsWith('alpha.pdf')) {
        fetchedPdfs.push('alpha');
        fakeNow += 2000; // Exceeds 1000ms budget after processing first uncached form.
        return { kind: 'body', contentType: 'application/pdf', body: 'ALPHA_PDF' };
      }
      if (url.endsWith('beta.pdf')) {
        fetchedPdfs.push('beta');
        return { kind: 'body', contentType: 'application/pdf', body: 'BETA_PDF' };
      }
      return undefined;
    }, new Date('2026-12-30T03:00:00Z'));

    const extractPages = (bytes: Uint8Array): Promise<readonly string[]> => {
      const label = Buffer.from(bytes).toString('utf8').includes('ALPHA')
        ? 'Jordan Alpha'
        : 'Casey Beta';
      return Promise.resolve([
        'APPLICATION FOR EXEMPTION FROM AUDIT\nFOR THE YEAR ENDED DECEMBER 31, 2026',
        [
          'GOVERNING BODY SIGNATURES',
          `1. Board member's name: ${label}, President`,
          'My term expires on: May 2029',
        ].join('\n'),
      ]);
    };

    // First run: processes alpha, then hits time budget before downloading beta and checkpoints.
    const captured = captureLogger();
    const first = await readCoOsaExemptions(
      { ...ctx, log: captured.log },
      {
        localGovIds: ['4001'],
        fiscalYears: [2026],
        timeBudgetMs: 1000,
        clock: () => fakeNow,
        extractPages,
      },
    );
    expect(first.kind).toBe('ok');
    expect(fetchedPdfs).toEqual(['alpha']);
    if (first.kind === 'ok') {
      expect(first.rows.map((r) => r.holder?.full)).toEqual(['Jordan Alpha']);
    }
    expect(
      captured.lines.some(
        (line) => line.parsed['event'] === 'co_osa_exemptions.time_budget_reached',
      ),
    ).toBe(true);

    // Second run: skips alpha completely (zero PDF download) and reads only beta from checkpoint.
    fakeNow = 0;
    const reqsBeforeSecond = fetcher.requests.filter((r) => r.url.endsWith('alpha.pdf')).length;
    const second = await readCoOsaExemptions(ctx, {
      localGovIds: ['4001'],
      fiscalYears: [2026],
      timeBudgetMs: 60_000,
      clock: () => fakeNow,
      extractPages,
    });
    expect(second.kind).toBe('ok');
    expect(fetcher.requests.filter((r) => r.url.endsWith('alpha.pdf')).length).toBe(
      reqsBeforeSecond,
    );
    expect(fetchedPdfs).toEqual(['alpha', 'beta']);
    if (second.kind === 'ok') {
      expect(second.rows.map((r) => r.holder?.full).sort()).toEqual(['Casey Beta', 'Jordan Alpha']);
    }
  });
});
