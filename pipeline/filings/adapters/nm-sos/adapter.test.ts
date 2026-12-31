import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult, TablePage } from '../../../lib/fetch/browser.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { FilingFormatError } from '../../types.ts';
import { nmParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  NM_COMBINED_COLUMNS,
  NM_EXPORT_BUTTON_TEXT,
  NM_HEADER_SELECTOR,
  NM_HOSTS,
  NM_LIST_URL,
  NM_SOS_COLUMNS,
  NM_SOS_CONTACT_COLUMNS,
  NM_SOS_LIVE_DEPS,
  combineNmList,
  createNmSos,
  nmElectionOfHeader,
  nmExportRecords,
  nmFiledOn,
  nmLastName,
  nmOfficeText,
  nmSos,
  parseNmList,
  resolveNmElection,
} from './adapter.ts';
import type { NmSosSession } from './adapter.ts';
import { NM_SOS_STATUS_MAP, nmParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'nm-sos-2026-12-09.csv'));
const ELECTION = '2026 General Election';
const HEADER_HTML =
  '<span id="MainContent_lblFormHeader">2026 General Election Contest/Candidate List</span>';

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[NM_COMBINED_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[NM_COMBINED_COLUMNS.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A stored body of the header and the given records, as `combineNmList` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [NM_COMBINED_COLUMNS, ...records].map((r) => `${line(r)}\r\n`).join(''),
  );
}

function escape(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/** The export as the portal writes it: an Excel HTML page with one table of the export columns. */
function exportHtml(records: readonly (readonly string[])[], header = NM_SOS_COLUMNS): Uint8Array {
  const head = header.map((c) => `<th scope="col">${escape(c)}</th>`).join('');
  const rows = records
    .map((r) => `<tr>${r.map((c) => `<td>${c === '' ? '&nbsp;' : escape(c)}</td>`).join('')}</tr>`)
    .join('\n');
  return new TextEncoder().encode(
    `<!DOCTYPE HTML PUBLIC "-//IETF//DTD HTML//EN">\n<html xmlns:x='urn:schemas-microsoft-com:office:excel'><body><table id="ctl00_MainContent_rgCandidate_ctl00"><thead><tr>${head}</tr></thead><tbody>\n${rows}\n</tbody></table></body></html>`,
  );
}

function recordOf(last: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'Last Name') === last);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

const parsed = parseNmList(LIST, nmParseContext);

function rowOf(name: string) {
  return parsed.rows.find((filing) => filing.row.name === name);
}

describe('the New Mexico adapter', () => {
  it('parses the saved list', () => {
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.row.source_url).toBe(NM_LIST_URL);
    }
    expect(parsed.rows.filter((filing) => filing.electionKind === 'retention')).toHaveLength(2);
    expect(parsed.rows.filter((filing) => filing.electionKind === 'general')).toHaveLength(18);
  });

  it('reads the row fields from their columns', () => {
    expect(rowOf('WILSON, REX A')?.row).toMatchObject({
      office_text: 'State Senator, DISTRICT 33, Lincoln',
      district_text: 'DISTRICT 33',
      jurisdiction_text: 'Lincoln',
      party: 'republican',
      filed_on: '2026-03-10',
      status: 'qualified',
    });
    expect(rowOf('MARKER, LARRY E')?.row).toMatchObject({
      office_text: 'United States Senator',
      district_text: null,
      jurisdiction_text: null,
      filed_on: '2026-03-17',
    });
    const retention = rowOf('PARNALL, WILLIAM EDWARD');
    expect(retention?.electionKind).toBe('retention');
    expect(retention?.row).toMatchObject({
      // The Contest already ends with the District, so the District is not repeated.
      office_text:
        'Judicial RetentionDistrict Court Judge SECOND JUDICIAL DISTRICT, DIVISION 01, Bernalillo',
      district_text: 'SECOND JUDICIAL DISTRICT, DIVISION 01',
      party: null,
    });
  });

  it('the filing date, the office text and the election come from their cells', () => {
    expect(nmFiledOn('2/3/2026 9:44:07 AM')).toBe('2026-02-03');
    expect(nmFiledOn('6/25/2026')).toBe('2026-06-25');
    expect(nmFiledOn('2/30/2026 9:44:07 AM')).toBeNull();
    expect(nmFiledOn('2026-02-03')).toBeNull();
    expect(nmOfficeText('State Representative', 'DISTRICT 4', 'San Juan')).toBe(
      'State Representative, DISTRICT 4, San Juan',
    );
    expect(nmOfficeText('Governor', '', '')).toBe('Governor');
    expect(resolveNmElection('2026 General Election', nmParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
    expect(resolveNmElection('2027 Regular Local Election', nmParseContext)).toEqual({
      date: '2027-11-02',
      kind: 'general',
    });
    expect(resolveNmElection('2026 Primary Election', nmParseContext)).toEqual({
      date: '2026-06-02',
      kind: 'primary',
    });
    expect(resolveNmElection('2028 Primary Election', nmParseContext)).toBeNull();
    expect(resolveNmElection('2026 Special Election', nmParseContext)).toBeNull();
    expect(resolveNmElection('General Election', nmParseContext)).toBeNull();
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'nm-sos-malformed.csv'));
    expect(() => parseNmList(malformed, nmParseContext)).toThrow(FilingFormatError);
    expect(() => parseNmList(body([]).slice(0, 20), nmParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    const page = new TextEncoder().encode('<html><body>502 Bad Gateway</body></html>');
    expect(() => parseNmList(page, nmParseContext)).toThrow(FilingFormatError);
    expect(() => combineNmList(ELECTION, page)).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    expect(NM_SOS_CONTACT_COLUMNS).toEqual([
      'Mailing Address',
      'Address',
      'City',
      'State',
      'Zip',
      'Phone',
      'Email',
    ]);
    const fixture = LIST.toString('utf8');
    expect(fixture).toContain('fixture@example.test');
    const text = JSON.stringify(parsed);
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Testville']) {
      expect(text).not.toContain(value);
    }
    // A one-row body with a phone the personal-data check matches, proving the columns are dropped.
    let marked = withField(recordOf('ALLEN'), 'Phone', '919-555-0100');
    for (const column of ['Mailing Address', 'Address']) {
      marked = withField(marked, column, '123 Fixture St, Testville, ZZ 00000');
    }
    marked = withField(withField(marked, 'City', 'Testville'), 'Email', 'fixture@example.test');
    const result = nmSos.parse(body([marked]), nmParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const one = JSON.stringify(result);
    for (const value of ['919-555-0100', '123 Fixture St', 'Testville', 'fixture@example.test']) {
      expect(one).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    expect(rowOf('STANSBURY, MELANIE ANN')?.row).toMatchObject({
      first_name: 'MELANIE',
      middle_name: 'ANN',
      last_name: 'STANSBURY',
      suffix: null,
    });
    expect(rowOf('WILSON, REX A')?.row).toMatchObject({
      first_name: 'REX',
      middle_name: 'A',
      last_name: 'WILSON',
    });
    // The list writes a suffix inside the Last Name cell.
    expect(rowOf('EVANS, INSLEY SR')?.row).toMatchObject({
      first_name: 'INSLEY',
      middle_name: null,
      last_name: 'EVANS',
    });
    expect(rowOf('EVANS, INSLEY SR')?.row.suffix).not.toBeNull();
    expect(rowOf('TREAT, MARTIN ROBERT SR')?.row).toMatchObject({
      first_name: 'MARTIN',
      middle_name: 'ROBERT',
      last_name: 'TREAT',
    });
    expect(rowOf('TOULOUSE OLIVER, MAGGIE')?.row).toMatchObject({
      first_name: 'MAGGIE',
      middle_name: null,
      last_name: 'TOULOUSE OLIVER',
    });
    expect(nmLastName('EVANS, SR')).toEqual({ last: 'EVANS', suffix: 'SR' });
    expect(nmLastName('SMITH JR.')).toEqual({ last: 'SMITH', suffix: 'JR' });
    expect(nmLastName('TOULOUSE OLIVER')).toEqual({ last: 'TOULOUSE OLIVER', suffix: null });
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual(['Disqualified', 'Qualified', 'Withdrawn']);
    for (const label of parsed.statusLabels) {
      const status = NM_SOS_STATUS_MAP.get(label.toLowerCase());
      expect(CandidacyStatusFromFilingSchema.parse(status)).toBe(status);
    }
    expect(rowOf('EVANS, INSLEY SR')?.row.status).toBe('disqualified');
    expect(rowOf('TOULOUSE OLIVER, MAGGIE')?.row.status).toBe('withdrawn');
    expect(rowOf('MARKER, LARRY E')?.row.status).toBe('qualified');
  });

  it('an unknown status label fails', () => {
    const certified = withField(recordOf('MONTOYA'), 'Status', 'Certified');
    const empty = withField(recordOf('MONTOYA'), 'Status', '');
    const result = nmSos.parse(body([certified, empty]), nmParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
    expect(result.statusLabels).toEqual(['Certified']);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual(['DEM', 'DTS', 'FWD', 'LIB', 'REP']);
    expect(parsed.partyLabels.map((label) => nmParty(label))).toEqual([
      'democratic',
      'independent',
      // Not an alias: the Forward Party's name in snake case.
      'forward',
      'libertarian',
      'republican',
    ]);
    expect(nmParty('')).toBeNull();
    expect(rowOf('THOMSON, DAVID K')?.row.party).toBeNull();
  });

  it('a row outside the rules keeps a null hint', () => {
    expect(rowOf('ALLEN, ELIZABETH K')?.officeHint).toBeNull();
    expect(rowOf('THOMSON, DAVID K')?.officeHint).toBeNull();
    const hint = (name: string) => rowOf(name)?.officeHint ?? null;
    expect(hint('WILSON, REX A')).toBe('nm-new-mexico-state-senate-district-33');
    expect(hint('ROSE, TIMOTHY L')).toBe(
      'nm-new-mexico-judge-of-the-tenth-judicial-district-court',
    );
    expect(hint('PARNALL, WILLIAM EDWARD')).toBe(
      'nm-bernalillo-county-judge-of-the-second-judicial-district-court',
    );
    // Two Senate seats, neither elected on the row's date in the context: the matcher takes it.
    expect(hint('MARKER, LARRY E')).toBeNull();
    // Catron County's commission is the template's placeholder: no rule places on it.
    expect(hint('TREAT, MARTIN ROBERT SR')).toBeNull();
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(16);
  });

  it('filing key of one row', () => {
    const row = rowOf('WILSON, REX A')?.row;
    expect(
      filingKey({
        state: 'NM',
        source: 'nm-sos',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('NM|nm-sos|2026-11-03|state senator, district 33, lincoln|WILSON, REX A');
  });

  it('a short row, an empty name, a bad date or an unknown election is counted, not kept', () => {
    const short = recordOf('MONTOYA').slice(0, 6);
    let unnamed = withField(recordOf('MONTOYA'), 'First Name', ' ');
    unnamed = withField(withField(unnamed, 'Middle Name', ''), 'Last Name', '');
    const badDate = withField(recordOf('MONTOYA'), 'Filing Date/Time', '13/40/2026');
    const special = withField(recordOf('MONTOYA'), 'Election', '2026 Special Election');
    const result = nmSos.parse(body([short, unnamed, badDate, special]), nmParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 4]);
  });

  it('a repeated row is one filing; a copy that disagrees is counted', () => {
    const row = recordOf('MONTOYA');
    const other = withField(row, 'Status', 'Withdrawn');
    const result = nmSos.parse(body([row, row, other]), nmParseContext);
    expect([result.rows.length, result.errors]).toEqual([1, 1]);
  });

  it('the election is read from the page header', () => {
    expect(nmElectionOfHeader(HEADER_HTML)).toBe(ELECTION);
    expect(
      nmElectionOfHeader('<span>2027 Regular Local Election Contest/Candidate List</span>'),
    ).toBe('2027 Regular Local Election');
    expect(nmElectionOfHeader('<span>Contest/Candidate List</span>')).toBeNull();
    expect(nmElectionOfHeader('')).toBeNull();
  });

  describe('combineNmList', () => {
    it('writes each export row after the election, every export column kept', () => {
      const exported = exportHtml(fixtureRecords().map((r) => r.slice(1)));
      const combined = combineNmList(ELECTION, exported);
      expect(Buffer.from(combined).equals(Buffer.from(body(fixtureRecords())))).toBe(true);
      expect(parseNmList(combined, nmParseContext)).toEqual(parsed);
    });

    it('reads the grid’s empty message as no rows', () => {
      const empty = new TextEncoder().encode(
        `<table><thead><tr>${NM_SOS_COLUMNS.map((c) => `<th>${c}</th>`).join('')}</tr></thead><tbody><tr><td colspan="18">No records to display.</td></tr></tbody></table>`,
      );
      expect(nmExportRecords(empty)).toEqual([]);
      expect(parseNmList(combineNmList(ELECTION, empty), nmParseContext).rows).toHaveLength(0);
    });

    it('refuses a page, another header or no table', () => {
      const other = exportHtml([], ['Contest', 'Name', 'Address']);
      expect(() => combineNmList(ELECTION, other)).toThrow(FilingFormatError);
      expect(() =>
        combineNmList(ELECTION, new TextEncoder().encode('<!doctype html><title>Error</title>')),
      ).toThrow(FilingFormatError);
    });
  });

  describe('fetch', () => {
    const NOW = '2026-12-09T08:50:45.000Z';

    function setup(opts: { fail?: Error; header?: string; exported?: Uint8Array }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      const session: NmSosSession = {
        readTablePages(o) {
          calls.push(`read ${o.pageUrl} ${o.table} ${String(o.choices.length)}`);
          const page: TablePage = { url: o.pageUrl, html: opts.header ?? HEADER_HTML };
          return Promise.resolve([page]);
        },
        exportAfterChoices(o) {
          calls.push(`export ${o.pageUrl} ${String(o.choices.length)} ${o.buttonText}`);
          if (opts.fail !== undefined) {
            return Promise.reject(opts.fail);
          }
          const result: ExportResult = {
            bytes: opts.exported ?? exportHtml(fixtureRecords().map((r) => r.slice(1))),
            suggestedName: 'CandidateList.xls',
            finalUrl: NM_LIST_URL,
            status: 200,
          };
          return Promise.resolve(result);
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createNmSos({ openSession: () => Promise.resolve(session) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: nmParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, closed: () => closed };
    }

    it("fetch maps the fetch layer's refusals and closes the session", async () => {
      const challenge = setup({ fail: new BrowserExportError('challenge', 'http_403') });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      expect(challenge.closed()).toBe(1);
      const refused = setup({ fail: new BrowserExportError('disallowed', 'refused_path') });
      await expect(refused.adapter.fetch(refused.ctx)).rejects.toMatchObject({
        reason: 'disallowed',
      });
      const failed = setup({ fail: new BrowserExportError('error', 'no_download') });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      const noElection = setup({ header: '<span>Candidate List</span>' });
      await expect(noElection.adapter.fetch(noElection.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      expect(noElection.calls).toHaveLength(1);
      expect(noElection.closed()).toBe(1);
      const errorPage = setup({ exported: new TextEncoder().encode('<html>Error</html>') });
      await expect(errorPage.adapter.fetch(errorPage.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      expect(errorPage.bucket.keys()).toEqual([]);
      const noSession = createNmSos({ openSession: () => Promise.reject(new Error('launch')) });
      await expect(noSession.fetch(failed.ctx)).rejects.toMatchObject({ reason: 'fetch_failed' });
    });

    it('stores one body: the election, then the export', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toEqual([
        `read ${NM_LIST_URL} ${NM_HEADER_SELECTOR} 0`,
        `export ${NM_LIST_URL} 0 ${NM_EXPORT_BUTTON_TEXT}`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/NM/2026-12-09/nm-sos/085045Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/NM/2026-12-09/nm-sos/085045Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.url).toBe(NM_LIST_URL);
      const stored = await bucket.getBytes(snapshot?.bodyKey ?? '');
      expect(Buffer.from(stored ?? []).equals(Buffer.from(body(fixtureRecords())))).toBe(true);
    });
  });

  it('declares the source', () => {
    expect(nmSos).toMatchObject({
      id: 'nm-sos',
      state: 'NM',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
    expect(NM_HOSTS).toEqual(['candidateportal.servis.sos.state.nm.us']);
  });

  it('live deps map browser-local disallowed and WAF 403 responses without launching Playwright', async () => {
    const makeCtx = (
      result:
        | { kind: 'disallowed'; reason: 'local_only' }
        | { kind: 'error'; status: 403; reason: 'http_status' },
    ) => {
      const fetcher = {
        robotsFor: () =>
          Promise.resolve({
            verdict: { kind: 'absent', status: 404, rules: null },
            decision: 'absent',
          }),
        acquireHostSlot: () => Promise.resolve(() => undefined),
        isForbidden: () => false,
        fetch: () => Promise.resolve(result),
        download: () => Promise.reject(new Error('not used')),
        stream: () => Promise.reject(new Error('not used')),
      };
      return {
        run: {
          ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-30T09:29:00.000Z' }),
          fetcher: fetcher as never,
        },
        parse: nmParseContext,
        previous: null,
      };
    };

    await expect(
      NM_SOS_LIVE_DEPS.openSession(makeCtx({ kind: 'disallowed', reason: 'local_only' })),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'disallowed' });

    await expect(
      NM_SOS_LIVE_DEPS.openSession(makeCtx({ kind: 'error', status: 403, reason: 'http_status' })),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'challenge' });
  });
});
