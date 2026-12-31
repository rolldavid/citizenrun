import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MA_DLS_DATA_URL,
  MA_DLS_DEFAULT_DEPARTMENTS,
  MA_DLS_HOUSING_AUTHORITY_DEPT,
  MA_DLS_OFFICIALS,
  MA_DLS_SEARCH_URL,
  buildMaDlsPostBody,
  extractMaDlsDepartmentIds,
  parseMaDlsDate,
  parseMaDlsJson,
  projectSafeMaDlsRecord,
  readMaDlsOfficials,
} from './ma-dls-officials.ts';
import { rowCarriesContact } from './types.ts';

const DAY = '2026-12-24';

function makeRawDlsRecord(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    JurCode: '001',
    JurName: 'Town of Amherst',
    DeptTypeName: 'Select Board',
    FunctionalRoleName: 'Chair',
    PositionName: 'Select Board Member',
    PersonCompleteName: 'Hannah Alvarez',
    TermInfoTypeDesc: 'Elected',
    ElectionDate: '2025-05-06T00:00:00',
    TermExpiresDate: '2028-05-02T00:00:00',
    // Sensitive contact/PII columns returned by the endpoint that MUST be stripped in memory
    Email: 'hannah.home@private.example.org',
    BusinessEmail: 'selectboard@amherst.example.gov',
    Phone: '(413) 555-0192',
    HomePhone: '(413) 555-0100',
    HomeAddress: '19 Maple Lane, Amherst, MA 01002',
    MailingAddress: 'P.O. Box 44, Amherst, MA 01002',
    DateOfBirth: '1979-04-12',
    VoterId: 'MA-99887766',
    ...overrides,
  };
}

function mockContext(
  handler: (
    req: FetchRequest,
  ) => { status: number; body: string; contentType?: string } | { kind: 'refused' },
): {
  ctx: RunContext;
  requests: FetchRequest[];
  fetchSpy: ReturnType<typeof vi.fn>;
  downloadSpy: ReturnType<typeof vi.fn>;
  bucketPutSpy: ReturnType<typeof vi.fn>;
  logCalls: unknown[];
} {
  const requests: FetchRequest[] = [];
  const fetchSpy = vi.fn();
  const downloadSpy = vi.fn();
  const bucketPutSpy = vi.fn();
  const logCalls: unknown[] = [];
  const fetcher: Fetcher = {
    fetch: fetchSpy,
    download: downloadSpy,
    stream: async (req, consume): Promise<StreamResult> => {
      requests.push(req);
      const reply = handler(req);
      if ('kind' in reply) return { kind: 'challenge', status: 403 };
      const buf = Buffer.from(reply.body, 'utf8');
      const meta: StreamMeta = {
        status: reply.status,
        contentType: reply.contentType ?? 'application/json',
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
    today: DAY,
    now: new Date('2026-12-24T12:00:00Z'),
    fetcher,
    bucket: { put: bucketPutSpy, getBytes: vi.fn() },
    log: {
      info: (...args: unknown[]) => logCalls.push(args),
      warn: (...args: unknown[]) => logCalls.push(args),
      error: (...args: unknown[]) => logCalls.push(args),
    },
  } as unknown as RunContext;
  return { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy, logCalls };
}

describe('Massachusetts DLS Municipal Officials reader', () => {
  it('projects only allowlisted public fields and immediately discards all PII columns in memory', () => {
    const raw = makeRawDlsRecord();
    const projected = projectSafeMaDlsRecord(raw);
    expect(projected).toEqual({
      jurCode: '001',
      jurName: 'Town of Amherst',
      deptTypeName: 'Select Board',
      functionalRoleName: 'Chair',
      positionName: 'Select Board Member',
      personName: 'Hannah Alvarez',
      termInfoTypeDesc: 'Elected',
      electionDate: '2025-05-06T00:00:00',
      termExpiresDate: '2028-05-02T00:00:00',
    });
    expect(JSON.stringify(projected)).not.toMatch(
      /Email|Phone|Address|Maple|01002|1979|MA-99887766|555-/iu,
    );
  });

  it('builds the DataTables form POST body, queries department 185 for housing authorities, and parses multiple date formats', () => {
    expect(MA_DLS_HOUSING_AUTHORITY_DEPT).toBe('185');
    expect(MA_DLS_DEFAULT_DEPARTMENTS).toContain('185');
    expect(MA_DLS_DEFAULT_DEPARTMENTS).not.toContain('640');

    const body = buildMaDlsPostBody({ departmentId: '610' });
    const params = new URLSearchParams(body);
    expect(params.get('length')).toBe('20000');
    expect(params.get('columns[0][data]')).toBe('JurName');
    expect(params.get('columns[4][data]')).toBe('PersonCompleteName');
    expect(params.get('filters[SelectedJurisdictionGroups][]')).toBe('35');
    expect(params.get('filters[SelectedDepartments][]')).toBe('610');

    expect(parseMaDlsDate('2028-05-02T00:00:00')).toBe('2028-05-02');
    expect(parseMaDlsDate('5/15/2027')).toBe('2027-05-15');
    expect(parseMaDlsDate('/Date(1809475200000)/')).toBe('2027-05-05');
    expect(parseMaDlsDate('2027')).toBe('2027');
    expect(parseMaDlsDate('not-a-date')).toBeNull();
  });

  it('filters to unexpired elected non-staff officials and strips all contact PII', () => {
    const payload = {
      FilterTable: {
        recordsTotal: 6,
        data: [
          makeRawDlsRecord(),
          makeRawDlsRecord({
            JurName: 'City of Northampton',
            DeptTypeName: 'Library Trustees',
            FunctionalRoleName: 'Member',
            PositionName: 'Library Trustee',
            PersonCompleteName: 'Samuel Osei',
            TermExpiresDate: '06/30/2027',
          }),
          // Appointed official -> skipped
          makeRawDlsRecord({
            PositionName: 'Town Treasurer',
            PersonCompleteName: 'Appointed Person',
            TermInfoTypeDesc: 'Appointed',
          }),
          // Blank election status -> withheld
          makeRawDlsRecord({
            PositionName: 'Planning Board Member',
            PersonCompleteName: 'Unflagged Person',
            TermInfoTypeDesc: '',
          }),
          // Staff title inside an elected department -> skipped
          makeRawDlsRecord({
            PositionName: 'Town Administrator',
            PersonCompleteName: 'Staff Manager',
          }),
          // Expired term (>1 year old) -> skipped
          makeRawDlsRecord({
            PersonCompleteName: 'Expired Member',
            TermExpiresDate: '2025-04-30',
          }),
        ],
      },
    };

    const parsed = parseMaDlsJson(payload, { sourceUrl: MA_DLS_SEARCH_URL, readOn: DAY });
    expect(parsed).not.toBeNull();
    expect(parsed?.skippedNotElected).toBe(2);
    expect(parsed?.skippedStaff).toBe(1);
    expect(parsed?.skippedExpired).toBe(1);
    expect(parsed?.rows).toHaveLength(2);

    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.bodyName,
        r.holder?.full,
        r.role,
        r.termEnd,
      ]),
    ).toEqual([
      ['Amherst', 'Select Board Member', 'Select Board', 'Hannah Alvarez', 'Chair', '2028-05-02'],
      ['Northampton', 'Library Trustee', 'Library Trustees', 'Samuel Osei', 'Member', '2027-06-30'],
    ]);

    const serialized = JSON.stringify(parsed?.rows);
    expect(serialized).not.toMatch(
      /example\.org|example\.gov|413|555-|Maple|Box 44|1979|MA-9988/iu,
    );
    expect(parsed?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('reads department-by-department strictly in memory without writing raw PII to bucket or logs', async () => {
    const searchHtml = `<select id="SelectedDepartments">
      <option value="100">Select Board</option>
      <option value="610">Library Trustees</option>
    </select>`;
    expect(extractMaDlsDepartmentIds(searchHtml)).toEqual(['100', '610']);

    const { ctx, requests, fetchSpy, downloadSpy, bucketPutSpy, logCalls } = mockContext((req) => {
      if (req.url === MA_DLS_SEARCH_URL) {
        return { status: 200, body: searchHtml, contentType: 'text/html' };
      }
      const bodyStr = req.body ? new TextDecoder().decode(req.body) : '';
      if (bodyStr.includes('610')) {
        return {
          status: 200,
          body: JSON.stringify({
            FilterTable: {
              recordsTotal: 1,
              data: [
                makeRawDlsRecord({
                  JurName: 'Town of Concord',
                  DeptTypeName: 'Library Trustees',
                  PositionName: 'Library Trustee',
                  PersonCompleteName: 'Nadia Patel',
                  Email: 'nadia.secret@example.net',
                  Phone: '(978) 555-0188',
                  HomeAddress: '55 Elm St, Concord, MA 01742',
                }),
              ],
            },
          }),
        };
      }
      return {
        status: 200,
        body: JSON.stringify({
          FilterTable: { recordsTotal: 1, data: [makeRawDlsRecord()] },
        }),
      };
    });

    const result = await readMaDlsOfficials(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;

    expect(result.directory).toBe(MA_DLS_OFFICIALS.key);
    expect(result.rows.map((r) => r.holder?.full)).toEqual(['Hannah Alvarez', 'Nadia Patel']);
    // Strictly in-memory streaming: never calls fetch(), download(), or bucket.put(), never sends Cookie header
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(downloadSpy).not.toHaveBeenCalled();
    expect(bucketPutSpy).not.toHaveBeenCalled();
    expect(requests.every((r) => r.transientStream === true)).toBe(true);
    expect(
      requests.every(
        (r) => !Object.keys(r.headers ?? {}).some((h) => h.toLowerCase() === 'cookie'),
      ),
    ).toBe(true);
    expect(JSON.stringify(logCalls)).not.toMatch(/secret@|555-|Maple|Elm St|01742/iu);
    expect(JSON.stringify(result)).not.toMatch(/secret@|555-|Maple|Elm St|01742/iu);
  });

  it('handles malformed JSON, empty responses, and host refusals resiliently', async () => {
    expect(
      parseMaDlsJson({ unexpected: true }, { sourceUrl: MA_DLS_SEARCH_URL, readOn: DAY }),
    ).toBeNull();
    expect(parseMaDlsJson(null, { sourceUrl: MA_DLS_SEARCH_URL, readOn: DAY })).toBeNull();

    const { ctx } = mockContext((req) => {
      if (req.url === MA_DLS_DATA_URL) return { status: 200, body: '{broken-json' };
      return { kind: 'refused' };
    });
    const bad = await readMaDlsOfficials(ctx, { departments: ['100'] });
    expect(bad).toEqual({
      kind: 'fetch_error',
      directory: MA_DLS_OFFICIALS.key,
      url: MA_DLS_DATA_URL,
    });
  });
});
