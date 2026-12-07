import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { bucketKeys } from '../../../lib/bucket.ts';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult, SelectOption } from '../../../lib/fetch/browser.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { PartsFileSchema } from '../../state-files.ts';
import { UnmappedStatusError, mapStatus } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import { waParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  WA_ELECTION_SELECT,
  WA_SOS_COLUMNS,
  WA_SOS_CONTACT_COLUMNS,
  WA_SOS_NAME_FORMAT,
  createWaSos,
  optionsAsHtml,
  waFiledOn,
  waJurisdiction,
  waSos,
} from './adapter.ts';
import type { WaSosSession } from './adapter.ts';
import { WA_EXPORT_BUTTON_TEXT, WA_LIST_URL, electionOptions, waPartUrl } from './export.ts';
import { WA_ELECTION_STATUS_MAP, WA_STATUS_MAP, waParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'wa-sos-2026-12-06.csv'));
const HEADER = ['ElectionId', 'ElectionLabel', ...WA_SOS_COLUMNS];
const PRIMARY = 'PRIMARY 2026 (08/04/2026) (Primary)';
const GENERAL = 'GENERAL 2026 (11/03/2026) (General)';

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[HEADER.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[HEADER.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A combined body of the header and the given records, as `combineParts` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode([HEADER, ...records].map((r) => `${line(r)}\r\n`).join(''));
}

function recordOf(name: string, election = '898'): string[] {
  const found = fixtureRecords().find(
    (record) => field(record, 'Name') === name && field(record, 'ElectionId') === election,
  );
  if (found === undefined) {
    throw new Error('the fixture has no such record');
  }
  return found;
}

/** One election's export, as the portal writes it: the header and the records' own cells. */
function exportCsv(records: readonly (readonly string[])[]): Uint8Array {
  const rows = records.map((record) => WA_SOS_COLUMNS.map((column) => field(record, column)));
  return new TextEncoder().encode(
    `${String.fromCharCode(0xfeff)}${[WA_SOS_COLUMNS, ...rows].map((r) => `${line(r)}\r\n`).join('')}`,
  );
}

const parsed = waSos.parse(LIST, waParseContext);

describe('the Washington adapter', () => {
  it('parses the saved list', () => {
    expect(fixtureRecords()).toHaveLength(20);
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
      expect(filing.facts).toEqual([]);
    }
  });

  it('reads the row fields from their columns', () => {
    const general = parsed.rows.find(
      (filing) => filing.row.name === 'Suzan DelBene' && filing.electionKind === 'general',
    );
    expect(general).toEqual({
      row: {
        name: 'Suzan DelBene',
        first_name: 'Suzan',
        middle_name: null,
        last_name: 'DelBene',
        suffix: null,
        office_text: 'U.S. Representative',
        district_text: 'Congressional District 1',
        jurisdiction_text: null,
        party: 'democratic',
        filed_on: '2026-05-04',
        status: 'on_ballot',
        election_date: '2026-11-03',
        source_url: WA_LIST_URL,
      },
      electionKind: 'general',
      officeHint: null,
      facts: [],
    });
    expect(parsed.rows.find((filing) => filing.row.name === 'Mike Morrison')?.row).toMatchObject({
      office_text: 'SHERIFF',
      district_text: 'CHELAN COUNTY',
      jurisdiction_text: 'CHELAN COUNTY',
      party: 'republican',
      election_date: '2026-08-04',
    });
  });

  it('the filing date is the date of the cell', () => {
    expect(waFiledOn('5/6/2026 11:22:49 AM')).toBe('2026-05-06');
    expect(waFiledOn('8/31/2026')).toBe('2026-08-31');
    expect(waFiledOn('2/30/2026 1:00:00 PM')).toBeNull();
    expect(waFiledOn('')).toBeNull();
  });

  it('the jurisdiction is the county or city a district cell names', () => {
    expect(waJurisdiction('CHELAN COUNTY')).toBe('CHELAN COUNTY');
    expect(waJurisdiction('City Of Richland')).toBe('City Of Richland');
    expect(waJurisdiction('County')).toBeNull();
    expect(waJurisdiction('Congressional District 1')).toBeNull();
    expect(waJurisdiction('King County Superior Court')).toBeNull();
  });

  it('refuses a changed header and a page', () => {
    const changed = new TextEncoder().encode(
      `${line(['ElectionId', 'ElectionLabel', 'Name'])}\r\n${line(['898', PRIMARY, 'x'])}\r\n`,
    );
    expect(() => waSos.parse(changed, waParseContext)).toThrow(FilingFormatError);
    expect(() =>
      waSos.parse(new TextEncoder().encode('<html><body>Error</body></html>'), waParseContext),
    ).toThrow(FilingFormatError);
    expect(() => waSos.parse(new TextEncoder().encode(''), waParseContext)).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row, and the contact columns are never read', () => {
    expectNoPersonalData(parsed.rows);
    expect(WA_SOS_CONTACT_COLUMNS).toEqual(['Mailing Address', 'Email', 'Phone']);
    const fixture = LIST.toString('utf8');
    expect(fixture).toContain('fixture@example.test');
    const text = JSON.stringify(parsed);
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test']) {
      expect(text).not.toContain(value);
    }
    const marked = withField(
      withField(
        withField(recordOf('Suzan DelBene'), 'Mailing Address', 'FIXTURE-ADDRESS'),
        'Email',
        'FIXTURE-EMAIL',
      ),
      'Phone',
      'FIXTURE-PHONE',
    );
    const result = JSON.stringify(waSos.parse(body([marked]), waParseContext));
    for (const value of ['FIXTURE-ADDRESS', 'FIXTURE-EMAIL', 'FIXTURE-PHONE']) {
      expect(result).not.toContain(value);
    }
  });

  it('names are read first name first', () => {
    const row = (name: string) => parsed.rows.find((filing) => filing.row.name === name)?.row;
    expect(row('Kent Y. Liu')).toMatchObject({
      first_name: 'Kent',
      middle_name: 'Y.',
      last_name: 'Liu',
      suffix: null,
    });
    expect(row('Anne Melani Bremner')).toMatchObject({
      first_name: 'Anne',
      middle_name: 'Melani',
      last_name: 'Bremner',
    });
    expect(nameFormatOf(parsed.rows.map((filing) => filing.row.name))).toBe(WA_SOS_NAME_FORMAT);
  });

  it('every status label of the list is mapped by meaning', () => {
    expect(parsed.statusLabels).toEqual([
      'Active',
      'Advanced to General',
      'Elected',
      'In General',
      'In Primary',
      'Withdrawn',
    ]);
    const status = (name: string, election = '898') =>
      parsed.rows.find(
        (filing) =>
          filing.row.name === name &&
          filing.row.election_date === (election === '898' ? '2026-08-04' : '2026-11-03'),
      )?.row.status;
    expect(status('Benjamin Kincaid')).toBe('on_ballot');
    expect(status('Raymond Pelletti')).toBe('withdrawn');
    expect(status('Anne Melani Bremner')).toBe('withdrawn');
    expect(status('C. Olivia Irwin')).toBe('advanced');
    expect(status('Kent Y. Liu')).toBe('on_ballot');
    expect(status('Suzan DelBene', '899')).toBe('on_ballot');
    expect(mapStatus(WA_STATUS_MAP, ' Active ')).toBe('filed');
    expect(mapStatus(WA_ELECTION_STATUS_MAP, 'advanced to general')).toBe('advanced');
  });

  it('an unknown status label is counted and reported, never defaulted', () => {
    expect(() => mapStatus(WA_STATUS_MAP, 'FIXTURE STATUS')).toThrow(UnmappedStatusError);
    const result = waSos.parse(
      body([withField(recordOf('Suzan DelBene'), 'Election Status', 'FIXTURE STATUS')]),
      waParseContext,
    );
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
    expect(result.statusLabels).toContain('FIXTURE STATUS');
  });

  it('an elected label never closes a race', () => {
    for (const outcome of ['won', 'lost']) {
      expect(CandidacyStatusFromFilingSchema.safeParse(outcome).success).toBe(false);
    }
    expect(mapStatus(WA_ELECTION_STATUS_MAP, 'Elected')).toBe('on_ballot');
  });

  it('party preferences: known parties, aliases, stated preferences and no preference', () => {
    expect(parsed.partyLabels).toEqual(['DEMOCRATIC', 'REPUBLICAN']);
    expect(waParty('DEMOCRAT')).toBe('democratic');
    expect(waParty('GOP')).toBe('republican');
    expect(waParty('REPUBLICAN - GOP')).toBe('republican');
    expect(waParty('INDEPENDANT')).toBe('independent');
    expect(waParty('NON PARTISAN')).toBeNull();
    expect(waParty('')).toBeNull();
    expect(waParty('CASCADE DEMOCRAT')).toBe('cascade_democrat');
  });

  it('the election comes from the part label', () => {
    expect(
      new Set(parsed.rows.map((filing) => `${filing.row.election_date} ${filing.electionKind}`)),
    ).toEqual(new Set(['2026-08-04 primary', '2026-11-03 general']));
    const unplaced = waSos.parse(
      body([withField(recordOf('Suzan DelBene'), 'ElectionLabel', 'Candidate List')]),
      waParseContext,
    );
    expect([unplaced.rows.length, unplaced.errors]).toEqual([0, 1]);
  });

  it('a row the context holds is placed, by office or by district first', () => {
    const sheriff = withField(
      withField(recordOf('Mike Morrison'), 'District', 'MASON COUNTY'),
      'Race',
      'SHERIFF',
    );
    expect(waSos.parse(body([sheriff]), waParseContext).rows[0]?.officeHint).toBe(
      'wa-mason-county-sheriff',
    );
    expect(parsed.rows.find((filing) => filing.row.name === 'Rick Johnson')?.officeHint).toBeNull();
  });

  it('filing key of one row', () => {
    const row = parsed.rows.find((filing) => filing.row.name === 'Shelly Short')?.row;
    expect(
      filingKey({
        state: 'WA',
        source: 'wa-sos',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('WA|wa-sos|2026-08-04|state senator|Shelly Short');
  });

  it('a short row or an empty name is counted, not kept', () => {
    const short = recordOf('Suzan DelBene').slice(0, 5);
    const unnamed = withField(recordOf('Suzan DelBene'), 'Name', ' ');
    const result = waSos.parse(body([short, unnamed]), waParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
  });

  it('the election list is read from the select as the page writes it', () => {
    const options: readonly SelectOption[] = [
      { value: '906', label: 'GENERAL 2027 (11/02/2027) (General)' },
      { value: '899', label: GENERAL },
      { value: '898', label: PRIMARY },
      { value: '7', label: 'A & B <test> "quoted"' },
    ];
    expect(electionOptions(optionsAsHtml(options))).toEqual(
      options.map((option) => ({ id: option.value, label: option.label })),
    );
  });

  describe('fetch', () => {
    const NOW = '2026-12-02T05:53:00.000Z';
    const OPTIONS: readonly SelectOption[] = [
      { value: '906', label: 'GENERAL 2027 (11/02/2027) (General)' },
      { value: '899', label: GENERAL },
      { value: '898', label: PRIMARY },
    ];
    const EXPORTS: Readonly<Record<string, Uint8Array>> = {
      [waPartUrl('898')]: exportCsv(
        fixtureRecords().filter((r) => field(r, 'ElectionId') === '898'),
      ),
      [waPartUrl('899')]: exportCsv(
        fixtureRecords().filter((r) => field(r, 'ElectionId') === '899'),
      ),
    };

    function setup(opts: { fail?: Error }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      const session: WaSosSession = {
        readSelectOptions(o) {
          calls.push(`options ${o.pageUrl} ${o.select}`);
          return Promise.resolve(OPTIONS);
        },
        exportDownload(o) {
          calls.push(`export ${o.pageUrl} ${o.buttonText}`);
          if (opts.fail !== undefined) {
            return Promise.reject(opts.fail);
          }
          const result: ExportResult = {
            bytes: EXPORTS[o.pageUrl] ?? exportCsv([]),
            suggestedName: 'CandidateList.csv',
            finalUrl: o.pageUrl,
            status: 200,
          };
          return Promise.resolve(result);
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createWaSos({ openSession: () => Promise.resolve(session) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: waParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, closed: () => closed };
    }

    it("maps the fetch layer's refusals and closes the session", async () => {
      const challenge = setup({ fail: new BrowserExportError('challenge', 'http_403') });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      expect(challenge.closed()).toBe(1);
      const failed = setup({ fail: new BrowserExportError('error', 'no_download') });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
    });

    it('stores one combined body of the in-range elections with its parts', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      // The primary is more than 60 days before today, so only the general and 2027's general are exported.
      expect(calls).toEqual([
        `options ${WA_LIST_URL} ${WA_ELECTION_SELECT}`,
        `export ${waPartUrl('906')} ${WA_EXPORT_BUTTON_TEXT}`,
        `export ${waPartUrl('899')} ${WA_EXPORT_BUTTON_TEXT}`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/WA/2026-12-02/wa-sos/055300Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/WA/2026-12-02/wa-sos/055300Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.parts).toEqual([waPartUrl('906'), waPartUrl('899')]);
      const parts = await bucket.getJson(bucketKeys.filingsParts('wa-sos'), PartsFileSchema);
      expect(parts?.[waPartUrl('899')]?.label).toBe(GENERAL);
      const combined = await bucket.getBytes(snapshot?.bodyKey ?? '');
      const result = waSos.parse(combined ?? new Uint8Array(), waParseContext);
      expect([result.rows.length, result.errors]).toEqual([6, 0]);
      const general = fixtureRecords().filter((record) => field(record, 'ElectionId') === '899');
      expect(Buffer.from(combined ?? []).equals(Buffer.from(body(general)))).toBe(true);
    });
  });

  it('declares the source', () => {
    expect(waSos).toMatchObject({
      id: 'wa-sos',
      state: 'WA',
      class: 'form_driven',
      conditional: false,
      coversLocalOffices: true,
    });
    expect(typeof waSos.combineParts).toBe('function');
  });
});
