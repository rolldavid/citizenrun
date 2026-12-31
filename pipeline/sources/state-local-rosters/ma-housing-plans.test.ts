import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_HOUSING_INDEX_URL,
  MA_HOUSING_PLANS,
  corroborateMaHousingElectedSeats,
  maHousingPlanPdfUrl,
  maHousingUnitKey,
  parseMaHousingIndex,
  parseMaHousingPlanText,
  readMaHousingPlans,
} from './ma-housing-plans.ts';
import { directoryRow, holderName, rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-29';

function mockContext(
  handler: (
    req: FetchRequest,
  ) => { status: number; body: Uint8Array | string; contentType?: string } | { kind: 'refused' },
): {
  ctx: RunContext;
  requests: FetchRequest[];
  fetchSpy: ReturnType<typeof vi.fn>;
  downloadSpy: ReturnType<typeof vi.fn>;
  bucketPutSpy: ReturnType<typeof vi.fn>;
} {
  const requests: FetchRequest[] = [];
  const fetchSpy = vi.fn();
  const downloadSpy = vi.fn();
  const bucketPutSpy = vi.fn();
  const fetcher: Fetcher = {
    fetch: fetchSpy,
    download: downloadSpy,
    stream: async (req, consume): Promise<StreamResult> => {
      requests.push(req);
      const reply = handler(req);
      if ('kind' in reply) return { kind: 'challenge', status: 403 };
      const buf =
        typeof reply.body === 'string' ? Buffer.from(reply.body, 'utf8') : Buffer.from(reply.body);
      const meta: StreamMeta = {
        status: reply.status,
        contentType: reply.contentType ?? 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: buf.byteLength,
      };
      const outcome = await consume(Readable.from([buf]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: reply.status,
        bytes: buf.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = {
    today: READ_ON,
    now: new Date('2026-12-29T12:00:00Z'),
    fetcher,
    bucket: { put: bucketPutSpy, getBytes: vi.fn() },
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as unknown as RunContext;
  return { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy };
}

describe('Massachusetts town housing authority Annual Plans reader', () => {
  it('folds -borough and -boro unit names identically', () => {
    expect(maHousingUnitKey('Foxborough Housing Authority')).toBe('foxboro');
    expect(maHousingUnitKey('Foxboro Housing Authority')).toBe('foxboro');
    expect(maHousingUnitKey('Town of Westborough')).toBe('westboro');
    expect(maHousingUnitKey('Westboro HA')).toBe('westboro');
    expect(maHousingUnitKey('Middleborough')).toBe(maHousingUnitKey('Middleboro'));
  });

  it('parses the public index, skips performance-review-only rows, and selects newest plan year then highest Recno', () => {
    const html = `
      <table>
        <thead>
          <tr><th>Authority</th><th>Plan Year</th><th>Status</th><th>Printed</th><th>Document</th></tr>
        </thead>
        <tbody>
          <tr>
            <td>Foxborough</td>
            <td>2026</td>
            <td>Annual Plan Final</td>
            <td>08/01/2025</td>
            <td><a href="/Public/GridGetAPFile?Recno=1100">View</a></td>
          </tr>
          <tr>
            <td>Foxboro Housing Authority</td>
            <td>2027</td>
            <td>Draft Plan for public posting</td>
            <td>09/16/2026</td>
            <td><a href="/Public/GridGetAPFile?Recno=3235020">View</a></td>
          </tr>
          <tr>
            <td>Foxborough Housing Authority</td>
            <td>2027</td>
            <td>Draft revised for Hearing</td>
            <td>11/04/2026</td>
            <td><a href="/Public/GridGetAPFile?Recno=3235099">View</a></td>
          </tr>
          <tr>
            <td>Acton Housing Authority</td>
            <td>2027</td>
            <td>Performance Management Review</td>
            <td>10/01/2026</td>
            <td><a href="/Public/GridGetAPFile?Recno=999999">PMR</a></td>
          </tr>
          <tr>
            <td>Acton</td>
            <td>2027</td>
            <td>Draft Plan for public posting</td>
            <td>11/19/2026</td>
            <td><a href="/Public/GridGetAPFile?Recno=3235042">View</a></td>
          </tr>
          <tr>
            <td>Dalton</td>
            <td>2027</td>
            <td>Performance Management Review</td>
            <td>10/01/2026</td>
            <td><a href="/Public/GridGetPMRFile?Recno=5555">PMR Only</a></td>
          </tr>
        </tbody>
      </table>
    `;

    const entries = parseMaHousingIndex(html);
    expect(entries).toEqual([
      {
        authority: 'Acton Housing Authority',
        unitKey: 'acton',
        recno: 3235042,
        planYear: 2027,
        planState: 'Draft Plan for public posting',
        printedOn: '2026-11-19',
        pdfUrl: maHousingPlanPdfUrl(3235042),
      },
      {
        authority: 'Foxborough Housing Authority',
        unitKey: 'foxboro',
        recno: 3235099,
        planYear: 2027,
        planState: 'Draft revised for Hearing',
        printedOn: '2026-11-04',
        pdfUrl: maHousingPlanPdfUrl(3235099),
      },
    ]);
  });

  it('extracts Board of Commissioners within the first 20 pages up to Plan History, holds expired terms, and never marks members elected alone', () => {
    const coverPage = 'Foxborough Housing Authority Annual Plan\nPrinted: 11/04/2026\n';
    const boardPage = [
      'Section 2: Governance',
      'Board of Commissioners',
      'Name\tRole\tCategory\tFrom\tTo',
      'Jordan Ellis\tChair\tMember\t05/01/2024\t05/01/2029',
      'Priya Nair\tVice Chair\tMember\t05/01/2023\t05/01/2028',
      'Devon Brooks\tTreasurer\tTenant\t07/01/2024\t07/01/2029',
      'Samira Haddad\tCommissioner\tState Appointee\t01/15/2022\t01/15/2027',
      'Owen Gallagher\tMember\tMember\t05/01/2021\t05/01/2026',
      'Plan History',
      'Clara Vance\tChair\tMember\t05/01/2018\t05/01/2028',
    ].join('\n');

    const parsed = parseMaHousingPlanText([coverPage, boardPage], {
      authority: 'Foxborough',
      sourceUrl: maHousingPlanPdfUrl(3235099),
      readOn: READ_ON,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.printedOn).toBe('2026-11-04');
    // Owen Gallagher expired on 2026-05-01 (< 2026-12-29) and is held.
    expect(parsed?.heldExpired.map((c) => [c.name, c.to])).toEqual([
      ['Owen Gallagher', '2026-05-01'],
    ]);
    // Clara Vance stands after Plan History and is ignored.
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.holder?.full,
        r.role,
        r.termStart,
        r.termEnd,
        r.selection,
        r.asOf,
      ]),
    ).toEqual([
      [
        'Foxborough Housing Authority',
        'Jordan Ellis',
        'Chair',
        '2024-05-01',
        '2029-05-01',
        null,
        '2026-11-04',
      ],
      [
        'Foxborough Housing Authority',
        'Priya Nair',
        'Vice Chair',
        '2023-05-01',
        '2028-05-01',
        null,
        '2026-11-04',
      ],
      [
        'Foxborough Housing Authority',
        'Devon Brooks',
        'Treasurer',
        '2024-07-01',
        '2029-07-01',
        null,
        '2026-11-04',
      ],
      [
        'Foxborough Housing Authority',
        'Samira Haddad',
        'Commissioner',
        '2022-01-15',
        '2027-01-15',
        null,
        '2026-11-04',
      ],
    ]);
    // Critical M.G.L. c. 121B § 5 guard: ZERO rows marked elected from the housing plan alone.
    expect(parsed?.rows.every((r) => r.selection === null)).toBe(true);
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);

    // Table appearing after page 20 is ignored.
    const latePages = [
      ...Array.from({ length: 20 }, (_, idx) => `Filler page ${String(idx + 1)}`),
      boardPage,
    ];
    expect(
      parseMaHousingPlanText(latePages, {
        authority: 'Foxborough',
        sourceUrl: maHousingPlanPdfUrl(3235099),
        readOn: READ_ON,
      }),
    ).toBeNull();
  });

  it('corroborates elected seats only with a second source across -borough/-boro equivalents and holds directory-only names absent from the newer plan', () => {
    const planParsed = parseMaHousingPlanText(
      [
        'Board of Commissioners\nName\tRole\tCategory\tFrom\tTo\n' +
          'Jordan Ellis\tChair\tMember\t05/01/2024\t05/01/2029\n' +
          'Priya Nair\tVice Chair\tMember\t05/01/2023\t05/01/2028\n' +
          'Devon Brooks\tTreasurer\tTenant\t07/01/2024\t07/01/2029\n' +
          'Samira Haddad\tCommissioner\tState Appointee\t01/15/2022\t01/15/2027\n' +
          'Plan History',
      ],
      {
        authority: 'Foxborough',
        sourceUrl: maHousingPlanPdfUrl(3235099),
        readOn: READ_ON,
      },
    );
    expect(planParsed).not.toBeNull();
    if (planParsed === null) return;

    const makeDlsRow = (unitName: string, fullName: string, selection: 'elected' | 'appointed') =>
      directoryRow({
        directory: 'ma-dls-officials',
        unit: { state: 'MA', name: unitName, kind: 'municipality', county: null },
        officeTitle: 'Housing Authority Member',
        bodyName: 'Housing Authority',
        holder: holderName(fullName),
        selection,
        termEnd: '2029-05-01',
        sourceUrl: 'https://dlsgateway.dor.state.ma.us/gateway/DLSPublic/Search/Search',
        quote: `${unitName} | Housing Authority | ${fullName}`,
        readOn: READ_ON,
      });

    const result = corroborateMaHousingElectedSeats({
      planRows: planParsed.rows,
      secondSourceRows: [
        // Matches Foxborough via -boro equivalence
        makeDlsRow('Foxboro', 'Jordan Ellis', 'elected'),
        makeDlsRow('Foxborough', 'Priya Nair', 'elected'),
        // Appointed in directory -> never promoted to elected
        makeDlsRow('Foxborough', 'Samira Haddad', 'appointed'),
        // Named in directory as elected, but ABSENT from the newer plan -> MUST be held
        makeDlsRow('Foxborough', 'Gavin Porter', 'elected'),
      ],
      readOn: READ_ON,
    });

    expect(result.electedRows.map((r) => [r.holder?.full, r.selection])).toEqual([
      ['Jordan Ellis', 'elected'],
      ['Priya Nair', 'elected'],
    ]);
    expect(result.uncorroboratedPlanRows.map((r) => [r.holder?.full, r.selection])).toEqual([
      ['Devon Brooks', null],
      ['Samira Haddad', null],
    ]);
    expect(result.heldDirectoryOnly.map((r) => r.holder?.full)).toEqual(['Gavin Porter']);
    expect(result.heldOverCapacityAuthorities).toEqual([]);
  });

  it('fetches only unseen Recnos during weekly index checks strictly in memory', async () => {
    const indexHtml = `
      <table>
        <tr><td>Acton</td><td>2027</td><td>Annual Plan Final</td><td>11/19/2026</td><td><a href="/Public/GridGetAPFile?Recno=101">PDF</a></td></tr>
        <tr><td>Abington</td><td>2027</td><td>Draft Plan for public posting</td><td>12/23/2026</td><td><a href="/Public/GridGetAPFile?Recno=202">PDF</a></td></tr>
      </table>
    `;

    const { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy } = mockContext((req) => {
      if (req.url === MA_HOUSING_INDEX_URL) {
        return { status: 200, body: indexHtml, contentType: 'text/html' };
      }
      if (req.url === maHousingPlanPdfUrl(202)) {
        return { status: 200, body: '%PDF-1.4 fake', contentType: 'application/pdf' };
      }
      return { kind: 'refused' };
    });

    const result = await readMaHousingPlans(ctx, {
      knownRecnos: new Set([101]),
      extractPdf: () =>
        Promise.resolve({
          text: [
            'Board of Commissioners',
            'Name\tRole\tCategory\tFrom\tTo',
            'Tessa Holloway\tChair\tMember\t05/01/2024\t05/01/2029',
            'Plan History',
          ].join('\n'),
        }),
    });

    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(MA_HOUSING_PLANS.key);
    expect(requests.map((r) => r.url)).toEqual([MA_HOUSING_INDEX_URL, maHousingPlanPdfUrl(202)]);
    expect(requests.every((r) => r.transientStream === true)).toBe(true);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(bucketPutSpy).not.toHaveBeenCalled();
    expect(result.rows.map((r) => [r.unit.name, r.holder?.full, r.selection])).toEqual([
      ['Abington Housing Authority', 'Tessa Holloway', null],
    ]);
  });
});
