import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult } from '../../../lib/fetch/browser.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { filingParty, mapStatus } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';
import { KY_EXPORT_CONTROL, KY_PART_COLUMNS, KY_SOS_HOSTS } from '../ky-common/lists.ts';
import type { KySosSession } from '../ky-common/lists.ts';
import { writeXls } from '../ky-common/xls-writer.ts';
import { kySosParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  KY_SOS_COLUMNS,
  KY_SOS_CONTACT_COLUMNS,
  KY_SOS_LIST_URL,
  KY_SOS_PAGE,
  createKySos,
  kySos,
} from './adapter.ts';
import { KY_SOS_PRESENCE, KY_SOS_STATUS_MAP } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'ky-sos-2026-11-29.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'ky-sos-malformed.csv'));
const COMBINED = [...KY_PART_COLUMNS, ...KY_SOS_COLUMNS];

/** The fixture's records less the header, each with its part columns. */
function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[COMBINED.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[COMBINED.indexOf(column)] = value;
  return copy;
}

function recordOf(last: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'Last Name') === last);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

/** The export a visitor downloads: a workbook of the header and the records' export columns. */
function exportOf(records: readonly (readonly string[])[]): Uint8Array {
  return writeXls([
    KY_SOS_COLUMNS,
    ...records.map((record) => record.slice(KY_PART_COLUMNS.length)),
  ]);
}

/** A combined body of the records, as `combineParts` writes it from their export. */
function body(records: readonly (readonly string[])[], label: string | null = null): Uint8Array {
  const part: RawPart = {
    url: KY_SOS_LIST_URL,
    label,
    fetchedAt: '2026-11-29T17:46:44.686Z',
    body: exportOf(records),
  };
  return kySos.combineParts([part]);
}

const parsed = kySos.parse(LIST, kySosParseContext);

function rowOf(last: string) {
  const found = parsed.rows.find((filing) => filing.row.last_name === last);
  if (found === undefined) {
    throw new Error('no parsed row of that name');
  }
  return found;
}

describe('the Kentucky county clerk filings adapter', () => {
  it('parses the saved list', () => {
    // Every one of the 20 kept rows reads; none is unparsed, and none is withheld.
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.errors).toBe(0);
    expect(parsed.withheld).toBeUndefined();
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.source_url).toBe(KY_SOS_LIST_URL);
    }
  });

  it('reads the row fields from their columns', () => {
    expect(rowOf('TURNER').row).toMatchObject({
      office_text: 'CIRCUIT COURT CLERK - MCCRACKEN CIRCUIT COURT CLERK UNEXPIRED (unexpired term)',
      district_text: null,
      jurisdiction_text: 'MCCRACKEN',
      party: 'republican',
      filed_on: '2025-11-17',
      status: 'filed',
      election_date: '2026-05-19',
    });
    expect(rowOf('SETTELL').row).toMatchObject({
      office_text: 'MAGISTRATE / JUSTICE OF THE PEACE',
      district_text: 'District 3',
      jurisdiction_text: 'FAYETTE',
      party: 'kentucky',
    });
    expect(rowOf('INSCHO').row.office_text).toBe('COUNTY CLERK');
  });

  it('refuses a changed header', () => {
    expect(() => kySos.parse(MALFORMED, kySosParseContext)).toThrow(FilingFormatError);
    const renamed = [...KY_SOS_COLUMNS];
    renamed[KY_SOS_COLUMNS.indexOf('Office')] = 'Office Name';
    const part: RawPart = {
      url: KY_SOS_LIST_URL,
      label: null,
      fetchedAt: '2026-11-29T17:46:44.686Z',
      body: writeXls([renamed, ['ADAIR', 'Example']]),
    };
    expect(() => kySos.combineParts([part])).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    const page = new TextEncoder().encode('<html><body>Service Unavailable</body></html>');
    expect(() => kySos.parse(page, kySosParseContext)).toThrow(FilingFormatError);
    const part: RawPart = {
      url: KY_SOS_LIST_URL,
      label: null,
      fetchedAt: '2026-11-29T17:46:44.686Z',
      body: page,
    };
    expect(() => kySos.combineParts([part])).toThrow(FilingFormatError);
    expect(() => kySos.combineParts([])).toThrow(FilingFormatError);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    // The list has no phone column; the test row carries a phone number in its address column.
    const built = withField(
      withField(recordOf('INSCHO'), 'PO Address', '919-555-0100'),
      'EMail',
      'fixture@example.test',
    );
    const one = kySos.parse(body([built]), kySosParseContext);
    expect(one.rows).toHaveLength(1);
    expectNoPersonalData(one.rows);
    const text = JSON.stringify([...parsed.rows, ...one.rows]);
    for (const value of [
      '123 Fixture St, Testville, ZZ 00000',
      '555-0100',
      'fixture@example.test',
      '919-555-0100',
    ]) {
      expect(text).not.toContain(value);
    }
    expect(KY_SOS_CONTACT_COLUMNS.every((column) => KY_SOS_COLUMNS.includes(column))).toBe(true);
  });

  it('a contact detail typed into a name cell is counted, not kept', () => {
    // The full list of 2026-11-29 holds one row whose Last Name cell is an email address.
    const typed = withField(recordOf('HALL'), 'Last Name', 'fixture@example.test');
    const result = kySos.parse(body([typed, recordOf('INSCHO')]), kySosParseContext);
    expect([result.rows.length, result.errors]).toEqual([1, 1]);
    expectNoPersonalData(result.rows);
  });

  it('name parts of five rows', () => {
    const parts = (last: string) => {
      const { first_name, middle_name, last_name, suffix } = rowOf(last).row;
      return { first_name, middle_name, last_name, suffix };
    };
    expect(parts('INSCHO')).toEqual({
      first_name: 'Nadalie',
      middle_name: null,
      last_name: 'INSCHO',
      suffix: null,
    });
    expect(parts('DAY')).toEqual({
      first_name: 'Felix',
      middle_name: null,
      last_name: 'DAY',
      suffix: 'jr',
    });
    expect(parts('SHUMATE')).toEqual({
      first_name: 'James',
      middle_name: 'M.',
      last_name: 'SHUMATE',
      suffix: null,
    });
    expect(parts('BRAY')).toEqual({
      first_name: 'George',
      middle_name: 'PARKER',
      last_name: 'BRAY',
      suffix: null,
    });
    expect(parts('ADELMANN')).toEqual({
      first_name: 'Gay',
      middle_name: 'P.',
      last_name: 'ADELMANN',
      suffix: null,
    });
    expect(rowOf('DAY').row.name).toBe('DAY, Felix JR.');
  });

  it('every status label is mapped', () => {
    expect(parsed.statusLabels).toEqual(['Deceased: YES', 'Disqualified: YES', 'Withdrawn: YES']);
    for (const label of parsed.statusLabels) {
      expect(CandidacyStatusFromFilingSchema.parse(mapStatus(KY_SOS_STATUS_MAP, label))).toBe(
        mapStatus(KY_SOS_STATUS_MAP, label),
      );
    }
    expect(rowOf('RUSS').row.status).toBe('withdrawn'); // deceased
    expect(rowOf('WOLTER').row.status).toBe('withdrawn');
    expect(rowOf('ADELMANN').row.status).toBe('disqualified');
    expect(rowOf('INSCHO').row.status).toBe(KY_SOS_PRESENCE);
  });

  it('an unknown status label fails', () => {
    const changed = withField(recordOf('WOLTER'), 'Withdrawn', 'PENDING');
    const result = kySos.parse(body([changed]), kySosParseContext);
    expect(result.statusLabels).toEqual(['Withdrawn: PENDING']);
    expect(() => mapStatus(KY_SOS_STATUS_MAP, 'Withdrawn: PENDING')).toThrow();
    // The row is not read with a defaulted status.
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'DEMOCRATIC PARTY',
      'INDEPENDENT',
      'KENTUCKY PARTY',
      'NONPARTISAN',
      'REPUBLICAN PARTY',
      'WRITE-IN',
    ]);
    const keys = parsed.partyLabels.map((label) => filingParty(label));
    // NONPARTISAN and WRITE-IN name no party; KENTUCKY PARTY falls through to its snake case.
    expect(keys).toEqual(['democratic', 'independent', 'kentucky', null, 'republican', null]);
  });

  it('the election comes from the party and filing date, or a part label', () => {
    // A party candidate filed for the May primary; a nonpartisan, independent or write-in
    // candidate for the November election.
    expect([rowOf('INSCHO').row.election_date, rowOf('INSCHO').electionKind]).toEqual([
      '2026-05-19',
      'primary',
    ]);
    expect([rowOf('PIKE').row.election_date, rowOf('PIKE').electionKind]).toEqual([
      '2026-11-03',
      'general',
    ]);
    expect([rowOf('BRAY').row.election_date, rowOf('BRAY').electionKind]).toEqual([
      '2026-11-03',
      'general',
    ]);
    const primary: RawPart = {
      url: KY_SOS_LIST_URL,
      label: '2026 Primary Election',
      fetchedAt: '2026-11-29T17:46:44.686Z',
      body: exportOf([recordOf('PIKE')]),
    };
    const general: RawPart = {
      ...primary,
      label: '2026 General Election',
      body: exportOf([recordOf('INSCHO')]),
    };
    const result = kySos.parse(kySos.combineParts([general, primary]), kySosParseContext);
    expect(
      result.rows.map((filing) => [
        filing.row.last_name,
        filing.row.election_date,
        filing.electionKind,
      ]),
    ).toEqual([
      ['INSCHO', '2026-11-03', 'general'],
      ['PIKE', '2026-05-19', 'primary'],
    ]);
  });

  it('a misdated or empty filing date is counted, not placed on an election', () => {
    const misdated = withField(recordOf('INSCHO'), 'Date filed', '6/3/1926');
    const empty = withField(recordOf('INSCHO'), 'Date filed', '');
    const unnamed = withField(withField(recordOf('HALL'), 'Last Name', ''), 'First Name', ' ');
    const result = kySos.parse(body([misdated, empty, unnamed]), kySosParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 3]);
  });

  it('a row outside the rules keeps a null hint', () => {
    // A constable: the template has no constable office, so no rule reads the row.
    expect(rowOf('DAY').officeHint).toBeNull();
    expect(rowOf('DAY').row.office_text).toBe('CONSTABLE - CONSTABLE DISTRICT 6');
    // A rule reads these, but the context holds no Butler County jailer and no Fayette magistrate.
    expect(rowOf('RUSS').officeHint).toBeNull();
    expect(rowOf('SETTELL').officeHint).toBeNull();
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(17);
    expect(rowOf('JANES').officeHint).toBe('ky-adair-county-magistrate');
  });

  it('filing key of one row', () => {
    const { row } = rowOf('INSCHO');
    expect(
      filingKey({
        state: 'KY',
        source: 'ky-sos',
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      }),
    ).toBe('KY|ky-sos|2026-05-19|county clerk|INSCHO, Nadalie');
  });

  it('the county list drops rows the state list owns', () => {
    const attorney = withField(
      withField(recordOf('INSCHO'), 'Office', "COMMONWEALTH'S ATTORNEY"),
      'District',
      '18',
    );
    const result = kySos.parse(body([attorney, recordOf('HALL')]), kySosParseContext);
    expect(result.rows.map((filing) => filing.row.last_name)).toEqual(['HALL']);
    expect(result.withheld).toBe(1);
    expect(result.errors).toBe(0);
  });

  it('a candidate listed twice for one office is one row', () => {
    const result = kySos.parse(body([recordOf('HALL'), recordOf('HALL')]), kySosParseContext);
    expect([result.rows.length, result.errors]).toEqual([1, 0]);
  });

  describe('combineParts', () => {
    it("reads the export a visitor downloads into the fixture's rows", () => {
      expect(kySos.parse(body(fixtureRecords()), kySosParseContext)).toEqual(parsed);
    });

    it('reads an export with no candidate as an empty list', () => {
      const part: RawPart = {
        url: KY_SOS_LIST_URL,
        label: null,
        fetchedAt: '2026-12-09T08:42:08.409Z',
        body: writeXls([]),
      };
      const combined = kySos.combineParts([part]);
      expect(Buffer.from(combined).toString('utf8').split('\r\n')).toHaveLength(2);
      // The source's own answer that no one has filed: an empty list, not a broken read.
      expect(kySos.parse(combined, kySosParseContext)).toEqual({
        rows: [],
        errors: 0,
        partyLabels: [],
        statusLabels: [],
        listedEmpty: true,
      });
    });

    it('reads an export of the header alone as an empty list', () => {
      const part: RawPart = {
        url: KY_SOS_LIST_URL,
        label: null,
        fetchedAt: '2026-12-09T08:42:08.409Z',
        body: writeXls([KY_SOS_COLUMNS]),
      };
      expect(kySos.parse(kySos.combineParts([part]), kySosParseContext)).toMatchObject({
        rows: [],
        errors: 0,
        listedEmpty: true,
      });
    });

    it('a list with records is never an empty list, even when none of them reads', () => {
      expect(parsed.listedEmpty).toBeUndefined();
      const unnamed = withField(recordOf('HALL'), 'Office', '');
      const result = kySos.parse(body([unnamed]), kySosParseContext);
      expect([result.rows.length, result.errors, result.listedEmpty]).toEqual([0, 1, undefined]);
    });

    it('an export under another header is a format change, not an empty list', () => {
      const renamed = KY_SOS_COLUMNS.map((column) => (column === 'Office' ? 'Seat' : column));
      const part: RawPart = {
        url: KY_SOS_LIST_URL,
        label: null,
        fetchedAt: '2026-12-09T08:42:08.409Z',
        body: writeXls([renamed]),
      };
      expect(() => kySos.combineParts([part])).toThrow(FilingFormatError);
      const page: RawPart = { ...part, body: new TextEncoder().encode('<html>closed</html>') };
      expect(() => kySos.combineParts([page])).toThrow(FilingFormatError);
    });
  });

  describe('fetch', () => {
    const NOW = '2026-11-29T17:46:44.000Z';

    function setup(opts: { fail?: Error }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      const session: KySosSession = {
        readSelectOptions(o) {
          calls.push(`options ${o.pageUrl} ${o.select}`);
          return Promise.resolve([]);
        },
        exportAfterChoices(o) {
          calls.push(
            `export ${o.pageUrl} [${o.choices.map((c) => `${c.select}=${c.value}`).join(',')}] [${(o.presses ?? []).join(',')}] ${o.buttonText}`,
          );
          if (opts.fail !== undefined) {
            return Promise.reject(opts.fail);
          }
          const result: ExportResult = {
            bytes: exportOf(fixtureRecords()),
            suggestedName: 'candidates.xls',
            finalUrl: KY_SOS_LIST_URL,
            status: 200,
          };
          return Promise.resolve(result);
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createKySos({ openSession: () => Promise.resolve(session) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: kySosParseContext,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, closed: () => closed };
    }

    it('the page without a selector is exported once, with no choice and no label', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(KY_SOS_PAGE.electionSelect).toBeNull();
      expect(calls).toEqual([`export ${KY_SOS_LIST_URL} [] [] ${KY_EXPORT_CONTROL}`]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/KY/2026-11-29/ky-sos/174644Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/KY/2026-11-29/ky-sos/174644Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect([sidecar.url, sidecar.parts]).toEqual([KY_SOS_LIST_URL, [KY_SOS_LIST_URL]]);
      const stored = await bucket.getBytes(snapshot?.bodyKey ?? '');
      expect(kySos.parse(stored ?? new Uint8Array(), kySosParseContext)).toEqual(parsed);
    });

    it('fetch presses only listed controls', async () => {
      const { calls, adapter, ctx } = setup({});
      await adapter.fetch(ctx);
      // One press of the recorded export control; no option read or chosen, nothing typed.
      expect(calls).toHaveLength(1);
      expect(calls[0]).toContain(`[] [] ${KY_EXPORT_CONTROL}`);
      expect(KY_SOS_HOSTS).toEqual(['web.sos.ky.gov']);
    });

    it("fetch maps the fetch layer's refusals", async () => {
      const refused = setup({ fail: new BrowserExportError('disallowed', 'refused_path') });
      await expect(refused.adapter.fetch(refused.ctx)).rejects.toMatchObject({
        name: 'FilingFetchError',
        reason: 'disallowed',
      });
      expect(refused.closed()).toBe(1);
      const challenge = setup({ fail: new BrowserExportError('challenge', 'http_403') });
      await expect(challenge.adapter.fetch(challenge.ctx)).rejects.toMatchObject({
        reason: 'challenge',
      });
      const network = setup({ fail: new Error('net::ERR_CONNECTION_RESET') });
      await expect(network.adapter.fetch(network.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      const failed = setup({ fail: new BrowserExportError('error', 'no_download') });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      const noSession = createKySos({ openSession: () => Promise.reject(new Error('launch')) });
      await expect(noSession.fetch(failed.ctx)).rejects.toMatchObject({ reason: 'fetch_failed' });
    });
  });

  it('declares the source', () => {
    expect(kySos).toMatchObject({
      id: 'ky-sos',
      state: 'KY',
      class: 'form_driven',
      conditional: false,
      coversLocalOffices: true,
    });
  });
});
