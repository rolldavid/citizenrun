import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { createMemoryBucket } from '../../../testing/memory-bucket.ts';
import type { FetchRequest, Fetcher, StreamResult } from '../../../lib/fetch/types.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseContext, RawPart } from '../../types.ts';
import {
  CO_TRACER_HEADERS_TIMEOUT_MS,
  CO_TRACER_SEARCH_URL,
  combineCoTracerParts,
  coTracerCandidates,
  extractTracerStatuses,
  parseCoTracerLists,
} from './adapter.ts';

const LIST = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'co-tracer-candidates-2026-12-08.csv'),
);
const EMPTY: ParseContext = {
  state: 'CO',
  today: '2026-12-08',
  checkedAt: '2026-12-08T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};
const SEARCH = 'https://tracer.sos.colorado.gov/PublicSite/Search.aspx';
const HEAD =
  '"CandidateName","Party","ElectionYear","Jurisdiction","Office","District","CampaignStatus","CandidateStatus","CandidateID"';

function part(label: string, lines: readonly string[]): RawPart {
  return {
    url: SEARCH,
    label,
    fetchedAt: '2026-12-08T06:15:15.000Z',
    body: new TextEncoder().encode(`${[HEAD, ...lines].join('\r\n')}\r\n`),
  };
}

function rowsOf(name: string) {
  return parseCoTracerLists(LIST).rows.filter((filing) => filing.row.name === name);
}

describe('the Colorado TRACER candidate registrations', () => {
  it('combines the exports by address and label, reading a quote the export does not double', () => {
    const a = part('election year 2026', [
      '"DOE, JANE "JJ"","Democratic","2026","DENVER","Sheriff","","Active","Active","1"',
    ]);
    const b = part('election year 2024', [
      '"ROE, RICHARD","Republican","2024","STATEWIDE","Colorado Senate","Senate District 1","Inactive","Terminated","2"',
    ]);
    const body = Buffer.from(combineCoTracerParts([a, b])).toString('utf8');
    expect(Buffer.from(combineCoTracerParts([b, a])).equals(Buffer.from(body))).toBe(true);
    const lines = body.trim().split('\r\n');
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain('"election year 2024","ROE, RICHARD"');
    expect(lines[2]).toContain('"DOE, JANE ""JJ"""');
    const [doe] = parseCoTracerLists(new TextEncoder().encode(body)).rows.filter(
      (filing) => filing.row.office_text === 'Sheriff, DENVER',
    );
    expect(doe?.row.name).toBe('DOE, JANE "JJ"');
  });

  it('refuses a part that is not the export', () => {
    expect(() => combineCoTracerParts([part('x', ['"a","b"'])])).toThrow(FilingFormatError);
    expect(() =>
      combineCoTracerParts([
        { ...part('x', []), body: new TextEncoder().encode('<html>blocked</html>') },
      ]),
    ).toThrow(FilingFormatError);
  });

  it('gives allow-listed registrations citing the search, with no personal data', () => {
    const result = coTracerCandidates.parse(LIST, EMPTY);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(12);
    expect(result.withheld).toBe(2);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.source_url).toBe(SEARCH);
      expect(filing.row.status).toBe('committee_registered');
      expect(filing.row.filed_on).toBeNull();
      expect(filing.officeHint).toBeNull();
    }
    expectNoPersonalData(result.rows);
    expect(result.statusLabels).toEqual(['Active', 'Terminated']);
  });

  it("dates a registration by its year's November general, a judge's as retention", () => {
    const [governor] = rowsOf('ARCHULETA, NATHANIEL');
    expect(governor?.row.election_date).toBe('2026-11-03');
    expect(governor?.electionKind).toBe('general');
    expect(governor?.row.jurisdiction_text).toBeNull();
    expect(governor?.row.party).toBe('independent');
    expect(governor?.row.last_name).toBe('ARCHULETA');
    const [senator] = rowsOf('ABSHIER, NATALIE');
    expect(senator?.row.election_date).toBe('2024-11-05');
    expect(senator?.row.district_text).toBe('Senate District 23');
    expect(senator?.row.office_text).toBe('Colorado Senate, Senate District 23');
    expect(rowsOf('ALEXANDER, WILLIAM')[0]?.electionKind).toBe('retention');
    expect(rowsOf('BOATRIGHT, BRIAN')[0]?.electionKind).toBe('retention');
    const [sheriff] = rowsOf('BOSTON, JASON');
    expect(sheriff?.row.jurisdiction_text).toBe('EAGLE');
    expect(sheriff?.row.office_text).toBe('Sheriff, EAGLE');
    expect(sheriff?.row.status).toBe('committee_registered');
    expect(rowsOf('ABBLETT, JOSHUA')[0]?.row.party).toBe('green');
  });

  it('withholds special district and even-year school board registrations, but emits odd-year school boards', () => {
    expect(rowsOf('AMEN, BLAKE')).toHaveLength(0);
    expect(rowsOf('BOLITHO, SCOTT')).toHaveLength(0);
    const oddSchool = combineCoTracerParts([
      part('election year 2027', [
        '"VANCE, JORDAN","Non-Partisan","2027","BOULDER","SCHOOL BOARD DIRECTOR","BOULDER VALLEY RE-2","Active","Active","20270001"',
      ]),
    ]);
    const parsed = parseCoTracerLists(oddSchool);
    expect(parsed.errors).toBe(0);
    expect(parsed.withheld).toBe(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.election_date).toBe('2027-11-02');
    expect(parsed.rows[0]?.row.name).toBe('VANCE, JORDAN');
  });

  it('fetches TRACER search and CSV export for active and terminated statuses separately', async () => {
    const landingHtml = `<html><body>
      <input type="hidden" name="__VIEWSTATE" value="vs0" />
      <select name="ctl00$Content$lstElectionYear"><option value="2027">2027</option></select>
      <select name="ctl00$Content$ddlStatus"><option value="1">Active</option><option value="2">Terminated</option></select>
      <input type="submit" name="ctl00$Content$btnSearch" value="Search" />
    </body></html>`;
    const resultsHtml = `<html><body>
      <input type="hidden" name="__VIEWSTATE" value="vs1" />
      <input type="image" name="ucExport:ibtnCSV" />
    </body></html>`;
    const activeCsv = `${HEAD}\r\n"BROOKS, TAYLOR","Non-Partisan","2027","DENVER","SCHOOL BOARD DIRECTOR","DENVER 1","Active","Active","20270002"\r\n`;
    const terminatedCsv = `${HEAD}\r\n"QUINN, CASEY","Non-Partisan","2027","ARAPAHOE","SCHOOL BOARD DIRECTOR","CHERRY CREEK 5","Inactive","Terminated","20270003"\r\n`;

    const bodies: string[] = [];
    const timeouts: (number | undefined)[] = [];
    let lastStatus = '1';
    const fetcher = {
      userAgent: 'test-agent',
      async stream(
        req: FetchRequest,
        consume: (
          body: Readable,
          meta: { status: number; finalUrl: string; contentType: string | null },
        ) => Promise<'done' | 'abort'>,
      ): Promise<StreamResult> {
        timeouts.push(req.headersTimeoutMs);
        let payload: string;
        if (req.method === 'GET') {
          payload = landingHtml;
        } else {
          const bodyStr = req.body !== undefined ? Buffer.from(req.body).toString('utf8') : '';
          bodies.push(bodyStr);
          if (bodyStr.includes('btnSearch')) {
            lastStatus = bodyStr.includes('ddlStatus=2') ? '2' : '1';
            payload = resultsHtml;
          } else {
            payload = lastStatus === '2' ? terminatedCsv : activeCsv;
          }
        }
        const buf = Buffer.from(payload, 'utf8');
        await consume(Readable.from([buf]), {
          status: 200,
          finalUrl: CO_TRACER_SEARCH_URL,
          contentType: 'text/plain',
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: CO_TRACER_SEARCH_URL,
          bytes: buf.byteLength,
          aborted: false,
        };
      },
    } as unknown as Fetcher;
    const bucket = createMemoryBucket();
    const ctx: AdapterContext = {
      run: {
        bucket,
        fetcher,
        now: new Date('2026-12-30T09:29:00.000Z'),
        today: '2026-12-30',
        runId: 'test-co-tracer',
        dryRun: false,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      } as unknown as AdapterContext['run'],
      parse: EMPTY,
      previous: null,
    };
    const snap = await coTracerCandidates.fetch(ctx);
    if (snap === null) {
      throw new Error('expected snapshot');
    }
    expect(bodies).toHaveLength(4);
    expect(timeouts).toEqual(Array(5).fill(CO_TRACER_HEADERS_TIMEOUT_MS));
    const saved = await bucket.getBytes(snap.bodyKey);
    if (saved === null) {
      throw new Error('expected saved snapshot body');
    }
    const parsed = parseCoTracerLists(saved);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows.map((r) => r.row.name).sort()).toEqual(['BROOKS, TAYLOR', 'QUINN, CASEY']);
    expect(FilingFetchError.name).toBe('FilingFetchError');
  });

  it('extracts live ddlStatus option values (1=Active, 4=Terminated) and advances minYear after November election day', async () => {
    const liveSelectHtml = `<html><body>
      <select name="_ctl0:Content:lstElectionYear">
        <option value="2026">2026</option>
        <option value="2027">2027</option>
        <option value="2028">2028</option>
      </select>
      <select name="_ctl0:Content:ddlStatus">
        <option value="Select all statuses...">Select all statuses...</option>
        <option value="1">Active</option>
        <option value="4">Terminated</option>
      </select>
      <input type="submit" name="_ctl0:Content:btnSearch" value="Search" />
    </body></html>`;
    expect(extractTracerStatuses(liveSelectHtml)).toEqual([
      { code: '1', label: 'active' },
      { code: '4', label: 'terminated' },
    ]);

    const queriedYears = new Set<string>();
    const queriedStatuses = new Set<string>();
    const resultsHtml = `<html><body><input type="hidden" name="__VIEWSTATE" value="vs1" /><input type="image" name="_ctl0:Content:ucExport:ibtnCSV" /></body></html>`;
    const csv2027 = `${HEAD}\r\n"MERCER, ALEX","Non-Partisan","2027","DENVER","SCHOOL BOARD DIRECTOR","DENVER 1","Active","Active","20270010"\r\n`;
    const fetcher = {
      userAgent: 'test-agent',
      async stream(
        req: FetchRequest,
        consume: (
          body: Readable,
          meta: { status: number; finalUrl: string; contentType: string | null },
        ) => Promise<'done' | 'abort'>,
      ): Promise<StreamResult> {
        let payload: string;
        if (req.method === 'GET') {
          payload = liveSelectHtml;
        } else {
          const params = new URLSearchParams(
            req.body !== undefined ? Buffer.from(req.body).toString('utf8') : '',
          );
          if (params.has('_ctl0:Content:btnSearch')) {
            queriedYears.add(params.get('_ctl0:Content:lstElectionYear') ?? '');
            queriedStatuses.add(params.get('_ctl0:Content:ddlStatus') ?? '');
            payload = resultsHtml;
          } else {
            payload = csv2027;
          }
        }
        const buf = Buffer.from(payload, 'utf8');
        await consume(Readable.from([buf]), {
          status: 200,
          finalUrl: CO_TRACER_SEARCH_URL,
          contentType: 'text/plain',
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl: CO_TRACER_SEARCH_URL,
          bytes: buf.byteLength,
          aborted: false,
        };
      },
    } as unknown as Fetcher;

    const bucket = createMemoryBucket();
    const ctx: AdapterContext = {
      run: {
        bucket,
        fetcher,
        now: new Date('2026-12-31T12:00:00.000Z'),
        today: '2026-12-31',
        runId: 'test-co-tracer-rollover',
        dryRun: false,
        log: { info: () => undefined, warn: () => undefined, error: () => undefined },
      } as unknown as AdapterContext['run'],
      parse: EMPTY,
      previous: null,
    };
    const snap = await coTracerCandidates.fetch(ctx);
    expect(snap).not.toBeNull();
    // 2026-11-03 has passed on 2026-12-31, so 2026 is skipped and only 2027/2028 are queried.
    expect([...queriedYears].sort()).toEqual(['2027', '2028']);
    expect([...queriedStatuses].sort()).toEqual(['1', '4']);
  });
});
