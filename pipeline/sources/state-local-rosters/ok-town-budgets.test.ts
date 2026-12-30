import { Readable } from 'node:stream';
import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  OK_MUNICIPAL_ELECTION_TERM_END,
  OK_OPA_BUDGET_NOTICES,
  OK_OPA_LEGALS_URL,
  OK_OPA_PAPER_COUNT,
  OK_SAI_BUDGET_INDEX_URL,
  OK_SAI_TOWN_BUDGETS,
  SOURCE_IDS,
  buildOpaLegalsSearchParams,
  corroborateOkScanBoardNames,
  extractOpaInnerFrameUrl,
  extractOpaPaperIds,
  formatOpaSearchDate,
  inferOkTownFromBudgetSheetText,
  normalizeOkCountyName,
  okBudgetMembersToDirectoryRows,
  parseOkBudgetFilingText,
  parseOkBudgetPdfBytesWithOcrFallback,
  parseOkOpaBudgetSheet,
  parseOkSaiBudgetIndexHtml,
  parseOpaLegalsSearchResultsHtml,
  readOkOpaBudgetNotices,
  readOkSaiTownBudgets,
  stripOkContactPii,
} from './ok-town-budgets.ts';
import { rowCarriesContact } from './types.ts';

async function buildSyntheticPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  let y = 740;
  for (const text of lines) {
    page.drawText(text, { x: 40, y, size: 10, font });
    y -= 14;
  }
  return doc.save();
}

function makeStreamingFetcher(
  responses: ReadonlyMap<string, Buffer | Uint8Array | string>,
): Fetcher {
  return {
    fetch: () => Promise.reject(new Error('must stream transiently')),
    download: () => Promise.reject(new Error('must stream transiently')),
    async stream(req, consume) {
      const payload = responses.get(req.url);
      if (payload === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const buf = typeof payload === 'string' ? Buffer.from(payload, 'utf8') : Buffer.from(payload);
      await consume(Readable.from([buf]), {
        status: 200,
        contentType:
          buf.subarray(0, 4).toString('ascii') === '%PDF' ? 'application/pdf' : 'text/html',
        contentLength: buf.byteLength,
        contentRange: null,
        etag: null,
        lastModified: null,
      });
      return {
        kind: 'streamed',
        status: 200,
        finalUrl: req.url,
        bytes: buf.byteLength,
        aborted: false,
      };
    },
  };
}

describe('Oklahoma State Auditor FY 2027 town budget filings and OPA legal notices', () => {
  it('parses SAI FY 2027 index HTML, fixes county filename typos, and normalizes double spaces', () => {
    expect(SOURCE_IDS).toEqual(['ok-sai-town-budgets', 'ok-opa-budget-notices']);
    expect(normalizeOkCountyName('Pittsbuirg')).toBe('Pittsburg');

    const html = `
      <html><body>
        <a href="/Search%20Reports/database/Grady-%20Amber%2C%20Town%20of%20FY27.pdf">Amber</a>
        <a href="/Search%20Reports/database/Pittsbuirg-%20Indianola%2C%20Town%20of%20FY27.pdf">Indianola</a>
        <a href="/Search%20Reports/database/Pottawatomie-%20Macomb%2C%20Town%20of%20%20FY27.pdf">Macomb</a>
        <a href="/Search%20Reports/database/Garvin-%20Lindsay%2C%20City%20of%20FY27.pdf">Lindsay</a>
      </body></html>
    `;
    const parsed = parseOkSaiBudgetIndexHtml(html);
    expect(parsed).toEqual([
      {
        county: 'Grady',
        townName: 'Amber town',
        unitKind: 'town',
        fiscalYear: 2027,
        pdfUrl:
          'https://www.sai.ok.gov/Search%20Reports/database/Grady-%20Amber%2C%20Town%20of%20FY27.pdf',
      },
      {
        county: 'Pittsburg',
        townName: 'Indianola town',
        unitKind: 'town',
        fiscalYear: 2027,
        pdfUrl:
          'https://www.sai.ok.gov/Search%20Reports/database/Pittsbuirg-%20Indianola%2C%20Town%20of%20FY27.pdf',
      },
      {
        county: 'Pottawatomie',
        townName: 'Macomb town',
        unitKind: 'town',
        fiscalYear: 2027,
        pdfUrl:
          'https://www.sai.ok.gov/Search%20Reports/database/Pottawatomie-%20Macomb%2C%20Town%20of%20%20FY27.pdf',
      },
      {
        county: 'Garvin',
        townName: 'Lindsay city',
        unitKind: 'city',
        fiscalYear: 2027,
        pdfUrl:
          'https://www.sai.ok.gov/Search%20Reports/database/Garvin-%20Lindsay%2C%20City%20of%20FY27.pdf',
      },
    ]);
  });

  it('extracts typed /s/ certificate rows, stops strictly before Attest, and refuses handwritten-only certificates', () => {
    const amberClipping = [
      'Town of Amber, Oklahoma FY 2027 Budget',
      'CERTIFICATE - GOVERNING BOARD',
      '/s/ Alice Prairie',
      'Chairman of Board',
      '/s/ Brian Redbud',
      'Member',
      '/s/ Carol Cedar',
      'Member',
      '/s/ David Pecan',
      'Member',
      '/s/ Elena Walnut',
      'Member',
      'Attest:',
      '/s/ Pat Clerkstaff',
      'Town Clerk',
    ].join('\n');

    const parsed = parseOkBudgetFilingText(amberClipping, {
      townName: 'Amber town',
      county: 'Grady',
    });
    expect(parsed.rejectedHandwrittenOnly).toBe(false);
    expect(parsed.members.map((m) => [m.holder.full, m.role, m.method])).toEqual([
      ['Alice Prairie', 'Chair', 'typed_certificate'],
      ['Brian Redbud', 'Trustee', 'typed_certificate'],
      ['Carol Cedar', 'Trustee', 'typed_certificate'],
      ['David Pecan', 'Trustee', 'typed_certificate'],
      ['Elena Walnut', 'Trustee', 'typed_certificate'],
    ]);
    expect(parsed.members.some((m) => m.holder.full.includes('Clerkstaff'))).toBe(false);

    // Handwritten signature-only certificate with blank/underscore lines yields zero rows
    const handwrittenOnly = [
      'Town of Clearview, Oklahoma FY 2027 Budget',
      'CERTIFICATE - GOVERNING BOARD',
      '____________________________',
      'Chairman of Board',
      '____________________________',
      'Member',
      'Attest: _____________________',
      'Town Clerk',
    ].join('\n');
    const rejected = parseOkBudgetFilingText(handwrittenOnly, {
      townName: 'Clearview town',
      county: 'Okfuskee',
    });
    expect(rejected.members).toEqual([]);
    expect(rejected.rejectedHandwrittenOnly).toBe(true);
  });

  it('strips home addresses, phones, and emails from typed board lists and tracks vacant roll-call seats', () => {
    expect(
      stripOkContactPii(
        'Alice Prairie, 123 Main St, Drummond, OK 73735, 580-555-0142, a@example.invalid',
      ),
    ).toBe('Alice Prairie');

    const drummondList = [
      'Town of Drummond FY 2027 Budget',
      'GOVERNING BOARD',
      'Mayor: Frank Elm, 123 Main St, Drummond, OK 73735, 580-555-0101, frank@example.invalid',
      'Trustee: Grace Oak, PO Box 42, Drummond, OK 73735, 580-555-0102',
      'Trustee: Henry Birch, 123 Main St, Drummond, OK 73735',
      'Trustee: Iris Maple, 123 Main St, Drummond, OK 73735',
      'Trustee: Jack Ash, 123 Main St, Drummond, OK 73735',
      'Town Clerk: Morgan Staff, 123 Main St, Drummond, OK 73735',
    ].join('\n');

    const parsed = parseOkBudgetFilingText(drummondList, {
      townName: 'Drummond town',
      county: 'Garfield',
    });
    expect(parsed.members).toHaveLength(5);
    const rows = okBudgetMembersToDirectoryRows({
      directory: OK_SAI_TOWN_BUDGETS.key,
      parsed,
      unitKind: 'town',
      sourceUrl:
        'https://www.sai.ok.gov/Search%20Reports/database/Garfield-%20Drummond%2C%20Town%20of%20FY27.pdf',
      readOn: '2026-12-29',
    });
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.termEnd === OK_MUNICIPAL_ELECTION_TERM_END)).toBe(true);
    for (const row of rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/Main St|PO Box|555-|example\.invalid|Morgan Staff/iu);
    }

    // Typed minutes roll call with 4 trustees + 1 vacant seat
    const wayneMinutes = [
      'Town of Wayne Minutes - June 8, 2026',
      'Roll Call: Mayor Nora Ridge, Trustee Owen Creek, Trustee Paula Valley, Trustee Quinn Plains, Seat 5 Vacant. Absent: none. Town Clerk: Sam Staff.',
    ].join('\n');
    const wayne = parseOkBudgetFilingText(wayneMinutes, {
      townName: 'Wayne town',
      county: 'McClain',
    });
    expect(wayne.members).toHaveLength(4);
    expect(wayne.vacantSeats).toBe(1);
  });

  it('requires two-reading agreement for OCR scan corroboration and formats OPA search parameters', () => {
    const scan1 = parseOkBudgetFilingText(
      'CERTIFICATE - GOVERNING BOARD\n/s/ Cerry Pine\nChairman of Board\n/s/ Alice Cedar\nMember\n/s/ Brian Oak\nMember',
      { townName: 'Loyal town', county: 'Kingfisher' },
    ).members;
    const scan2 = parseOkBudgetFilingText(
      'CERTIFICATE - GOVERNING BOARD\n/s/ Jerry Pine\nChairman of Board\n/s/ Alice Cedar\nMember\n/s/ Brian Oak\nMember',
      { townName: 'Loyal town', county: 'Kingfisher' },
    ).members;
    const agreed = corroborateOkScanBoardNames([scan1, scan2], 2);
    expect(agreed.map((m) => m.holder.full)).toEqual(['Alice Cedar', 'Brian Oak']);

    expect(OK_OPA_PAPER_COUNT).toBe(259);
    expect(formatOpaSearchDate('2026-08-01')).toBe('08-01-2026');
    expect(formatOpaSearchDate('2026-12-28')).toBe('12-28-2026');

    const formHtml = `
      <form>
        <input type="checkbox" name="papers[]" value="101" />
        <input type="checkbox" name="papers[]" value="202" />
        <input type="checkbox" name="papers[]" value="303" />
      </form>
    `;
    const paperIds = extractOpaPaperIds(formHtml);
    expect(paperIds).toEqual(['101', '202', '303']);
    const params = buildOpaLegalsSearchParams({
      fromIso: '2026-08-01',
      toIso: '2026-12-28',
      paperIds,
    });
    expect(params.get('search')).toBe('"governing officers"');
    expect(params.get('date_from')).toBe('08-01-2026');
    expect(params.get('date_to')).toBe('12-28-2026');
    expect(params.getAll('papers[]')).toEqual(['101', '202', '303']);

    // Excludes county boards and school districts from OPA budget sheets
    const countySheet = parseOkOpaBudgetSheet(
      {
        townName: 'Grady County',
        publishedDate: '2026-10-01',
        sourceUrl: 'http://opa.eclipping.org/opa/legals/county.pdf',
        text: 'Board of County Commissioners\nCERTIFICATE - GOVERNING BOARD\n/s/ Alice Prairie\nMember',
      },
      '2026-12-29',
    );
    expect(countySheet).toEqual([]);
    expect(inferOkTownFromBudgetSheetText('Town of Oakwood, Oklahoma FY 2027 Budget')).toEqual({
      townName: 'Oakwood town',
      unitKind: 'town',
    });
  });

  it('streams synthetic FY 2027 SAI and OPA PDFs end-to-end with zero PII', async () => {
    const oakwoodPdf = await buildSyntheticPdf([
      'Town of Oakwood, Oklahoma FY 2027 Budget',
      'CERTIFICATE - GOVERNING BOARD',
      '/s/ Alice Prairie',
      'Chairman of Board',
      '/s/ Brian Redbud',
      'Member',
      '/s/ Carol Cedar',
      'Member',
      '/s/ David Pecan',
      'Member',
      '/s/ Elena Walnut',
      'Member',
      'Attest:',
      '/s/ Pat Clerkstaff',
    ]);
    const saiPdfUrl =
      'https://www.sai.ok.gov/Search%20Reports/database/Dewey-%20Oakwood%2C%20Town%20of%20FY27.pdf';
    const opaPdfUrl = 'http://opa.eclipping.org/opa/legals/viv-2026-08-27-0-018.pdf';
    const opaQueryUrl = `${OK_OPA_LEGALS_URL}?${buildOpaLegalsSearchParams({
      fromIso: '2026-08-01',
      toIso: '2026-12-28',
      paperIds: ['101', '202'],
    }).toString()}`;

    const responses = new Map<string, Buffer | Uint8Array | string>([
      [
        `${OK_SAI_BUDGET_INDEX_URL}&pg=1`,
        `<html><body><a href="${saiPdfUrl}">Oakwood</a></body></html>`,
      ],
      [`${OK_SAI_BUDGET_INDEX_URL}&pg=2`, '<html><body></body></html>'],
      [saiPdfUrl, oakwoodPdf],
      [
        OK_OPA_LEGALS_URL,
        '<form><input name="papers[]" value="101"><input name="papers[]" value="202"></form>',
      ],
      [
        opaQueryUrl,
        `<html><body><a href="${opaPdfUrl}">Oakwood Budget 08/27/2026</a></body></html>`,
      ],
      [opaPdfUrl, oakwoodPdf],
    ]);

    expect(parseOpaLegalsSearchResultsHtml(`<a href="${opaPdfUrl}">Oakwood</a>`)).toHaveLength(1);

    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeStreamingFetcher(responses),
      now: new Date('2026-12-29T12:00:00Z'),
    });

    const saiRead = await readOkSaiTownBudgets(ctx);
    expect(saiRead.kind).toBe('ok');
    if (saiRead.kind === 'ok') {
      expect(saiRead.directory).toBe(OK_SAI_TOWN_BUDGETS.key);
      expect(saiRead.rows).toHaveLength(5);
      expect(saiRead.rows.every((r) => r.unit.name === 'Oakwood town')).toBe(true);
      expect(saiRead.rows.every((r) => !rowCarriesContact(r))).toBe(true);
    }

    const opaRead = await readOkOpaBudgetNotices(ctx);
    expect(opaRead.kind).toBe('ok');
    if (opaRead.kind === 'ok') {
      expect(opaRead.directory).toBe(OK_OPA_BUDGET_NOTICES.key);
      expect(opaRead.rows).toHaveLength(5);
      expect(opaRead.rows.every((r) => r.asOf === '2026-08-27')).toBe(true);
    }
  });

  it('extracts OPA inner frame URLs and uses two-reading OCR fallback on scanned budget PDFs lacking text layers', async () => {
    const framesetHtml =
      '<html><frameset><frame src="/opa/legals/search_inner.asp" name="main"></frameset></html>';
    expect(extractOpaInnerFrameUrl(framesetHtml, OK_OPA_LEGALS_URL)).toBe(
      'http://opa.eclipping.org/opa/legals/search_inner.asp',
    );
    expect(
      extractOpaInnerFrameUrl('<iframe src="https://evil.example.invalid/x"></iframe>'),
    ).toBeNull();

    // Build a blank PDF with zero embedded text (simulating a scanned budget image).
    const blankDoc = await PDFDocument.create();
    blankDoc.addPage([612, 792]);
    const scanPdf = Buffer.from(await blankDoc.save());

    // Without OCR, a scan yields 0 members cleanly.
    const noOcr = await parseOkBudgetPdfBytesWithOcrFallback(scanPdf, {
      url: 'https://www.sai.ok.gov/scan.pdf',
      townName: 'Redbud town',
      county: 'Dewey',
    });
    expect(noOcr.members).toEqual([]);

    // With two independent OCR readings, only corroborated names survive (typo rejected).
    const reading1 = [
      'Town of Redbud, Oklahoma FY 2027 Budget',
      'CERTIFICATE - GOVERNING BOARD',
      '/s/ Morgan Ellis',
      'Mayor',
      '/s/ Jordan Rivera',
      'Trustee',
      '/s/ Casey Broks',
      'Trustee',
      'Attest:',
      '/s/ Pat Clerkstaff',
    ].join('\n');
    const reading2 = [
      'Town of Redbud, Oklahoma FY 2027 Budget',
      'CERTIFICATE - GOVERNING BOARD',
      '/s/ Morgan Ellis',
      'Mayor',
      '/s/ Jordan Rivera',
      'Trustee',
      '/s/ Casey Brooks',
      'Trustee',
      'Attest:',
      '/s/ Pat Clerkstaff',
    ].join('\n');

    const withOcr = await parseOkBudgetPdfBytesWithOcrFallback(
      scanPdf,
      { url: 'https://www.sai.ok.gov/scan.pdf', townName: 'Redbud town', county: 'Dewey' },
      () => Promise.resolve([reading1, reading2]),
    );
    expect(withOcr.members.map((m) => m.holder.full)).toEqual(['Morgan Ellis', 'Jordan Rivera']);

    // OPA reader follows inner frame URL when outer page is an empty frameset wrapper.
    const innerFormUrl = 'http://opa.eclipping.org/opa/legals/search_inner.asp';
    const innerQueryUrl = `${innerFormUrl}?${buildOpaLegalsSearchParams({
      fromIso: '2026-08-01',
      toIso: '2026-12-28',
      paperIds: ['404'],
    }).toString()}`;
    const opaScanPdfUrl = 'http://opa.eclipping.org/opa/legals/redbud-2026-09-10.pdf';
    const responses = new Map<string, Buffer | Uint8Array | string>([
      [OK_OPA_LEGALS_URL, framesetHtml],
      [innerFormUrl, '<form><input name="papers[]" value="404"></form>'],
      [
        innerQueryUrl,
        `<html><body><a href="${opaScanPdfUrl}">Redbud Budget 09/10/2026</a></body></html>`,
      ],
      [opaScanPdfUrl, scanPdf],
    ]);
    const ctx = fixtureContext({
      bucket: createMemoryBucket(),
      fetcher: makeStreamingFetcher(responses),
      now: new Date('2026-12-29T12:00:00Z'),
    });
    const opaRead = await readOkOpaBudgetNotices(ctx, {
      ocrPdf: () => Promise.resolve([reading1, reading2]),
    });
    expect(opaRead.kind).toBe('ok');
    if (opaRead.kind === 'ok') {
      expect(opaRead.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Redbud town', 'Morgan Ellis'],
        ['Redbud town', 'Jordan Rivera'],
      ]);
    }
  });
});
