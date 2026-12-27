import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { ExportResult, SelectOption } from '../../../lib/fetch/browser.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { readParts } from '../../state-files.ts';
import { filingParty, mapStatus } from '../../status-map.ts';
import { FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';
import { KY_EXPORT_CONTROL, KY_PART_COLUMNS } from '../ky-common/lists.ts';
import type { KySosSession } from '../ky-common/lists.ts';
import { writeXls } from '../ky-common/xls-writer.ts';
import { kySosStatewideParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  KY_SOS_STATEWIDE_COLUMNS,
  KY_SOS_STATEWIDE_CONTACT_COLUMNS,
  KY_SOS_STATEWIDE_ELECTION_SELECT,
  KY_SOS_STATEWIDE_LIST_URL,
  createKySosStatewide,
  kySosStatewide,
} from './adapter.ts';
import { KY_SOS_STATEWIDE_PRESENCE, KY_SOS_STATEWIDE_STATUS_MAP } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'ky-sos-statewide-2026-12-09.csv'));
const MALFORMED = readFileSync(join(FIXTURES, 'ky-sos-statewide-malformed.csv'));
const COMBINED = [...KY_PART_COLUMNS, ...KY_SOS_STATEWIDE_COLUMNS];
const LABEL = '2027 Primary Election';
const CONTEXT = kySosStatewideParseContext;

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[COMBINED.indexOf(column)] = value;
  return copy;
}

function recordOf(last: string): string[] {
  const found = fixtureRecords().find((record) => record[COMBINED.indexOf('Last Name')] === last);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

function exportOf(records: readonly (readonly string[])[]): Uint8Array {
  return writeXls([
    KY_SOS_STATEWIDE_COLUMNS,
    ...records.map((record) => record.slice(KY_PART_COLUMNS.length)),
  ]);
}

function part(records: readonly (readonly string[])[], label: string | null = LABEL): RawPart {
  return {
    url: KY_SOS_STATEWIDE_LIST_URL,
    label,
    fetchedAt: '2026-12-09T08:42:08.409Z',
    body: exportOf(records),
  };
}

function body(records: readonly (readonly string[])[], label: string | null = LABEL): Uint8Array {
  return kySosStatewide.combineParts([part(records, label)]);
}

const parsed = kySosStatewide.parse(LIST, CONTEXT);

function rowOf(last: string) {
  const found = parsed.rows.find((filing) => filing.row.last_name === last);
  if (found === undefined) {
    throw new Error('no parsed row of that name');
  }
  return found;
}

describe('the Kentucky Secretary of State filings adapter', () => {
  it('parses the saved list', () => {
    // The whole list of 2026-12-09: ten filings for the 2027 primary, every one read.
    expect(parsed.rows).toHaveLength(10);
    expect(parsed.errors).toBe(0);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect([filing.row.election_date, filing.electionKind]).toEqual(['2027-05-18', 'primary']);
      expect(filing.row.source_url).toBe(KY_SOS_STATEWIDE_LIST_URL);
    }
  });

  it('reads the row fields from their columns', () => {
    expect(rowOf('Durbin').row).toMatchObject({
      office_text: "Commonwealth's Attorney (unexpired term)",
      district_text: 'District 17',
      jurisdiction_text: null,
      party: 'republican',
      filed_on: '2026-11-13',
      status: KY_SOS_STATEWIDE_PRESENCE,
    });
  });

  it('refuses a changed header', () => {
    expect(() => kySosStatewide.parse(MALFORMED, CONTEXT)).toThrow(FilingFormatError);
    const renamed = KY_SOS_STATEWIDE_COLUMNS.map((c) => (c === 'Date filed' ? 'Filed Date' : c));
    expect(() => kySosStatewide.combineParts([{ ...part([]), body: writeXls([renamed]) }])).toThrow(
      FilingFormatError,
    );
  });

  it('refuses an HTML error page', () => {
    const page = new TextEncoder().encode('<html><body>Service Unavailable</body></html>');
    expect(() => kySosStatewide.parse(page, CONTEXT)).toThrow(FilingFormatError);
    expect(() => kySosStatewide.combineParts([{ ...part([]), body: page }])).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    // The list has no phone column; the test row carries a phone number in its address column.
    const built = withField(recordOf('Shell'), 'POBox Addr.', '919-555-0100');
    const one = kySosStatewide.parse(body([built]), CONTEXT);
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
    expect(
      KY_SOS_STATEWIDE_CONTACT_COLUMNS.every((c) => KY_SOS_STATEWIDE_COLUMNS.includes(c)),
    ).toBe(true);
  });

  it('name parts of five rows', () => {
    const parts = (last: string) => {
      const { first_name, middle_name, last_name, suffix } = rowOf(last).row;
      return { first_name, middle_name, last_name, suffix };
    };
    expect(parts('Metcalf')).toEqual({
      first_name: 'Mark',
      middle_name: 'H.',
      last_name: 'Metcalf',
      suffix: null,
    });
    expect(parts('Whitfield')).toEqual({
      first_name: 'Jack',
      middle_name: null,
      last_name: 'Whitfield',
      suffix: null,
    });
    expect(parts('Hardin')).toEqual({
      first_name: 'Rick',
      middle_name: 'Allen',
      last_name: 'Hardin',
      suffix: null,
    });
    expect(parts('St. Amand')).toEqual({
      first_name: 'Brett',
      middle_name: 'Frederick',
      last_name: 'St. Amand',
      suffix: null,
    });
    expect(parts('Durbin')).toEqual({
      first_name: 'Denise',
      middle_name: 'Trauth',
      last_name: 'Durbin',
      suffix: null,
    });
  });

  it('every status label is mapped', () => {
    // No row of the saved list is marked; a marked row's label maps.
    expect(parsed.statusLabels).toEqual([]);
    const withdrawn = withField(recordOf('Shell'), 'Withdrawn', 'Yes');
    const disqualified = withField(recordOf('Ball'), 'Disqualified', 'Yes');
    const result = kySosStatewide.parse(body([withdrawn, disqualified]), CONTEXT);
    expect(result.statusLabels).toEqual(['Disqualified: Yes', 'Withdrawn: Yes']);
    for (const label of result.statusLabels) {
      expect(() => mapStatus(KY_SOS_STATEWIDE_STATUS_MAP, label)).not.toThrow();
    }
    expect(result.rows.map((filing) => filing.row.status)).toEqual(['withdrawn', 'disqualified']);
  });

  it('an unknown status label fails', () => {
    const changed = withField(recordOf('Shell'), 'Withdrawn', 'Pending');
    const result = kySosStatewide.parse(body([changed]), CONTEXT);
    expect(result.statusLabels).toEqual(['Withdrawn: Pending']);
    expect(() => mapStatus(KY_SOS_STATEWIDE_STATUS_MAP, 'Withdrawn: Pending')).toThrow();
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual(['Republican Party']);
    expect(parsed.partyLabels.map((label) => filingParty(label))).toEqual(['republican']);
  });

  it('the election comes from the selector label', () => {
    const combined = kySosStatewide.combineParts([
      part([recordOf('Shell')], '2027 General Election'),
      part([recordOf('Ball')], LABEL),
    ]);
    const result = kySosStatewide.parse(combined, CONTEXT);
    expect(result.rows.map((f) => [f.row.last_name, f.row.election_date, f.electionKind])).toEqual([
      ['Shell', '2027-11-02', 'general'],
      ['Ball', '2027-05-18', 'primary'],
    ]);
    // A label the adapter cannot read places no row.
    const unread = kySosStatewide.parse(body([recordOf('Ball')], 'Directory of Offices'), CONTEXT);
    expect([unread.rows.length, unread.errors]).toEqual([0, 1]);
  });

  it('a row outside the rules keeps a null hint', () => {
    const other = withField(recordOf('Shell'), 'Office', 'Lieutenant Governor');
    const result = kySosStatewide.parse(body([other]), CONTEXT);
    expect(result.rows[0]?.officeHint).toBeNull();
    // The context holds no Commonwealth's attorney of the 17th circuit, so the saved row stays unplaced.
    expect(rowOf('Durbin').officeHint).toBeNull();
    expect(rowOf('Comer').officeHint).toBe('ky-governor-of-kentucky');
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(9);
  });

  it('filing key of one row', () => {
    const { row } = rowOf('Coleman');
    expect(
      filingKey({
        state: 'KY',
        source: 'ky-sos-statewide',
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      }),
    ).toBe('KY|ky-sos-statewide|2027-05-18|attorney general|Coleman, Russell');
  });

  it("reads the export a visitor downloads into the fixture's rows", () => {
    expect(kySosStatewide.parse(body(fixtureRecords()), CONTEXT)).toEqual(parsed);
  });

  describe('fetch', () => {
    const NOW = '2026-12-09T08:42:08.000Z';
    const OPTIONS: readonly SelectOption[] = [
      { value: '', label: '' },
      { value: '91', label: '2028 Primary Election' },
      { value: '89', label: '2027 Primary Election' },
      { value: '90', label: '2026 General Election' },
      { value: '92', label: '2025 Special Election' },
      { value: '93', label: 'Directory' },
    ];

    function setup(opts: { fail?: Error; options?: readonly SelectOption[] }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      const session: KySosSession = {
        readSelectOptions(o) {
          calls.push(`options ${o.pageUrl} ${o.select}`);
          return Promise.resolve(opts.options ?? OPTIONS);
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
            suggestedName: 'statewide.xls',
            finalUrl: KY_SOS_STATEWIDE_LIST_URL,
            status: 200,
          };
          return Promise.resolve(result);
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createKySosStatewide({ openSession: () => Promise.resolve(session) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: CONTEXT,
        previous: null,
      };
      return { bucket, calls, adapter, ctx, closed: () => closed };
    }

    it('the selector keeps this year and next', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      const select = KY_SOS_STATEWIDE_ELECTION_SELECT;
      // Today is in 2026: the 2026 and 2027 options, in the selector's order; not 2028 or 2025.
      expect(calls).toEqual([
        `options ${KY_SOS_STATEWIDE_LIST_URL} ${select}`,
        `export ${KY_SOS_STATEWIDE_LIST_URL} [${select}=89] [] ${KY_EXPORT_CONTROL}`,
        `export ${KY_SOS_STATEWIDE_LIST_URL} [${select}=90] [] ${KY_EXPORT_CONTROL}`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/KY/2026-12-09/ky-sos-statewide/084208Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/KY/2026-12-09/ky-sos-statewide/084208Z.json')) ??
              [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.parts).toEqual([KY_SOS_STATEWIDE_LIST_URL]);
      // Every election has the page's one address, so each is kept by its label too.
      const kept = await readParts(bucket, 'ky-sos-statewide');
      expect(Object.keys(kept)).toHaveLength(2);
      for (const [key, { label }] of Object.entries(kept)) {
        expect(key).toBe(`${KY_SOS_STATEWIDE_LIST_URL}#${label ?? ''}`);
      }
      const stored = kySosStatewide.parse(
        (await bucket.getBytes(snapshot?.bodyKey ?? '')) ?? new Uint8Array(),
        CONTEXT,
      );
      // The 2026 general's part places no row: the filings were made for the 2027 primary.
      expect(stored.rows).toHaveLength(10);
      expect(stored.errors).toBe(10);
    });

    it('fetch presses only listed controls', async () => {
      const { calls, adapter, ctx } = setup({});
      await adapter.fetch(ctx);
      const exports = calls.filter((call) => call.startsWith('export '));
      // Each press is the recorded export control after choosing one listed option; nothing is typed.
      for (const call of exports) {
        expect(call.endsWith(`[] ${KY_EXPORT_CONTROL}`)).toBe(true);
        const value = /=(\d+)\]/u.exec(call)?.[1];
        expect(OPTIONS.some((option) => option.value === value)).toBe(true);
      }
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
      const none = setup({ options: [{ value: '80', label: '2024 General Election' }] });
      await expect(none.adapter.fetch(none.ctx)).rejects.toMatchObject({ reason: 'fetch_failed' });
      expect(none.calls).toHaveLength(1);
    });
  });

  it('declares the source', () => {
    expect(kySosStatewide).toMatchObject({
      id: 'ky-sos-statewide',
      state: 'KY',
      class: 'form_driven',
      conditional: false,
      coversLocalOffices: false,
    });
  });
});
