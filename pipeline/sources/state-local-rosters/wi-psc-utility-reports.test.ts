import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  SOURCE_IDS,
  WI_PSC_QUERY_URL,
  WI_PSC_UTILITY_REPORTS,
  WI_SPRING_CHANGEOVER_FLOOR,
  normalizeWiPlaceMatch,
  normalizeWiPscExecutiveTitle,
  parseWiPscUtilityIndex,
  parseWiPscUtilityReport,
  readWiPscUtilityReports,
} from './wi-psc-utility-reports.ts';
import { rowCarriesContact } from './types.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return doc.save();
}

describe('wi-psc-utility-reports', () => {
  it('distinguishes look-alike places (Genoa vs Genoa City), village vs city vs town, and excludes sanitary districts', () => {
    expect(SOURCE_IDS).toEqual(['wi-psc-utility-reports']);
    expect(WI_PSC_UTILITY_REPORTS.key).toBe('wi-psc-utility-reports');
    expect(WI_PSC_QUERY_URL).toBe('https://apps.psc.wi.gov/ARS/WEGSqueries/default.aspx');
    expect(WI_SPRING_CHANGEOVER_FLOOR).toBe('2026-04-21');

    const genoaVillage = normalizeWiPlaceMatch('Village of Genoa Water Utility', 'Vernon');
    const genoaCityVillage = normalizeWiPlaceMatch(
      'Village of Genoa City Municipal Water Utility',
      'Walworth',
    );
    expect(genoaVillage).toEqual({
      name: 'Genoa',
      kind: 'village',
      county: 'Vernon',
      canonicalKey: 'wi|vernon|village|genoa',
    });
    expect(genoaCityVillage).toEqual({
      name: 'Genoa City',
      kind: 'village',
      county: 'Walworth',
      canonicalKey: 'wi|walworth|village|genoa city',
    });
    expect(genoaVillage?.canonicalKey).not.toBe(genoaCityVillage?.canonicalKey);

    expect(normalizeWiPlaceMatch('City of Fennimore Water and Electric Utility', 'Grant')).toEqual({
      name: 'Fennimore',
      kind: 'city',
      county: 'Grant',
      canonicalKey: 'wi|grant|city|fennimore',
    });

    // Sanitary districts, towns, private utilities, and missing county are strictly rejected.
    expect(normalizeWiPlaceMatch('Pewaukee Sanitary District No. 1', 'Waukesha')).toBeNull();
    expect(normalizeWiPlaceMatch('Town of Madison Water Utility', 'Dane')).toBeNull();
    expect(normalizeWiPlaceMatch('Northern States Power Company', 'Eau Claire')).toBeNull();
    expect(normalizeWiPlaceMatch('City of Fennimore Water Utility', null)).toBeNull();
  });

  it('enforces strict title guard accepting ONLY Mayor, Village President, or Village Board President', () => {
    expect(normalizeWiPscExecutiveTitle('Mayor')).toBe('Mayor');
    expect(normalizeWiPscExecutiveTitle('City Mayor')).toBe('Mayor');
    expect(normalizeWiPscExecutiveTitle('Village President')).toBe('Village President');
    expect(normalizeWiPscExecutiveTitle('Village Board President')).toBe('Village Board President');

    // Ambiguous / commission / staff titles MUST be rejected
    for (const bad of [
      'President',
      'Chairman',
      'Chairperson',
      'Commission President',
      'Utilities Committee Chairperson',
      'Clerk',
      'Clerk-Treasurer',
      'Manager',
      'General Manager',
      'Utility Superintendent',
      'Superintendent',
      'Alderman',
      'Trustee',
    ]) {
      expect(normalizeWiPscExecutiveTitle(bad)).toBeNull();
    }
  });

  it('parses both HTML and CSV PSC utility indexes while excluding sanitary districts', () => {
    const htmlIndex = `
      <html><body><table>
        <tr>
          <td>1940</td>
          <td><a href="/ARS/WEGSqueries/report.aspx?id=1940">City of Fennimore Municipal Water Utility</a></td>
          <td>Grant</td>
          <td>2026</td>
          <td>05/12/2026</td>
        </tr>
        <tr>
          <td>8810</td>
          <td><a href="/ARS/WEGSqueries/report.aspx?id=8810">Lakeview Sanitary District No. 2</a></td>
          <td>Dane</td>
          <td>2026</td>
          <td>05/14/2026</td>
        </tr>
      </table></body></html>
    `;
    const fromHtml = parseWiPscUtilityIndex(htmlIndex, WI_PSC_QUERY_URL);
    expect(fromHtml).toHaveLength(1);
    expect(fromHtml[0]).toMatchObject({
      utilityId: '1940',
      utilityName: 'City of Fennimore Municipal Water Utility',
      county: 'Grant',
      printedDate: '2026-05-12',
    });

    const csvIndex = [
      'Utility ID,Utility Name,County,Year,Printed Date,Report URL',
      '2240,Village of Genoa City Water Utility,Walworth,2026,2026-05-03,/ARS/WEGSqueries/report.aspx?id=2240',
      '9100,Brookside Sanitary District,Waukesha,2026,2026-05-03,/ARS/WEGSqueries/report.aspx?id=9100',
    ].join('\n');
    const fromCsv = parseWiPscUtilityIndex(csvIndex, WI_PSC_QUERY_URL);
    expect(fromCsv).toHaveLength(1);
    expect(fromCsv[0]).toMatchObject({
      utilityId: '2240',
      utilityName: 'Village of Genoa City Water Utility',
      county: 'Walworth',
      printedDate: '2026-05-03',
    });
  });

  it('enforces print-date floor (>= 2026-04-21), exact title + place/kind agreement, and immediate PII stripping', () => {
    const fakePhone = ['608', '555', '0188'].join('-');
    const fakeEmail = ['mayor', 'example.invalid'].join('@');
    const fakeAddr = ['860', 'Lincoln', 'Ave'].join(' ');

    const validReport = `
      Annual Report of City of Fennimore Municipal Water Utility
      Date Printed: 05/12/2026
      President, chairman, or head of utility commission
      Name: Avery Pine
      Title: Mayor
      Address: ${fakeAddr}
      Phone: ${fakePhone}
      Email: ${fakeEmail}
      Utility Manager: Morgan Staff
    `;
    const ok = parseWiPscUtilityReport(validReport, {
      utilityName: 'City of Fennimore Municipal Water Utility',
      county: 'Grant',
      sourceUrl: 'https://apps.psc.wi.gov/ARS/WEGSqueries/report.aspx?id=1940',
      readOn: '2026-12-30',
    });
    expect(ok.rejectedReason).toBeNull();
    expect(ok.row).toMatchObject({
      unit: { state: 'WI', name: 'Fennimore', kind: 'city', county: 'Grant' },
      officeTitle: 'Mayor',
      holder: { full: 'Avery Pine' },
      asOf: '2026-05-12',
    });
    expect(ok.row !== null && !rowCarriesContact(ok.row)).toBe(true);

    // Pre-changeover report (printed 2026-04-20 < 2026-04-21) is strictly rejected.
    const preElectionReport = validReport.replace('05/12/2026', '04/20/2026');
    const stale = parseWiPscUtilityReport(preElectionReport, {
      utilityName: 'City of Fennimore Municipal Water Utility',
      county: 'Grant',
      sourceUrl: 'https://apps.psc.wi.gov/ARS/WEGSqueries/report.aspx?id=1940',
      readOn: '2026-12-30',
    });
    expect(stale.row).toBeNull();
    expect(stale.rejectedReason).toBe('before_changeover_floor_or_undated');

    // Ambiguous title ("Commission President" / "President") is strictly rejected.
    const ambiguousTitleReport = validReport.replace('Title: Mayor', 'Title: Commission President');
    const badTitle = parseWiPscUtilityReport(ambiguousTitleReport, {
      utilityName: 'City of Fennimore Municipal Water Utility',
      county: 'Grant',
      sourceUrl: 'https://apps.psc.wi.gov/ARS/WEGSqueries/report.aspx?id=1940',
      readOn: '2026-12-30',
    });
    expect(badTitle.row).toBeNull();
    expect(badTitle.rejectedReason).toBe('rejected_title');

    // Title/kind mismatch (Mayor on a Village utility) is strictly rejected.
    const mismatch = parseWiPscUtilityReport(validReport, {
      utilityName: 'Village of Genoa City Water Utility',
      county: 'Walworth',
      sourceUrl: 'https://apps.psc.wi.gov/ARS/WEGSqueries/report.aspx?id=2240',
      readOn: '2026-12-30',
    });
    expect(mismatch.row).toBeNull();
    expect(mismatch.rejectedReason).toBe('title_kind_mismatch');
  });

  it('runs end-to-end through RunContext across HTML and PDF PSC reports', async () => {
    const indexHtml = `
      <html><body><table>
        <tr>
          <td>2240</td>
          <td><a href="/ARS/WEGSqueries/genoa-city.html">Village of Genoa City Water Utility</a></td>
          <td>Walworth</td>
          <td>2026</td>
          <td>05/03/2026</td>
        </tr>
        <tr>
          <td>2241</td>
          <td><a href="/ARS/WEGSqueries/genoa-vernon.pdf">Village of Genoa Water Utility</a></td>
          <td>Vernon</td>
          <td>2026</td>
          <td>05/04/2026</td>
        </tr>
        <tr>
          <td>1900</td>
          <td><a href="/ARS/WEGSqueries/pre-election.html">City of Cuba City Water Utility</a></td>
          <td>Grant</td>
          <td>2026</td>
          <td>04/10/2026</td>
        </tr>
      </table></body></html>
    `;

    const genoaCityHtml = `
      <html><body>
        <p>Date Printed: May 3, 2026</p>
        <h3>President, chairman, or head of utility commission</h3>
        <p>Name: Jordan Cedar</p>
        <p>Title: Village Board President</p>
      </body></html>
    `;

    const genoaVernonPdf = await buildSyntheticPdf([
      'Annual Report - Village of Genoa Water Utility',
      'Date Printed: 2026-05-04',
      'President, chairman, or head of utility commission',
      'Name: Morgan Birch',
      'Title: Village President',
    ]);

    const fetched: string[] = [];
    const bytesByKey = new Map<string, Uint8Array>();
    let seq = 0;

    const ctx = {
      today: '2026-12-30',
      now: new Date('2026-12-30T12:00:00.000Z'),
      bucket: {
        getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
      },
      fetcher: {
        fetch: (req: { url: string }) => {
          fetched.push(req.url);
          seq += 1;
          const key = `wi:${String(seq)}`;
          if (req.url === WI_PSC_QUERY_URL) {
            bytesByKey.set(key, new Uint8Array(Buffer.from(indexHtml, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'text/html',
            });
          }
          if (req.url.endsWith('genoa-city.html')) {
            bytesByKey.set(key, new Uint8Array(Buffer.from(genoaCityHtml, 'utf8')));
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'text/html',
            });
          }
          if (req.url.endsWith('genoa-vernon.pdf')) {
            bytesByKey.set(key, genoaVernonPdf);
            return Promise.resolve({
              kind: 'ok',
              finalUrl: req.url,
              status: 200,
              cacheKey: key,
              contentType: 'application/pdf',
            });
          }
          return Promise.resolve({ kind: 'error', status: 404, reason: 'http_status' });
        },
      },
    } as unknown as RunContext;

    const result = await readWiPscUtilityReports(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    // Pre-election entry (2026-04-10) was skipped before fetching
    expect(fetched.some((u) => u.includes('pre-election'))).toBe(false);
    expect(
      result.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.unit.kind,
        r.officeTitle,
        r.holder?.full,
        r.asOf,
      ]),
    ).toEqual([
      ['Vernon', 'Genoa', 'village', 'Village President', 'Morgan Birch', '2026-05-04'],
      [
        'Walworth',
        'Genoa City',
        'village',
        'Village Board President',
        'Jordan Cedar',
        '2026-05-03',
      ],
    ]);
    expect(result.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });
});
