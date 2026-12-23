import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { Fetcher, FetchRequest } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, memoryBucket } from '../../../testing/filings.ts';
import { readParts } from '../../state-files.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { AdapterContext, ParseContext, RawPart } from '../../types.ts';
import {
  MT_LIST_URL,
  MT_SOS_COLUMNS,
  MT_SOS_PERSONAL_COLUMNS,
  MT_SOS_SOURCE_ID,
  combineMtParts,
  mtPartUrl,
  mtSos,
  parseMtLists,
} from './adapter.ts';

const LIST = readFileSync(join(import.meta.dirname, '__fixtures__', 'mt-sos-2026-12-08.csv'));
const EMPTY: ParseContext = {
  state: 'MT',
  today: '2026-12-08',
  checkedAt: '2026-12-08T00:00:00.000Z',
  jurisdictions: [],
  districts: [],
  offices: [],
  elections: [],
  tracks: [],
  officeholders: [],
};
const BOM = String.fromCharCode(0xfeff);
const PRIMARY = 'https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx?e=450002928';
const GENERAL = 'https://candidatefiling.mt.gov/candidatefiling/CandidateList.aspx?e=450002987';
const PRIMARY_LABEL = 'FEDERAL PRIMARY 2026, Primary Election: June 2, 2026';
const GENERAL_LABEL = 'FEDERAL GENERAL 2026, General Election: November 3, 2026';

/** An export with the portal's header and these rows; contact cells hold fixture text. */
function exportOf(rows: readonly (readonly string[])[], head = MT_SOS_COLUMNS): Uint8Array {
  const line = (cells: readonly string[]) => cells.map((c) => `"${c}"`).join(',');
  return new TextEncoder().encode(`${BOM}${[line(head), ...rows.map(line)].join('\r\n')}\r\n`);
}

function fixtureRow(name: string, status: string): string[] {
  return [
    status,
    'Senate',
    'SENATE DISTRICT 1',
    'STATE SENATOR DISTRICT 1',
    'REGULAR',
    '4',
    name,
    'ZZ-MAILING-FIXTURE',
    'ZZ-CONTACT-FIXTURE',
    'ZZ-PHONE-FIXTURE',
    '3/4/2026 9:17:05 AM',
    'REP',
    '1',
  ];
}

function part(url: string, label: string, body: Uint8Array): RawPart {
  return { url, label, fetchedAt: '2026-12-08T06:13:31.000Z', body };
}

function rowsOf(name: string, kind?: string) {
  return parseMtLists(LIST).rows.filter(
    (filing) => filing.row.name === name && (kind === undefined || filing.electionKind === kind),
  );
}

describe('the Montana candidate lists', () => {
  it('combines the exports by address and drops the contact columns', () => {
    const a = part(PRIMARY, PRIMARY_LABEL, exportOf([fixtureRow('Fixture Person', 'FILED')]));
    const b = part(GENERAL, GENERAL_LABEL, exportOf([fixtureRow('Other Person', 'FILED')]));
    const body = Buffer.from(combineMtParts([b, a])).toString('utf8');
    expect(Buffer.from(combineMtParts([a, b])).equals(Buffer.from(body))).toBe(true);
    const lines = body.trim().split('\r\n');
    expect(lines[0]).toBe(
      '"PartUrl","PartLabel","Status","District Type","District","Race","Term Type","Term Length","Name","Filing Date","Party Preference","Ballot Order"',
    );
    expect(lines).toHaveLength(3);
    expect(lines[1]).toContain(PRIMARY);
    expect(body).not.toMatch(/ZZ-(MAILING|CONTACT|PHONE)-FIXTURE/u);
    for (const column of MT_SOS_PERSONAL_COLUMNS) {
      expect(lines[0]).not.toContain(column);
    }
  });

  it('refuses a part that is not the export', () => {
    expect(() =>
      combineMtParts([part(PRIMARY, PRIMARY_LABEL, exportOf([], ['Name', 'Race']))]),
    ).toThrow(FilingFormatError);
    expect(() =>
      combineMtParts([part(PRIMARY, PRIMARY_LABEL, new TextEncoder().encode('<html></html>'))]),
    ).toThrow(FilingFormatError);
    expect(() => parseMtLists(exportOf([fixtureRow('Fixture Person', 'FILED')]))).toThrow(
      FilingFormatError,
    );
  });

  it('gives allow-listed rows citing their own export, with no personal data', () => {
    const result = mtSos.parse(LIST, EMPTY);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(15);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect([PRIMARY, GENERAL]).toContain(filing.row.source_url);
      expect(filing.officeHint).toBeNull();
      expect(filing.row.name.startsWith('*')).toBe(false);
    }
    expectNoPersonalData(result.rows);
    expect(result.statusLabels).toEqual([
      'FILED',
      'NOMINATED',
      'PENDING PETITION',
      'REMOVED',
      'WITHDRAWN',
      'Withdrawn',
    ]);
  });

  it('dates each row by its export and reads the filing day', () => {
    const [bankhead] = rowsOf('ALANI BANKHEAD');
    expect(bankhead?.row.election_date).toBe('2026-06-02');
    expect(bankhead?.electionKind).toBe('primary');
    expect(bankhead?.row.filed_on).toBe('2026-02-26');
    expect(bankhead?.row.district_text).toBeNull();
    expect(bankhead?.row.party).toBe('democratic');
    const [alme] = rowsOf('KURT ALME');
    expect(alme?.row.election_date).toBe('2026-11-03');
    expect(alme?.electionKind).toBe('general');
    const [mercer] = rowsOf('JOHN A MERCER');
    expect(mercer?.row.office_text).toBe('DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED');
    expect(mercer?.row.district_text).toBe('JUDICIAL DISTRICT 20');
    expect(mercer?.row.party).toBeNull();
  });

  it('maps the portal statuses', () => {
    expect(rowsOf('ALANI BANKHEAD')[0]?.row.status).toBe('advanced');
    expect(rowsOf('LEE CALHOUN')[0]?.row.status).toBe('filed');
    expect(rowsOf('SETH BODNAR', 'primary')[0]?.row.status).toBe('filed');
    expect(rowsOf('SETH BODNAR', 'general')[0]?.row.status).toBe('filed');
    expect(rowsOf('SETH BODNAR', 'general')[0]?.row.party).toBe('independent');
    expect(rowsOf('STEVE DAINES')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('BROOKE WINTERS')[0]?.row.status).toBe('withdrawn');
    expect(rowsOf('LYLE HEDIN')[0]?.row.status).toBe('disqualified');
    expect(rowsOf('DAVE VON ESCHEN')[0]?.row.status).toBe('withdrawn');
  });

  it('counts a row with an unknown status as an error', () => {
    const body = combineMtParts([
      part(PRIMARY, PRIMARY_LABEL, exportOf([fixtureRow('Fixture Person', 'CERTIFIED LATER')])),
    ]);
    const result = parseMtLists(body);
    expect(result.rows).toHaveLength(0);
    expect(result.errors).toBe(1);
  });

  it('parses numeric MM/DD/YYYY election dropdown labels', () => {
    const body = combineMtParts([
      part(
        PRIMARY,
        'FEDERAL PRIMARY 2026 (06/02/2026) (Primary)',
        exportOf([fixtureRow('Avery Fixture', 'FILED')]),
      ),
      part(
        GENERAL,
        'FEDERAL GENERAL 2026 (11/03/2026) (General)',
        exportOf([fixtureRow('Morgan Sample', 'NOMINATED')]),
      ),
    ]);
    const result = parseMtLists(body);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(2);
    expect(result.rows[0]).toMatchObject({
      electionKind: 'primary',
      row: { name: 'Avery Fixture', election_date: '2026-06-02', status: 'filed' },
    });
    expect(result.rows[1]).toMatchObject({
      electionKind: 'general',
      row: { name: 'Morgan Sample', election_date: '2026-11-03', status: 'advanced' },
    });
  });

  it('fetches elections over plain HTTP ASP.NET postback and strips contact columns before storage', async () => {
    const exportTarget =
      'ctl00$ContentPlaceHolder1$grdCandidates$ctl00$ctl02$ctl00$ExportToCsvButton';
    const pageHtml = (id: string) =>
      `<!doctype html><html><body><form method="post" action="CandidateList.aspx?e=${id}">
        <input type="hidden" name="__VIEWSTATE" value="state-${id}" />
        <input type="hidden" name="__VIEWSTATEGENERATOR" value="gen-${id}" />
        <input type="hidden" name="__EVENTVALIDATION" value="val-${id}" />
        <select name="ctl00$ContentPlaceHolder1$ddlElection" id="ddlElection">
          <option value="450002928"${id === '450002928' ? ' selected="selected"' : ''}>FEDERAL PRIMARY 2026 (06/02/2026) (Primary)</option>
          <option value="450002987"${id === '450002987' ? ' selected="selected"' : ''}>FEDERAL GENERAL 2026 (11/03/2026) (General)</option>
        </select>
        <input type="button" name="${exportTarget}" title="Export to CSV" />
      </form></body></html>`;

    const primaryCsv = exportOf([fixtureRow('Avery Fixture', 'FILED')]);
    const generalCsv = exportOf([fixtureRow('Morgan Sample', 'NOMINATED')]);
    const seenPosts: string[] = [];

    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected fetch')),
      download: () => Promise.reject(new Error('unexpected download')),
      async stream(req: FetchRequest, handler) {
        let bytes: Uint8Array;
        let contentType = 'text/html; charset=utf-8';
        let finalUrl = req.url;
        if (req.method === 'GET' && req.url === MT_LIST_URL) {
          bytes = new TextEncoder().encode(pageHtml('450002928'));
          finalUrl = mtPartUrl('450002928');
        } else if (req.method === 'GET' && req.url === mtPartUrl('450002928')) {
          bytes = new TextEncoder().encode(pageHtml('450002928'));
        } else if (req.method === 'GET' && req.url === mtPartUrl('450002987')) {
          bytes = new TextEncoder().encode(pageHtml('450002987'));
        } else if (req.method === 'POST') {
          const posted = Buffer.from(req.body ?? []).toString('utf8');
          seenPosts.push(posted);
          expect(posted).toContain(encodeURIComponent(exportTarget));
          bytes = req.url.includes('450002928') ? primaryCsv : generalCsv;
          contentType = 'text/csv; charset=utf-8';
        } else {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        const outcome = await handler(Readable.from([Buffer.from(bytes)]), {
          status: 200,
          contentType,
          contentLength: bytes.byteLength,
          contentRange: null,
          etag: null,
          lastModified: null,
        });
        return {
          kind: 'streamed',
          status: 200,
          finalUrl,
          bytes: bytes.byteLength,
          sha256: '0'.repeat(64),
          aborted: outcome === 'abort',
        };
      },
    };

    const bucket = memoryBucket();
    const ctx = {
      run: {
        bucket,
        fetcher,
        now: new Date('2026-12-22T12:00:00.000Z'),
        today: '2026-12-22',
      },
      parse: EMPTY,
    } as unknown as AdapterContext;

    const snapshot = await mtSos.fetch(ctx);
    expect(snapshot).not.toBeNull();
    if (snapshot === null) return;
    expect(seenPosts).toHaveLength(2);
    const savedParts = await readParts(bucket, MT_SOS_SOURCE_ID);
    expect(Object.keys(savedParts).sort()).toEqual([PRIMARY, GENERAL]);

    const stored = await bucket.getBytes(snapshot.bodyKey);
    expect(stored).not.toBeNull();
    const text = Buffer.from(stored ?? []).toString('utf8');
    expect(text).not.toMatch(/ZZ-(MAILING|CONTACT|PHONE)-FIXTURE/u);
    const parsed = mtSos.parse(stored ?? new Uint8Array(), EMPTY);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows.map((r) => r.row.name)).toEqual(['Avery Fixture', 'Morgan Sample']);
  });

  it('maps a portal challenge to FilingFetchError(challenge)', async () => {
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('unexpected')),
      download: () => Promise.reject(new Error('unexpected')),
      stream: () => Promise.resolve({ kind: 'challenge', status: 403, marker: 'cloudflare' }),
    };
    const ctx = {
      run: {
        bucket: memoryBucket(),
        fetcher,
        now: new Date('2026-12-22T12:00:00.000Z'),
        today: '2026-12-22',
      },
      parse: EMPTY,
    } as unknown as AdapterContext;

    await expect(mtSos.fetch(ctx)).rejects.toMatchObject({
      name: FilingFetchError.name,
      reason: 'challenge',
    });
  });
});
