import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  CO_OSA_FILINGS,
  CO_OSA_FILINGS_SEARCH_URL,
  DEFAULT_CO_OSA_FILINGS_MAX_SEARCH_PAGES,
  PdfDigestGuard,
  SOURCE_IDS,
  WILDWING_CONSOLIDATION,
  extractCoOsaFilingBoard,
  mergeCoOsaFilingsRows,
  parseCoOsaSearchHtml,
  parseCoOsaSearchPagination,
  parseCoOsaSubmissionHtml,
  parseTermAndBallotTrigger,
  readCoOsaFilings,
  resolveConsolidationGuard,
  selectCoOsaSearchPagesSlice,
  sha256Hex,
  stripContactDetails,
  verifyPdfMatchesDistrict,
} from './co-osa-filings.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-29';

function mockCtx(
  routes: Readonly<
    Record<string, { readonly body: string | Uint8Array; readonly status?: number }>
  >,
): RunContext {
  const fetcher: Fetcher = {
    fetch: vi.fn(),
    download: vi.fn(),
    stream: async (req, consume): Promise<StreamResult> => {
      const hit = routes[req.url];
      if (hit === undefined) {
        return { kind: 'error', status: 404, reason: 'http_status' };
      }
      const status = hit.status ?? 200;
      if (status !== 200) {
        return { kind: 'error', status, reason: 'http_status' };
      }
      const buf =
        typeof hit.body === 'string' ? Buffer.from(hit.body, 'utf8') : Buffer.from(hit.body);
      const meta: StreamMeta = {
        status: 200,
        contentType: 'application/octet-stream',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      };
      const outcome = await consume(Readable.from([buf]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: 200,
        bytes: buf.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  return {
    runId: 'test-run',
    today: READ_ON,
    now: new Date('2026-12-29T12:00:00Z'),
    fetcher,
    bucket: { put: vi.fn(), getBytes: vi.fn() },
    log: {
      info: vi.fn(),
      warn: vi.fn(),
      error: vi.fn(),
      debug: vi.fn(),
    },
  } as unknown as RunContext;
}

describe('co-osa-filings', () => {
  it('declares its source id matching CO_OSA_FILINGS.key', () => {
    expect(SOURCE_IDS).toEqual([CO_OSA_FILINGS.key]);
  });

  it('suppresses Wildwing Metropolitan Districts Nos. 1-5 while allowing the consolidated district', () => {
    for (const predId of ['65959', '65960', '66652', '66653', '66654']) {
      const res = resolveConsolidationGuard({
        lgId: predId,
        districtName: 'Wildwing Metropolitan District No. 2',
      });
      expect(res.suppressed, predId).toBe(true);
      if (res.suppressed) {
        expect(res.successorLgId).toBe(WILDWING_CONSOLIDATION.successorLgId);
        expect(res.successorCensusKey).toBe('census:223440');
      }
    }

    const byNameOnly = resolveConsolidationGuard({
      districtName: 'Wildwing Metro. Dist. #4',
    });
    expect(byNameOnly.suppressed).toBe(true);

    const consolidated = resolveConsolidationGuard({
      lgId: '68165',
      districtName: 'Wildwing Metropolitan District',
    });
    expect(consolidated.suppressed).toBe(false);
  });

  it('rejects duplicate-hash mislabeled PDFs and cross-number district mismatches via SHA-256 guard', () => {
    const guard = new PdfDigestGuard();
    const sharedPdfBytes = new TextEncoder().encode('%PDF-1.4 fake-mead-place-no-4-content');
    const meadPlacePages = [
      'Application for Exemption from Audit\nName of Government: Mead Place Metropolitan District No. 4\nFiscal Year 2025',
      'Governing Body Signatures\nPrint Name: Jordan Vance, President | Term Expires: May 2029',
    ];

    const first = guard.checkAndRegister(
      sharedPdfBytes,
      'Mead Place Metropolitan District No. 4',
      meadPlacePages,
    );
    expect(first.ok).toBe(true);
    if (first.ok) {
      expect(first.sha256).toBe(sha256Hex(sharedPdfBytes));
    }

    // Same PDF bytes linked from Gunnison Rising No. 4 must be rejected by SHA-256 guard.
    const dup = guard.checkAndRegister(
      sharedPdfBytes,
      'Gunnison Rising Metropolitan District No. 4',
      meadPlacePages,
    );
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.reason).toBe('mislabeled_duplicate_hash');
    }

    // Distinct PDF bytes for No. 4 uploaded onto a No. 5 page must fail number_mismatch.
    const easternHills4Pages = [
      '2025 Application for Exemption from Audit\nEastern Hills Metropolitan District No. 4',
    ];
    const wrongNum = verifyPdfMatchesDistrict(
      'Eastern Hills Metropolitan District No. 5',
      easternHills4Pages,
    );
    expect(wrongNum.ok).toBe(false);
    if (!wrongNum.ok) {
      expect(wrongNum.reason).toBe('number_mismatch');
    }
  });

  it('selects only the REVISED PDF attachment when a Processed submission also links a REJECTED file', () => {
    const html = `
      <html><body>
        <p><a href="/osa/lg/local_govs/1259">Sample Trails Metropolitan District No. 6</a></p>
        <p><strong>Submission Year</strong> 2025</p>
        <p><strong>Submission Status</strong> Processed</p>
        <p>Processed Files</p>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/Sample_No6_REJECTED.pdf">Sample No 6 REJECTED.pdf</a>
        <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/Sample_No6_REVISED.pdf">Sample No 6 REVISED.pdf</a>
      </body></html>
    `;
    const detail = parseCoOsaSubmissionHtml(html);
    expect(detail.status).toBe('Processed');
    expect(detail.fiscalYear).toBe(2025);
    expect(detail.skippedRejectedAttachments).toBe(1);
    expect(detail.selectedPdfUrl).toBe(
      'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/Sample_No6_REVISED.pdf',
    );
  });

  it('flags starred 2029 vacancies for 2027 ballot checks and repairs split 202 9 years', () => {
    const starred2029 = parseTermAndBallotTrigger('*Vacant, Director — Term Expires: May 202 9*');
    expect(starred2029.termEnd).toBe('2029-05');
    expect(starred2029.termEndYear).toBe(2029);
    expect(starred2029.starred).toBe(true);
    expect(starred2029.needsEarlyBallotCheck).toBe(true);
    expect(starred2029.ballotCheckYear).toBe(2027);

    const appointed2029 = parseTermAndBallotTrigger(
      'Elena Rostova, Treasurer (appointed to fill vacancy) Term Expires: May 2029',
    );
    expect(appointed2029.needsEarlyBallotCheck).toBe(true);
    expect(appointed2029.ballotCheckYear).toBe(2027);

    const regular2029 = parseTermAndBallotTrigger(
      'Marcus Chen, President — Term Expires: May 2029',
    );
    expect(regular2029.needsEarlyBallotCheck).toBe(false);
    expect(regular2029.ballotCheckYear).toBeNull();
  });

  it('extracts governing-body members, explicit vacancies, starred 2029 triggers, and strips all PII and preparers', () => {
    const pages = [
      'Application for Exemption from Audit — Short Form\nCedar Ridge Metropolitan District No. 2\nFiscal Year 2025',
      [
        'All Members of the Governing Body',
        'Print Name: Jordan Vance, President, 123 Main St, Denver, CO 80202, 303-555-0142, jvance@example.invalid',
        'Term Expires: May 2027',
        'Print Name: *Elena Rostova, Secretary/Treasurer (appointed to fill vacancy) 200 Oak Ave',
        'Term Expires: May 202 9*',
        'Print Name: Vacant, Director | Term Expires: May 2029*',
        'Print Name: Name, Position | Term Expires: May 2027',
        'Preparer Certification',
        'Prepared by: Clara Bennett, CPA, 300 Pine Rd, 303-555-0199, cpa@example.invalid',
      ].join('\n'),
    ];

    const out = extractCoOsaFilingBoard({
      districtName: 'Cedar Ridge Metropolitan District No. 2',
      lgId: '69001',
      county: 'Arapahoe',
      fiscalYear: 2025,
      pages,
      sourceUrl: 'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/cedar2.pdf',
      readOn: READ_ON,
    });

    expect(out.rejectedReason).toBeNull();
    expect(out.rows).toHaveLength(3);
    expect(out.vacantCount).toBe(1);
    expect(out.starredVacancy2029Count).toBe(2);

    const vance = out.rows.find((r) => r.holder?.full === 'Jordan Vance');
    expect(vance?.role).toBe('President');
    expect(vance?.termEnd).toBe('2027-05');
    expect(vance?.electionYears).toEqual([2027]);

    const rostova = out.rows.find((r) => r.holder?.full === 'Elena Rostova');
    expect(rostova?.termEnd).toBe('2029-05');
    expect(rostova?.electionYears).toEqual([2027]);

    const vacantRow = out.rows.find((r) => r.vacant === true);
    expect(vacantRow?.holder).toBeNull();
    expect(vacantRow?.termEnd).toBe('2029-05');
    expect(vacantRow?.electionYears).toEqual([2027]);

    // Preparer CPA and template placeholder "Name, Position" must never be emitted.
    expect(out.rows.some((r) => r.holder?.full === 'Clara Bennett')).toBe(false);
    expect(out.rows.some((r) => r.holder?.full.includes('Name'))).toBe(false);

    // Zero PII in any emitted row.
    for (const row of out.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toContain('123 Main St');
      expect(row.quote).not.toContain('555-0142');
      expect(row.quote).not.toContain('example.invalid');
    }
    expect(stripContactDetails('123 Main St, PO Box 44, 303-555-0142, test@example.invalid')).toBe(
      '',
    );
  });

  it('parses OSA search HTML and runs readCoOsaFilings end-to-end with consolidation and SHA-256 guards', async () => {
    const searchHtml = `
      <table><tbody>
        <tr>
          <td><a href="/osa/lg/local_govs/68165">Wildwing Metropolitan District</a></td>
          <td>2025</td>
          <td>Exemption</td>
          <td>Processed</td>
          <td><a href="/osa/lg/submissions/64467">View</a></td>
        </tr>
        <tr>
          <td><a href="/osa/lg/local_govs/65959">Wildwing Metropolitan District No. 1</a></td>
          <td>2024</td>
          <td>Exemption</td>
          <td>Processed</td>
          <td><a href="/osa/lg/submissions/51001">View</a></td>
        </tr>
      </tbody></table>
    `;
    const parsedSearch = parseCoOsaSearchHtml(searchHtml);
    expect(parsedSearch).toHaveLength(1);
    expect(parsedSearch[0]?.submissionId).toBe('64467');

    const pdfBytes = new TextEncoder().encode('%PDF-1.4 synthetic-wildwing-consolidated');
    const detailHtml = `
      <a href="/osa/lg/local_govs/68165">Wildwing Metropolitan District</a>
      <strong>Submission Year</strong> 2025
      <strong>Submission Status</strong> Processed
      <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/wildwing.pdf">Download</a>
    `;

    const ctx = mockCtx({
      'https://apps.leg.co.gov/osa/lg/submissions/64467': { body: detailHtml },
      'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/wildwing.pdf': {
        body: pdfBytes,
      },
    });

    const result = await readCoOsaFilings(ctx, {
      targets: [
        // Predecessor must be suppressed cleanly before fetching.
        {
          lgId: '65959',
          districtName: 'Wildwing Metropolitan District No. 1',
          county: 'Larimer',
          submissionUrl: 'https://apps.leg.co.gov/osa/lg/submissions/99999',
        },
        // Consolidated successor is fetched and parsed cleanly.
        {
          lgId: '68165',
          districtName: 'Wildwing Metropolitan District',
          county: 'Larimer',
          submissionUrl: 'https://apps.leg.co.gov/osa/lg/submissions/64467',
        },
      ],
      extractPages: () =>
        Promise.resolve([
          'Wildwing Metropolitan District\nFiscal Year 2025',
          'Governing Body Signatures\nPrint Name: Devon Brooks, President | Term Expires: May 2027\nPrint Name: Priya Nair, Treasurer | Term Expires: May 2029',
        ]),
    });

    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.rows).toHaveLength(2);
      expect(result.rows.map((r) => r.holder?.full)).toEqual(['Devon Brooks', 'Priya Nair']);
      expect(
        result.unreadLines.some((l) => l.includes('Suppressed consolidated predecessor')),
      ).toBe(true);
    }
  });

  it('parses live-shape div.submission-item cards and walks paginated OSA search pages in nightly rotating slices with incremental merge', async () => {
    expect(DEFAULT_CO_OSA_FILINGS_MAX_SEARCH_PAGES).toBe(4);
    const makePageHtml = (
      items: readonly { id: string; lgId: string; name: string; year: number }[],
      totalPages: number,
    ) => `<!doctype html><html><body>
      <div class="submissions-list">
        ${items
          .map(
            (it) => `<div class="submission-item row">
              <div class="columns col-md-5">
                <div class="submission-title"><a href="/osa/lg/submissions/${it.id}">${String(it.year)} Exemption Submission for ${it.name}</a></div>
                <div class="submission-lg"><a href="/osa/lg/local_govs/${it.lgId}">${it.name}</a></div>
              </div>
              <div class="columns col-md-5"><div>Year: ${String(it.year)}</div></div>
            </div>`,
          )
          .join('\n')}
      </div>
      <ul class="pagination">
        <li class="page-item"><a rel="next" class="page-link" href="/osa/lg/submissions/search?page=2&amp;q%5Byear_eq%5D=2025">Next</a></li>
        <li class="page-item"><a class="page-link" href="/osa/lg/submissions/search?page=${String(totalPages)}&amp;q%5Byear_eq%5D=2025">Last</a></li>
      </ul>
    </body></html>`;

    const page1Html = makePageHtml(
      [
        { id: '71001', lgId: '3001', name: 'Cedar Ridge Metropolitan District', year: 2025 },
        { id: '71000', lgId: '3000', name: 'Old Year District', year: 2024 },
      ],
      3,
    );
    const page2Html = makePageHtml(
      [{ id: '71002', lgId: '3002', name: 'Oak Meadow Fire Protection District', year: 2025 }],
      3,
    );
    const page3Html = makePageHtml(
      [{ id: '71003', lgId: '3003', name: 'Pine Creek Water District', year: 2025 }],
      3,
    );

    const parsedCards = parseCoOsaSearchHtml(page1Html, { minFiscalYear: 2025 });
    expect(parsedCards).toEqual([
      {
        submissionId: '71001',
        submissionUrl: 'https://apps.leg.co.gov/osa/lg/submissions/71001',
        entityName: 'Cedar Ridge Metropolitan District',
        localGovId: '3001',
        fiscalYear: 2025,
        submissionType: 'Exemption',
        status: '',
      },
    ]);
    expect(parseCoOsaSearchPagination(page1Html)).toEqual({
      totalPages: 3,
      nextPageUrl: 'https://apps.leg.co.gov/osa/lg/submissions/search?page=2&q%5Byear_eq%5D=2025',
    });
    expect(selectCoOsaSearchPagesSlice(158, 4, '2026-12-30')).not.toEqual(
      selectCoOsaSearchPagesSlice(158, 4, '2026-12-31'),
    );

    const makeDetail = (lgId: string, name: string, pdfSlug: string) => `
      <a href="/osa/lg/local_govs/${lgId}">${name}</a>
      <strong>Submission Year</strong> 2025
      <strong>Submission Status</strong> Processed
      <a href="https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/${pdfSlug}.pdf">Download</a>
    `;

    const routes = {
      [`${CO_OSA_FILINGS_SEARCH_URL}?q%5Byear_eq%5D=2025`]: { body: page1Html },
      [`${CO_OSA_FILINGS_SEARCH_URL}?page=2&q%5Byear_eq%5D=2025`]: { body: page2Html },
      [`${CO_OSA_FILINGS_SEARCH_URL}?page=3&q%5Byear_eq%5D=2025`]: { body: page3Html },
      'https://apps.leg.co.gov/osa/lg/submissions/71001': {
        body: makeDetail('3001', 'Cedar Ridge Metropolitan District', 'cedar'),
      },
      'https://apps.leg.co.gov/osa/lg/submissions/71002': {
        body: makeDetail('3002', 'Oak Meadow Fire Protection District', 'oak'),
      },
      'https://apps.leg.co.gov/osa/lg/submissions/71003': {
        body: makeDetail('3003', 'Pine Creek Water District', 'pine'),
      },
      'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/cedar.pdf': {
        body: new TextEncoder().encode('%PDF-1.4 cedar'),
      },
      'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/oak.pdf': {
        body: new TextEncoder().encode('%PDF-1.4 oak'),
      },
      'https://s3.us-east-2.amazonaws.com/lg.colorado.gov/exemptions/2025/pine.pdf': {
        body: new TextEncoder().encode('%PDF-1.4 pine'),
      },
    };
    const extractPages = (bytes: Uint8Array): Promise<readonly string[]> => {
      const tag = new TextDecoder().decode(bytes);
      if (tag.includes('cedar')) {
        return Promise.resolve([
          'Cedar Ridge Metropolitan District\nFiscal Year 2025',
          'Governing Body Signatures\nPrint Name: Avery Vance, President | Term Expires: May 2027',
        ]);
      }
      if (tag.includes('oak')) {
        return Promise.resolve([
          'Oak Meadow Fire Protection District\nFiscal Year 2025',
          'Governing Body Signatures\nPrint Name: Elena Brooks, Director | Term Expires: May 2027',
        ]);
      }
      return Promise.resolve([
        'Pine Creek Water District\nFiscal Year 2025',
        'Governing Body Signatures\nPrint Name: Nadia Okafor, Treasurer | Term Expires: May 2029',
      ]);
    };

    const ctx1 = { ...mockCtx(routes), today: '2026-12-30' };
    const night1 = await readCoOsaFilings(ctx1, {
      maxSearchPages: 2,
      rotateByDay: true,
      extractPages,
    });
    expect(night1.kind).toBe('ok');
    if (night1.kind !== 'ok') return;
    expect(night1.rows).toHaveLength(2);

    const ctx2 = { ...mockCtx(routes), today: '2026-12-31' };
    const night2 = await readCoOsaFilings(ctx2, {
      maxSearchPages: 2,
      rotateByDay: true,
      priorRows: night1.rows,
      extractPages,
    });
    expect(night2.kind).toBe('ok');
    if (night2.kind !== 'ok') return;
    expect(night2.rows.map((r) => r.unit.name).sort()).toEqual([
      'Cedar Ridge Metropolitan District',
      'Oak Meadow Fire Protection District',
      'Pine Creek Water District',
    ]);
    expect(mergeCoOsaFilingsRows(night1.rows, [])).toHaveLength(2);
  });
});
