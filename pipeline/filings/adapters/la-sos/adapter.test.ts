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
import type { ParseResult, RawPart } from '../../types.ts';
import { laParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  LA_EMPTY_LIST_UNTIL,
  LA_SOS_COLUMNS,
  LA_SOS_CONTACT_COLUMNS,
  LA_SOS_NAME_FORMAT,
  createLaSos,
  laJurisdiction,
  laSos,
} from './adapter.ts';
import type { LaSosSession } from './adapter.ts';
import {
  LA_EXPORT_CONTROL,
  LA_LIST_URL,
  LA_PRESSES,
  combineLaParts,
  electionsInRange,
  laPartUrl,
} from './export.ts';
import { LA_SOS_STATUS, laParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'la-sos-2026-12-04.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'la-sos-malformed.csv'));

const HEADER = ['PartUrl', 'PartLabel', ...LA_SOS_COLUMNS];
const PART_URL = laPartUrl('345');

/** The fixture's data records, each a row of the combined body. */
function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'), { relax_quotes: true });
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

function recordOf(lastName: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'BallotLastName') === lastName);
  if (found === undefined) {
    throw new Error('the fixture has no such record');
  }
  return found;
}

/** One election's export, as the portal writes it: the header and the records' own cells. */
function exportCsv(records: readonly (readonly string[])[]): Uint8Array {
  const rows = records.map((record) => LA_SOS_COLUMNS.map((column) => field(record, column)));
  return new TextEncoder().encode([LA_SOS_COLUMNS, ...rows].map((r) => `${line(r)}\r\n`).join(''));
}

function part(id: string, label: string, bytes: Uint8Array): RawPart {
  return { url: laPartUrl(id), label, fetchedAt: '2026-12-04T11:39:16.000Z', body: bytes };
}

const parsed: ParseResult = laSos.parse(LIST, laParseContext);

describe('the Louisiana adapter', () => {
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
    expect(parsed.rows.find((filing) => filing.row.last_name === 'Davis-Taylor')).toEqual({
      row: {
        name: 'Davis-Taylor, Kharmen',
        first_name: 'Kharmen',
        middle_name: null,
        last_name: 'Davis-Taylor',
        suffix: null,
        office_text: 'City Judge, City Court',
        district_text: 'Election Dist. 2, Div. D, City of Shreveport',
        jurisdiction_text: 'City of Shreveport',
        party: 'democratic',
        filed_on: '2026-08-05',
        status: 'qualified',
        election_date: '2026-12-12',
        source_url: LA_LIST_URL,
      },
      electionKind: 'general',
      officeHint: null,
      facts: [],
    });
    const senator = parsed.rows.find((filing) => filing.row.last_name === 'Porter')?.row;
    expect(senator).toMatchObject({
      office_text: 'State Senator',
      district_text: '14th Senatorial District',
      jurisdiction_text: null,
      party: 'independent',
      filed_on: '2026-10-16',
    });
  });

  it('the jurisdiction is the place an office description names', () => {
    expect(laJurisdiction('District  F, City of Shreveport')).toBe('City of Shreveport');
    expect(laJurisdiction('City of Shreveport')).toBe('City of Shreveport');
    expect(laJurisdiction('Town of Jonesboro')).toBe('Town of Jonesboro');
    expect(laJurisdiction('Ward 3, Acadia Parish')).toBe('Acadia Parish');
    expect(laJurisdiction('5th Congressional District')).toBeNull();
    expect(laJurisdiction('18th Judicial District Court, ES 1, Div. C')).toBeNull();
  });

  it('refuses a changed header', () => {
    expect(() => laSos.parse(MALFORMED, laParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      laSos.parse(
        new TextEncoder().encode('<html><body>Service Unavailable</body></html>'),
        laParseContext,
      ),
    ).toThrow(FilingFormatError);
    expect(() => laSos.parse(new TextEncoder().encode(''), laParseContext)).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    const synthetic: Record<string, string> = {
      Address: '123 Fixture St, Testville, ZZ 00000',
      City: '123 Fixture St, Testville, ZZ 00000',
      State: '123 Fixture St, Testville, ZZ 00000',
      Zip: '123 Fixture St, Testville, ZZ 00000',
      'Address Mismatch': '123 Fixture St, Testville, ZZ 00000',
      Phone: '919-555-0100',
      'Email Address': 'fixture@example.test',
    };
    expect(Object.keys(synthetic)).toEqual(LA_SOS_CONTACT_COLUMNS);
    let record = recordOf('Banks');
    for (const [column, value] of Object.entries(synthetic)) {
      record = withField(record, column, value);
    }
    const result = laSos.parse(body([record]), laParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    for (const value of ['123 Fixture St', '919-555-0100', 'fixture@example.test']) {
      expect(text).not.toContain(value);
    }
  });

  it('contact and demographic columns are never read', () => {
    const fixture = LIST.toString('utf8');
    expect(fixture).toContain('fixture@example.test');
    expect(fixture).toContain('555-0100');
    expect(JSON.stringify(parsed)).not.toContain('fixture@example.test');
    expect(JSON.stringify(parsed)).not.toContain('555-0100');
    const marked = withField(
      withField(recordOf('Banks'), 'Race', 'FIXTURE-RACE'),
      'Gender',
      'FIXTURE-GENDER',
    );
    const text = JSON.stringify(laSos.parse(body([marked]), laParseContext));
    expect(text).not.toContain('FIXTURE-RACE');
    expect(text).not.toContain('FIXTURE-GENDER');
  });

  it('name parts of five rows', () => {
    const expected = [
      { last: 'Woods', name: 'Woods, Victor Jr.', first: 'Victor', middle: null, suffix: 'jr' },
      {
        last: 'Trosclair',
        name: 'Trosclair, Amanda A.',
        first: 'Amanda',
        middle: 'A.',
        suffix: null,
      },
      {
        last: 'Lear',
        name: 'Lear, Charlee Renaud',
        first: 'Charlee',
        middle: 'Renaud',
        suffix: null,
      },
      {
        last: 'Davis-Taylor',
        name: 'Davis-Taylor, Kharmen',
        first: 'Kharmen',
        middle: null,
        suffix: null,
      },
      {
        last: 'Anderson',
        name: 'Anderson, Billy Roy Jr.',
        first: 'Billy',
        middle: 'Roy',
        suffix: 'jr',
      },
    ];
    for (const e of expected) {
      const row = parsed.rows.find((filing) => filing.row.last_name === e.last)?.row;
      expect({
        name: row?.name,
        first: row?.first_name,
        middle: row?.middle_name,
        suffix: row?.suffix,
      }).toEqual({ name: e.name, first: e.first, middle: e.middle, suffix: e.suffix });
    }
    expect(nameFormatOf(parsed.rows.map((filing) => filing.row.name))).toBe(LA_SOS_NAME_FORMAT);
  });

  it('every status label is mapped', () => {
    // The saved copy's Outcome cells are all empty: every row is present on a list of qualified candidates.
    expect(parsed.statusLabels).toEqual([]);
    for (const label of LA_SOS_STATUS.keys()) {
      expect(mapStatus(LA_SOS_STATUS, label)).toBe('qualified');
    }
  });

  it('an unknown status label fails', () => {
    expect(() => mapStatus(LA_SOS_STATUS, 'FIXTURE STATUS')).toThrow(UnmappedStatusError);
    // In a list, the row is counted and dropped, and its label is reported.
    const result = laSos.parse(
      body([withField(recordOf('Banks'), 'Outcome', 'FIXTURE STATUS')]),
      laParseContext,
    );
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
    expect(result.statusLabels).toEqual(['FIXTURE STATUS']);
  });

  it('presence is qualified', () => {
    expect(fixtureRecords().every((record) => field(record, 'Outcome') === '')).toBe(true);
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(new Set(['qualified']));
  });

  it('an elected label never closes a race', () => {
    const result = laSos.parse(
      body([withField(recordOf('Banks'), 'Outcome', 'Elected')]),
      laParseContext,
    );
    expect(result.rows.map((filing) => filing.row.status)).toEqual(['qualified']);
    expect(result.statusLabels).toEqual(['Elected']);
    for (const outcome of ['won', 'lost']) {
      expect(CandidacyStatusFromFilingSchema.safeParse(outcome).success).toBe(false);
    }
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual(['Democrat', 'No Party', 'Republican']);
    expect(parsed.partyLabels.map((label) => laParty(label))).toEqual([
      'democratic',
      'independent',
      'republican',
    ]);
  });

  it('the election comes from the part label', () => {
    const records = fixtureRecords().map((record) => withField(record, 'PartLabel', '11/20/2027'));
    const result = laSos.parse(body(records), laParseContext);
    expect(result.errors).toBe(0);
    expect(new Set(result.rows.map((f) => `${f.row.election_date} ${f.electionKind}`))).toEqual(
      new Set(['2027-11-20 general']),
    );
    // A date whose elections do not share one kind places no unplaced row; a label with no date neither.
    for (const label of ['10/09/2027', 'Candidate List']) {
      const unplaced = laSos.parse(
        body([withField(recordOf('Banks'), 'PartLabel', label)]),
        laParseContext,
      );
      expect([unplaced.rows.length, unplaced.errors]).toEqual([0, 1]);
    }
  });

  it('a row outside the rules keeps a null hint', () => {
    const judge = parsed.rows.find((filing) => filing.row.last_name === 'Laiche');
    expect(judge?.row.office_text).toBe('District Judge');
    expect(judge?.officeHint).toBeNull();
  });

  it('a row of a seat the context holds is placed', () => {
    const result = laSos.parse(
      body([withField(recordOf('Banks'), 'OfficeTitleDescription', '1st Congressional District')]),
      laParseContext,
    );
    expect(result.rows[0]?.officeHint).toBe(
      'la-louisiana-u-s-representative-congressional-district-1',
    );
    expect(result.rows[0]?.electionKind).toBe('general');
  });

  it('filing key of one row', () => {
    const row = parsed.rows.find((filing) => filing.row.last_name === 'Banks')?.row;
    expect(
      filingKey({
        state: 'LA',
        source: 'la-sos',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('LA|la-sos|2026-12-12|u. s. representative|Banks, Chauna');
  });

  it('a short row or an empty name is counted, not kept', () => {
    const banks = recordOf('Banks');
    const result = laSos.parse(
      body([
        banks.slice(0, HEADER.length - 1),
        withField(banks, 'BallotLastName', ' '),
        withField(banks, 'OfficeTitle', ''),
      ]),
      laParseContext,
    );
    expect([result.rows.length, result.errors]).toEqual([0, 3]);
    // The same filing twice is one row.
    const twice = laSos.parse(body([banks, banks]), laParseContext);
    expect([twice.rows.length, twice.errors]).toEqual([1, 0]);
  });

  it('treats a valid header-only empty list as listedEmpty before 2027-01-08 and as a fault from 2027-01-08 onward', () => {
    expect(LA_EMPTY_LIST_UNTIL).toBe('2027-01-08');
    const emptyBody = body([]);
    const before = laSos.parse(emptyBody, { ...laParseContext, today: '2027-01-07' });
    expect(before).toEqual({
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
      listedEmpty: true,
    });
    const onCutoff = laSos.parse(emptyBody, { ...laParseContext, today: '2027-01-08' });
    expect(onCutoff).toEqual({
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
    });
    expect(onCutoff.listedEmpty).toBeUndefined();
  });

  it('combining parts is stable', () => {
    const records = fixtureRecords();
    const december = part('345', '12/12/2026', exportCsv(records.slice(0, 3)));
    const october = part('351', '10/09/2027', exportCsv([]));
    const one = combineLaParts([december, october]);
    expect(Buffer.from(combineLaParts([october, december])).equals(Buffer.from(one))).toBe(true);
    const text = Buffer.from(one).toString('utf8');
    expect(text.split('\r\n')[0]).toBe(line(HEADER));
    const rows: string[][] = parseCsv(text);
    expect(rows).toHaveLength(4);
    expect(field(rows[1] ?? [], 'PartUrl')).toBe(PART_URL);
    expect(field(rows[1] ?? [], 'PartLabel')).toBe('12/12/2026');
    // The combined body parses as the saved list does.
    expect(laSos.parse(one, laParseContext).rows).toHaveLength(3);
    // A page, or a part with another header, is refused.
    expect(() =>
      combineLaParts([part('345', '12/12/2026', new TextEncoder().encode('<html></html>'))]),
    ).toThrow(FilingFormatError);
    const renamed = new TextEncoder().encode(
      Buffer.from(exportCsv(records.slice(0, 1)))
        .toString('utf8')
        .replace('BallotLastName', 'Last'),
    );
    expect(() => combineLaParts([december, part('353', '02/06/2027', renamed)])).toThrow(
      FilingFormatError,
    );
    expect(() => combineLaParts([])).toThrow(FilingFormatError);
  });

  it('keeps the dates from a week ago to 400 days ahead', () => {
    const options: SelectOption[] = [
      { value: '351', label: '10/09/2027' },
      { value: '999', label: '01/09/2028' },
      { value: '345', label: '12/12/2026' },
      { value: '344', label: '11/03/2026' },
      { value: '340', label: '11/28/2026' },
      { value: '', label: 'Select an election' },
    ];
    expect(electionsInRange(options, '2026-12-04').map((option) => option.value)).toEqual([
      '351',
      '345',
      '340',
    ]);
  });

  describe('fetch', () => {
    const NOW = '2026-12-04T11:37:00.000Z';
    const OPTIONS: readonly SelectOption[] = [
      { value: '351', label: '10/09/2027' },
      { value: '345', label: '12/12/2026' },
      { value: '344', label: '11/03/2026' },
    ];
    const EXPORTS: Readonly<Record<string, Uint8Array>> = {
      '351': exportCsv([]),
      '345': exportCsv(fixtureRecords()),
    };
    type Fail = { step: 'options' | 'export'; error: Error };

    function setup(opts: { fail?: Fail }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      let sessions = 0;
      const session: LaSosSession = {
        readSelectOptions(o) {
          calls.push(`options ${o.select}`);
          if (opts.fail?.step === 'options') {
            return Promise.reject(opts.fail.error);
          }
          return Promise.resolve(OPTIONS);
        },
        exportAfterChoices(o) {
          const value = o.choices[0]?.value ?? '';
          calls.push(`export ${value} ${(o.presses ?? []).join(' > ')} > ${o.buttonText}`);
          if (opts.fail?.step === 'export') {
            return Promise.reject(opts.fail.error);
          }
          const bytes = EXPORTS[value] ?? exportCsv([]);
          const result: ExportResult = {
            bytes,
            suggestedName: 'CandidateInquiryStatewide.csv',
            finalUrl: 'https://voterportal.sos.la.gov/CandidateInquiry/StatewideCandidate/Export',
            status: 200,
          };
          return Promise.resolve(result);
        },
        readTablePages() {
          return Promise.reject(new Error('the table is not read'));
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createLaSos({
        openSession: () => {
          sessions += 1;
          return Promise.resolve(session);
        },
      });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: laParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, closed: () => closed, sessions: () => sessions };
    }

    it("fetch maps the fetch layer's refusals", async () => {
      const disallowed = setup({
        fail: { step: 'options', error: new BrowserExportError('disallowed', 'daily_cap') },
      });
      await expect(disallowed.adapter.fetch(disallowed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
      expect(disallowed.closed()).toBe(1);
      const challenge = setup({
        fail: { step: 'export', error: new BrowserExportError('challenge', 'http_403') },
      });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'challenge',
      });
      // A refused export ends the fetch: the next date is not tried.
      expect(challenge.calls.filter((call) => call.startsWith('export'))).toHaveLength(1);
      const failed = setup({
        fail: { step: 'export', error: new BrowserExportError('error', 'no_download') },
      });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'fetch_failed',
      });
    });

    it('opens one session with no robots.txt refusal of its own (D-982)', async () => {
      const { adapter, ctx, calls, sessions } = setup({});
      await adapter.fetch(ctx);
      expect(sessions()).toBe(1);
      // Every current date is exported; robots.txt refuses none of them.
      expect(calls.filter((call) => call.startsWith('export'))).toHaveLength(2);
    });

    it('a success stores one combined body with its parts', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toEqual([
        'options #ElectionId',
        `export 351 ${LA_PRESSES.join(' > ')} > ${LA_EXPORT_CONTROL}`,
        `export 345 ${LA_PRESSES.join(' > ')} > ${LA_EXPORT_CONTROL}`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/LA/2026-12-04/la-sos/113700Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/LA/2026-12-04/la-sos/113700Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.parts).toEqual([laPartUrl('351'), laPartUrl('345')]);
      expect(sidecar.url).toBe(LA_LIST_URL);
      const parts = await bucket.getJson(bucketKeys.filingsParts('la-sos'), PartsFileSchema);
      expect(parts?.[laPartUrl('345')]?.label).toBe('12/12/2026');
      expect(parts?.[laPartUrl('351')]?.label).toBe('10/09/2027');
      const combined = await bucket.getBytes(snapshot?.bodyKey ?? '');
      const result = laSos.parse(combined ?? new Uint8Array(), laParseContext);
      expect([result.rows.length, result.errors]).toEqual([20, 0]);
    });
  });

  it('resolves date-first on a day holding both primary and general elections and strips closed-primary party labels', () => {
    // 10/09/2027 holds BOTH primary (Acadia Sheriff, Governor, Legislature) and general (BESE)
    // in laParseContext; date-first matching finds the office first and keeps both rows.
    const base = recordOf('Banks');
    const sheriffOct = withField(
      withField(
        withField(
          withField(withField(base, 'PartLabel', '10/09/2027'), 'OfficeTitle', 'Sheriff'),
          'OfficeTitleDescription',
          'Acadia Parish',
        ),
        'BallotFirstName',
        'Alex',
      ),
      'BallotLastName',
      'Boudreaux',
    );
    const beseOct = withField(
      withField(
        withField(
          withField(withField(base, 'PartLabel', '10/09/2027'), 'OfficeTitle', 'BESE'),
          'OfficeTitleDescription',
          'District 1 - Democratic Party',
        ),
        'BallotFirstName',
        'Blair',
      ),
      'BallotLastName',
      'Landry',
    );
    const mixed = laSos.parse(body([sheriffOct, beseOct]), laParseContext);
    expect(mixed.errors).toBe(0);
    expect(mixed.rows).toHaveLength(2);
    expect(mixed.rows[0]).toMatchObject({
      officeHint: 'la-acadia-parish-sheriff',
      electionKind: 'primary',
      row: { election_date: '2027-10-09' },
    });
    expect(mixed.rows[1]).toMatchObject({
      officeHint: 'la-louisiana-state-board-of-elementary-and-secondary-education-district-1',
      electionKind: 'general',
      row: { election_date: '2027-10-09' },
    });
  });

  it('declares the source', () => {
    expect(laSos).toMatchObject({
      id: 'la-sos',
      state: 'LA',
      class: 'form_driven',
      conditional: false,
      coversLocalOffices: true,
    });
    expect(typeof laSos.combineParts).toBe('function');
  });
});
