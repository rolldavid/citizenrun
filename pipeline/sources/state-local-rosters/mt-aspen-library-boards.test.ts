import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MT_ASPEN_LIBRARY_BOARDS,
  MT_ASPEN_POSITIONS_URL,
  MT_ELECTED_LIBRARY_DISTRICTS,
  parseMtAspenPositionsHtml,
  readMtAspenLibraryBoards,
} from './mt-aspen-library-boards.ts';
import { rowCarriesContact } from './types.ts';

const READ_ON = '2026-12-29';

function makeAspenTableHtml(rows: readonly (readonly [string, string, string, string])[]): string {
  const body = rows
    .map(
      ([name, position, library, role]) =>
        `<tr><td>${name}</td><td>${position}</td><td>${library}</td><td>${role}</td></tr>`,
    )
    .join('\n');
  return `
    <html>
      <body>
        <table>
          <thead>
            <tr><th>Name</th><th>Position</th><th>Library</th><th>Role</th></tr>
          </thead>
          <tbody>
            ${body}
          </tbody>
        </table>
      </body>
    </html>
  `;
}

function mockContext(html: string): {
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
      const buf = Buffer.from(html, 'utf8');
      const meta: StreamMeta = {
        status: 200,
        contentType: 'text/html',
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
  const ctx = {
    today: READ_ON,
    now: new Date('2026-12-29T12:00:00Z'),
    fetcher,
    bucket: { put: bucketPutSpy, getBytes: vi.fn() },
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
  } as unknown as RunContext;
  return { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy };
}

describe('Montana State Library ASPeN elected library districts reader', () => {
  it('maps the three elected library districts with North Valley verified in Ravalli County', () => {
    expect(MT_ELECTED_LIBRARY_DISTRICTS).toEqual([
      {
        aspenName: 'North Lake County Public Library',
        unitName: 'North Lake County Public Library District',
        county: 'Lake',
        unitKey: 'census:236782',
      },
      {
        aspenName: 'North Valley Public Library',
        unitName: 'North Valley Independent Library District',
        county: 'Ravalli',
        unitKey: 'census:236794',
      },
      {
        aspenName: 'Plains Public Library District',
        unitName: 'Plains Public Library District',
        county: 'Sanders',
        unitKey: 'census:220169',
      },
    ]);
  });

  it('keeps only the 3 elected library districts and only Board Chair / Board Member (Public Library) roles, excluding directors, staff, and appointed libraries', () => {
    const html = makeAspenTableHtml([
      // North Lake County Public Library (elected)
      ['Jordan Ellis', 'Trustee', 'North Lake County Public Library', 'Board Chair'],
      [
        'Priya Nair',
        'Trustee',
        'North Lake County Public Library',
        'Board Member (Public Library)',
      ],
      // Staff and Director on an elected library district -> MUST be excluded
      [
        'Owen Gallagher',
        'Library Director',
        'North Lake County Public Library',
        'Library Director',
      ],
      ['Samira Haddad', 'Youth Services Librarian', 'North Lake County Public Library', 'Staff'],
      [
        'Gavin Porter',
        'Library Director',
        'North Lake County Public Library',
        'Board Member (Public Library)',
      ],
      // North Valley Public Library (elected, Ravalli County)
      ['Mercer, Caleb', 'Trustee', 'North Valley Public Library', 'Board Chair'],
      ['Naomi Bennett', 'Trustee', 'North Valley Public Library', 'Board Member (Public Library)'],
      // Plains Public Library District (elected, Sanders County)
      ['Clara Vance', 'Trustee', 'Plains Public Library District', 'Board Chair'],
      [
        'Devon Brooks',
        'Trustee',
        'Plains Public Library District',
        'Board Member (Public Library)',
      ],
      // Appointed municipal/county libraries -> MUST be excluded
      ['Tessa Holloway', 'Trustee', 'Bozeman Public Library', 'Board Chair'],
      ['Hannah Alvarez', 'Trustee', 'Missoula Public Library', 'Board Member (Public Library)'],
      ['Samuel Osei', 'Trustee', 'Billings Public Library', 'Board Member (Public Library)'],
    ]);

    const parsed = parseMtAspenPositionsHtml(html, {
      sourceUrl: MT_ASPEN_POSITIONS_URL,
      readOn: READ_ON,
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.skippedOtherLibraries).toBe(3);
    expect(parsed?.skippedNonBoardRoles).toBe(3);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.holder?.full,
        r.role,
        r.selection,
        r.termStart,
        r.termEnd,
        r.asOf,
      ]),
    ).toEqual([
      [
        'North Lake County Public Library District',
        'Lake',
        'Jordan Ellis',
        'Board Chair',
        'elected',
        null,
        null,
        null,
      ],
      [
        'North Lake County Public Library District',
        'Lake',
        'Priya Nair',
        'Board Member',
        'elected',
        null,
        null,
        null,
      ],
      [
        'North Valley Independent Library District',
        'Ravalli',
        'Caleb Mercer',
        'Board Chair',
        'elected',
        null,
        null,
        null,
      ],
      [
        'North Valley Independent Library District',
        'Ravalli',
        'Naomi Bennett',
        'Board Member',
        'elected',
        null,
        null,
        null,
      ],
      [
        'Plains Public Library District',
        'Sanders',
        'Clara Vance',
        'Board Chair',
        'elected',
        null,
        null,
        null,
      ],
      [
        'Plains Public Library District',
        'Sanders',
        'Devon Brooks',
        'Board Member',
        'elected',
        null,
        null,
        null,
      ],
    ]);
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('streams the ASPeN Positions page strictly in memory via transientStream', async () => {
    const html = makeAspenTableHtml([
      ['Jordan Ellis', 'Trustee', 'Plains Public Library District', 'Board Chair'],
    ]);
    const { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy } = mockContext(html);

    const read = await readMtAspenLibraryBoards(ctx);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(MT_ASPEN_LIBRARY_BOARDS.key);
    expect(read.rows).toHaveLength(1);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(bucketPutSpy).not.toHaveBeenCalled();
    expect(requests).toHaveLength(1);
    expect(requests[0]?.transientStream).toBe(true);
  });
});
