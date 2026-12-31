import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { SelectOption, TablePage } from '../../../lib/fetch/browser.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { readParts } from '../../state-files.ts';
import { FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';
import { ksParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  KS_COMBINED_COLUMNS,
  KS_ELECTION_SELECT,
  KS_GRID_COLUMNS,
  KS_GRID_CONTACT_COLUMNS,
  KS_HOST,
  KS_LIST_PAGE,
  KS_RESULTS_SELECTOR,
  KS_SOS_LIVE_DEPS,
  KS_SOS_NAME_FORMAT,
  KS_SUBMIT_CONTROL,
  combineKsParts,
  createKsSos,
  ksElectionOfLabel,
  ksFiledOn,
  ksOfficeText,
  ksPartOfResults,
  ksSos,
  parseKsList,
  resolveKsElection,
} from './adapter.ts';
import type { KsSosSession } from './adapter.ts';
import { KS_SOS_PRESENCE_STATUS, ksParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'ks-sos-2026-12-15.csv'));
const PART = readFileSync(join(FIXTURES, 'ks-sos-part-2026-12-15.html'));
const GENERAL = '2026 General';
const PRIMARY = '2026 Primary';

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[KS_COMBINED_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[KS_COMBINED_COLUMNS.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A combined body of the header and the given records, as `combineKsParts` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [KS_COMBINED_COLUMNS, ...records].map((r) => `${line(r)}\r\n`).join(''),
  );
}

function recordOf(last: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'Last Name') === last);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

function part(html: string | Uint8Array, label = GENERAL): RawPart {
  return {
    url: KS_LIST_PAGE,
    label,
    fetchedAt: '2026-12-15T20:18:22.960Z',
    body: typeof html === 'string' ? new TextEncoder().encode(html) : html,
  };
}

/** The saved part relabelled for another election. */
function partFor(election: string): string {
  return PART.toString('utf8').replace(`>${GENERAL}</span>`, `>${election}</span>`);
}

/** A part of one table with the given rows of 25 cells each, as the page writes it. */
function tablePart(rows: readonly (readonly string[])[], columns = KS_GRID_COLUMNS): string {
  const head = columns.map((c) => `<th scope="col">${c}</th>`).join('');
  const cells = rows
    .map((r) => `<tr class="gvResults">${r.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('');
  return `<div><span id="lblElection">${GENERAL}</span><table id="gvCandidateList"><tbody><tr bgcolor="LightGrey">${head}</tr>${cells}</tbody></table></div>`;
}

/** One table row of a statewide office: the given office, name and party, contact cells as given. */
function tableRow(input: {
  office: string;
  first: string;
  last: string;
  party: string;
  address?: string;
  phone?: string;
  email?: string;
}): string[] {
  const address = input.address ?? '&nbsp;';
  const phone = input.phone ?? '&nbsp;';
  const email = input.email ?? '&nbsp;';
  return [
    `${input.first} ${input.last}`,
    input.office,
    '0',
    '0',
    '0',
    input.party,
    'Mr.',
    input.first,
    '&nbsp;',
    input.last,
    '&nbsp;',
    address,
    'Testville',
    '00000',
    address,
    'Testville',
    '00000',
    phone,
    phone,
    phone,
    email,
    'https://example.test',
    '05/12/2026',
    'Testville',
    '&nbsp;',
  ];
}

const parsed = parseKsList(LIST, ksParseContext);

function filingOf(last: string) {
  const found = parsed.rows.find((filing) => filing.row.last_name === last);
  if (found === undefined) {
    throw new Error('no such parsed row');
  }
  return found;
}

describe('the Kansas adapter', () => {
  it('parses the saved list', () => {
    // 20 rows: 17 of the 2026 General list and 3 of the 2026 Primary list.
    expect(fixtureRecords()).toHaveLength(20);
    expect(parsed.rows).toHaveLength(20);
    expect(parsed.errors).toBe(0);
    expect(parsed.listedEmpty).toBeUndefined();
    for (const filing of parsed.rows) {
      expect(() => AllowedFilingRowSchema.parse(filing.row)).not.toThrow();
      expect(filing.row.source_url).toBe(KS_LIST_PAGE);
      expect(filing.row.jurisdiction_text).toBeNull();
      expect(['2026-11-03', '2026-08-04']).toContain(filing.row.election_date);
    }
    expect(parsed.rows.filter((f) => f.row.election_date === '2026-08-04')).toHaveLength(3);
  });

  it('reads the row fields from their columns', () => {
    expect(filingOf('Langworthy').row).toMatchObject({
      name: 'Langworthy, Paula D.',
      office_text: 'District Court Judge, District 18, Division 4',
      district_text: 'District 18',
      party: 'republican',
      filed_on: '2025-12-16',
      status: 'filed',
      election_date: '2026-11-03',
    });
    expect(filingOf('Langworthy').electionKind).toBe('general');
    expect(filingOf('Rosen').row).toMatchObject({
      office_text: 'Supreme Court Justice, Position 4',
      district_text: null,
      party: null,
      filed_on: '2026-08-21',
    });
    expect(filingOf('Clifford').row.office_text).toBe(
      'Member, State Board of Education, District 5',
    );
    expect(filingOf('Masterson').row).toMatchObject({
      name: 'Masterson, Ty',
      office_text: 'Governor / Lt. Governor',
    });
    expect(filingOf("O'Hara").row.election_date).toBe('2026-08-04');
    expect(filingOf("O'Hara").electionKind).toBe('primary');
  });

  it('a judicial candidate with no party on the general list stands for retention', () => {
    const kinds = (last: string) => filingOf(last).electionKind;
    expect(['Rosen', 'Hurst', 'Geier', 'Johnson', 'Ashford', 'Dixon'].map(kinds)).toEqual([
      'retention',
      'retention',
      'retention',
      'retention',
      'retention',
      'retention',
    ]);
    // A district judge on the party ballot, and on the primary list, is not.
    expect(kinds('Langworthy')).toBe('general');
    expect(kinds('Macias')).toBe('primary');
    // An office that is not a judge's with no party stays a general.
    const noParty = withField(recordOf('Koehn'), 'Party', '');
    expect(parseKsList(body([noParty]), ksParseContext).rows[0]?.electionKind).toBe('general');
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'ks-sos-malformed.csv'));
    expect(() => parseKsList(malformed, ksParseContext)).toThrow(FilingFormatError);
    expect(() => parseKsList(body([]).slice(0, 20), ksParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    const page = new TextEncoder().encode('<html><body>Service Unavailable</body></html>');
    expect(() => parseKsList(page, ksParseContext)).toThrow(FilingFormatError);
    expect(() => combineKsParts([part('<html><body>Service Unavailable</body></html>')])).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    expect(KS_GRID_CONTACT_COLUMNS).toEqual([
      'Home Address',
      'Home City',
      'Home Zip',
      'Mailing Address',
      'Mailing City',
      'Mailing Zip',
      'Home Phone',
      'Work Phone',
      'Cell Phone',
      'Email',
      'Web Address',
      'Ballot City',
      'Running Mate Ballot City',
    ]);
    // The saved part carries the synthetic values in its contact cells; none reaches the body or a row.
    const partText = PART.toString('utf8');
    expect(partText).toContain('fixture@example.test');
    expect(partText).toContain('123 Fixture St, Testville, ZZ 00000');
    expect(partText).toContain('555-0100');
    const combined = Buffer.from(combineKsParts([part(PART)])).toString('utf8');
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Testville']) {
      expect(combined).not.toContain(value);
      expect(JSON.stringify(parsed)).not.toContain(value);
    }
    // A one-row table with a phone the personal-data check matches, proving the cells are dropped.
    const marked = tablePart([
      tableRow({
        office: 'Secretary of State',
        first: 'Fixture',
        last: 'Person',
        party: 'Republican',
        address: '123 Fixture St, Testville, ZZ 00000',
        phone: '919-555-0100',
        email: 'fixture@example.test',
      }),
    ]);
    const one = combineKsParts([part(marked)]);
    const result = ksSos.parse(one, ksParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = `${Buffer.from(one).toString('utf8')}${JSON.stringify(result)}`;
    for (const value of [
      '919-555-0100',
      '123 Fixture St',
      'fixture@example.test',
      'Testville',
      'example.test',
    ]) {
      expect(text).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    expect(filingOf('Graham').row).toMatchObject({
      name: 'Graham, David C',
      first_name: 'David',
      middle_name: 'C',
      last_name: 'Graham',
      suffix: null,
    });
    expect(filingOf('Robertson').row).toMatchObject({
      name: 'Robertson, Bobby Joe Jr',
      first_name: 'Bobby',
      middle_name: 'Joe',
      last_name: 'Robertson',
    });
    expect(filingOf('Robertson').row.suffix).not.toBeNull();
    // The list writes a comma after a last name that has a suffix; the name does not keep it.
    expect(filingOf('Johnson').row).toMatchObject({
      name: 'Johnson, Fred W. Jr.',
      first_name: 'Fred',
      middle_name: 'W.',
      last_name: 'Johnson',
    });
    expect(filingOf('Johnson').row.suffix).not.toBeNull();
    // A nickname in the Middle column is not a middle name.
    expect(filingOf('Sutton').row).toMatchObject({
      name: 'Sutton, William (Bill)',
      first_name: 'William',
      middle_name: null,
      last_name: 'Sutton',
    });
    expect(filingOf('Macias').row).toMatchObject({
      first_name: 'Richard',
      middle_name: 'A.',
      last_name: 'Macias',
    });
    expect(KS_SOS_NAME_FORMAT).toBe('last_first');
  });

  it('every status label is mapped', () => {
    // The list has no status column: presence is the status.
    expect(parsed.statusLabels).toEqual([]);
    expect(CandidacyStatusFromFilingSchema.parse(KS_SOS_PRESENCE_STATUS)).toBe('filed');
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(new Set(['filed']));
  });

  it('an unknown status label fails: a status column the table gains is refused, never defaulted', () => {
    const row = tableRow({
      office: 'Secretary of State',
      first: 'Fixture',
      last: 'Person',
      party: '',
    });
    const withStatus = tablePart([[...row, 'Withdrawn']], [...KS_GRID_COLUMNS, 'Status']);
    expect(() => combineKsParts([part(withStatus)])).toThrow(FilingFormatError);
    // An election the parse cannot place is counted, not defaulted.
    const special = withField(recordOf('Koehn'), 'Election', '2026 Special');
    const result = parseKsList(body([special]), ksParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Democratic',
      'Libertarian',
      'Republican',
      'United Kansas',
      'independent',
    ]);
    expect(parsed.partyLabels.map((label) => ksParty(label))).toEqual([
      'democratic',
      'libertarian',
      'republican',
      'united_kansas',
      'independent',
    ]);
    expect(ksParty('')).toBeNull();
    expect(filingOf('Morgan').row.party).toBe('united_kansas');
  });

  it('a row outside the rules keeps a null hint', () => {
    const hint = (last: string) => filingOf(last).officeHint;
    // A magistrate position K.S.A. 20-338 does not place, and a court the context lacks.
    expect(hint('Ashford')).toBeNull();
    expect(hint('Johnson')).toBeNull();
    // An office no rule matches.
    const county = withField(recordOf('Koehn'), 'Office', 'County Commissioner');
    expect(parseKsList(body([county]), ksParseContext).rows[0]?.officeHint).toBeNull();
    expect(hint('Graham')).toBe('ks-kansas-u-s-senator-class-2');
    expect(hint('Robertson')).toBe('ks-kansas-state-house-district-73');
    expect(hint('Dixon')).toBe(
      'ks-greeley-county-unified-government-greeley-county-district-magistrate-judge',
    );
    expect(hint('Geier')).toBe('ks-kansas-district-judge-3rd-judicial-district');
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(18);
  });

  it('filing key of one row', () => {
    const row = filingOf('Miller').row;
    expect(
      filingKey({
        state: 'KS',
        source: 'ks-sos',
        electionDate: row.election_date,
        officeText: row.office_text,
        rawName: row.name,
      }),
    ).toBe('KS|ks-sos|2026-11-03|kansas senate, district 25|Miller, Silas J.');
  });

  it('a short row, an empty last name, a number cell that is not one or a bad date is counted, not kept', () => {
    const koehn = recordOf('Koehn');
    const result = parseKsList(
      body([
        koehn.slice(0, 6),
        withField(koehn, 'Last Name', ' '),
        withField(koehn, 'District', 'At Large'),
        withField(koehn, 'Date Filed', '02/30/2026'),
        withField(koehn, 'Office', ''),
      ]),
      ksParseContext,
    );
    expect([result.rows.length, result.errors]).toEqual([0, 5]);
    // An empty Date Filed is no date, not an error.
    const undated = parseKsList(body([withField(koehn, 'Date Filed', '')]), ksParseContext);
    expect([undated.rows[0]?.row.filed_on, undated.errors]).toEqual([null, 0]);
  });

  it('a repeated row is one filing; a copy that disagrees is counted', () => {
    const koehn = recordOf('Koehn');
    const same = parseKsList(body([koehn, koehn]), ksParseContext);
    expect([same.rows.length, same.errors]).toEqual([1, 0]);
    const other = withField(koehn, 'Party', 'Republican');
    const differs = parseKsList(body([koehn, other]), ksParseContext);
    expect([differs.rows.length, differs.errors]).toEqual([1, 1]);
  });

  it('the election is read from its label and dated by statute', () => {
    expect(ksElectionOfLabel(' 2026 General ')).toBe(GENERAL);
    expect(ksElectionOfLabel('2026 Primary')).toBe(PRIMARY);
    expect(ksElectionOfLabel('2017 Special')).toBeNull();
    expect(ksElectionOfLabel('2024 Presidential Preference Primary')).toBeNull();
    expect(resolveKsElection(GENERAL)).toEqual({ date: '2026-11-03', kind: 'general' });
    expect(resolveKsElection(PRIMARY)).toEqual({ date: '2026-08-04', kind: 'primary' });
    expect(resolveKsElection('2028 Primary')).toEqual({ date: '2028-08-01', kind: 'primary' });
    expect(resolveKsElection('2028 General')).toEqual({ date: '2028-11-07', kind: 'general' });
    expect(resolveKsElection('2017 Special')).toBeNull();
  });

  it('the office text is the Office cell and the numbers other than 0', () => {
    expect(ksOfficeText('Kansas House of Representatives', 73, null, null)).toBe(
      'Kansas House of Representatives, District 73',
    );
    expect(ksOfficeText('District Magistrate Judge', 25, 1, null)).toBe(
      'District Magistrate Judge, District 25, Position 1',
    );
    expect(ksOfficeText('District Court Judge', 18, null, 4)).toBe(
      'District Court Judge, District 18, Division 4',
    );
    expect(ksOfficeText('Secretary of State', null, null, null)).toBe('Secretary of State');
  });

  it('reads the Date Filed cell', () => {
    expect(ksFiledOn('05/12/2026')).toBe('2026-05-12');
    expect(ksFiledOn('8/3/2026')).toBe('2026-08-03');
    expect(ksFiledOn('02/29/2026')).toBeNull();
    expect(ksFiledOn('2026-05-12')).toBeNull();
  });

  describe('combineKsParts', () => {
    it('writes each table row after its part and election, the allow-listed cells only', () => {
      const combined = combineKsParts([part(PART)]);
      const records: string[][] = parseCsv(Buffer.from(combined).toString('utf8'));
      expect(records[0]).toEqual([...KS_COMBINED_COLUMNS]);
      expect(records.slice(1)).toEqual(
        fixtureRecords().filter((record) => field(record, 'Election') === GENERAL),
      );
      // Same parts, same bytes, whatever their order.
      const primary = part(partFor(PRIMARY), PRIMARY);
      expect(
        Buffer.from(combineKsParts([primary, part(PART)])).equals(
          Buffer.from(combineKsParts([part(PART), primary])),
        ),
      ).toBe(true);
      const both: string[][] = parseCsv(
        Buffer.from(combineKsParts([primary, part(PART)])).toString('utf8'),
      );
      expect(both.slice(1).map((record) => field(record, 'Election'))).toEqual([
        ...Array.from({ length: 17 }, () => GENERAL),
        ...Array.from({ length: 17 }, () => PRIMARY),
      ]);
    });

    it('no parts is the header alone, read as a list with no one on it', () => {
      const result = parseKsList(combineKsParts([]), ksParseContext);
      expect([result.rows.length, result.errors, result.listedEmpty]).toEqual([0, 0, true]);
    });

    it('writes a table row of another width as a row the parse counts', () => {
      const short = tablePart([['Fixture Person', 'Secretary of State', '0']]);
      const result = parseKsList(combineKsParts([part(short)]), ksParseContext);
      expect([result.rows.length, result.errors]).toEqual([0, 1]);
    });

    it('refuses a page, another header or an election it does not read', () => {
      expect(() => combineKsParts([part('<!doctype html><title>Candidate Lists</title>')])).toThrow(
        FilingFormatError,
      );
      const renamed = KS_GRID_COLUMNS.map((c) => (c === 'Party' ? 'Affiliation' : c));
      expect(() => combineKsParts([part(tablePart([], renamed))])).toThrow(FilingFormatError);
      expect(() => combineKsParts([part(partFor('2017 Special'))])).toThrow(FilingFormatError);
    });

    it('a part keeps the election label and the table of the results panel, nothing else', () => {
      const panel = `<div id="pnlElectionCandidateResults"><h2>Candidates for the 2026 General</h2>${tablePart([])}<input type="submit" value="Print Candidate List"></div>`;
      const kept = Buffer.from(ksPartOfResults(panel)).toString('utf8');
      expect(kept).toContain('lblElection');
      expect(kept).toContain('gvCandidateList');
      expect(kept).not.toContain('Print Candidate List');
      expect(kept).not.toContain('<h2>');
      expect(() => ksPartOfResults('<div><p>Choose an election:</p></div>')).toThrow(
        FilingFormatError,
      );
    });
  });

  describe('fetch', () => {
    const NOW = '2026-12-15T20:28:05.521Z';
    const OPTIONS: readonly SelectOption[] = [
      { value: '36', label: GENERAL },
      { value: '35', label: PRIMARY },
      { value: '34', label: '2024 General' },
      { value: '33', label: '2024 Presidential Preference Primary' },
      { value: '24', label: '2017 Special' },
    ];
    const BY_VALUE: Readonly<Record<string, string>> = { '36': GENERAL, '35': PRIMARY };

    function setup(opts: { fail?: Error; html?: string; options?: readonly SelectOption[] }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      const session: KsSosSession = {
        readSelectOptions(o) {
          calls.push(`options ${o.pageUrl} ${o.select}`);
          return Promise.resolve(opts.options ?? OPTIONS);
        },
        readTablePages(o) {
          const value = o.choices[0]?.value ?? '';
          calls.push(
            `read ${o.pageUrl} ${o.table} ${(o.presses ?? []).join('+')} ${o.choices.map((c) => `${c.select}=${c.value}`).join(',')}`,
          );
          if (opts.fail !== undefined) {
            return Promise.reject(opts.fail);
          }
          const page: TablePage = {
            url: o.pageUrl,
            html: `<div id="pnlElectionCandidateResults">${opts.html ?? partFor(BY_VALUE[value] ?? '')}</div>`,
          };
          return Promise.resolve([page]);
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createKsSos({ openSession: () => Promise.resolve(session) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: ksParseContext,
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
      const failed = setup({ fail: new BrowserExportError('error', 'table') });
      await expect(failed.adapter.fetch(failed.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      const notTheList = setup({ html: '<p>Service Unavailable</p>' });
      await expect(notTheList.adapter.fetch(notTheList.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      expect(notTheList.closed()).toBe(1);
      expect(notTheList.bucket.keys()).toEqual([]);
      // The page answers with another election's table than the one chosen.
      const another = setup({ html: partFor('2024 General') });
      await expect(another.adapter.fetch(another.ctx)).rejects.toMatchObject({
        reason: 'fetch_failed',
      });
      const noSession = createKsSos({ openSession: () => Promise.reject(new Error('launch')) });
      await expect(noSession.fetch(failed.ctx)).rejects.toMatchObject({ reason: 'fetch_failed' });
    });

    it("stores one combined body of this year's and next year's general and primary lists", async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toEqual([
        `options ${KS_LIST_PAGE} ${KS_ELECTION_SELECT}`,
        `read ${KS_LIST_PAGE} ${KS_RESULTS_SELECTOR} ${KS_SUBMIT_CONTROL} ${KS_ELECTION_SELECT}=36`,
        `read ${KS_LIST_PAGE} ${KS_RESULTS_SELECTOR} ${KS_SUBMIT_CONTROL} ${KS_ELECTION_SELECT}=35`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/KS/2026-12-15/ks-sos/202805Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/KS/2026-12-15/ks-sos/202805Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.url).toBe(KS_LIST_PAGE);
      expect(sidecar.parts).toEqual([KS_LIST_PAGE]);
      // Every election has the page's one address, so each is kept by its label too.
      const kept = await readParts(bucket, 'ks-sos');
      expect(Object.keys(kept)).toHaveLength(2);
      for (const [key, { label }] of Object.entries(kept)) {
        expect(key).toBe(`${KS_LIST_PAGE}#${label ?? ''}`);
      }
      const stored = await bucket.getBytes(snapshot?.bodyKey ?? '');
      const expected = combineKsParts([part(PART), part(partFor(PRIMARY), PRIMARY)]);
      expect(Buffer.from(stored ?? []).equals(Buffer.from(expected))).toBe(true);
      expect(parseKsList(stored ?? new Uint8Array(), ksParseContext).rows).toHaveLength(34);
    });

    it('stores the header alone when the list offers no election of this year or the next', async () => {
      const { adapter, ctx, calls, bucket } = setup({ options: OPTIONS.slice(2) });
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toHaveLength(1);
      const stored = await bucket.getBytes(snapshot?.bodyKey ?? '');
      expect(parseKsList(stored ?? new Uint8Array(), ksParseContext).listedEmpty).toBe(true);
    });
  });

  it('declares the source', () => {
    expect(ksSos).toMatchObject({
      id: 'ks-sos',
      state: 'KS',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: false,
    });
    expect(typeof ksSos.combineParts).toBe('function');
    expect(KS_HOST).toBe('sos.ks.gov');
    expect(new URL(KS_LIST_PAGE).hostname).toBe(KS_HOST);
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
          ...filingsRunContext({ bucket: memoryBucket(), now: '2026-12-31T09:29:00.000Z' }),
          fetcher: fetcher as never,
        },
        parse: ksParseContext,
        previous: null,
      };
    };

    await expect(
      KS_SOS_LIVE_DEPS.openSession(makeCtx({ kind: 'disallowed', reason: 'local_only' })),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'disallowed' });

    await expect(
      KS_SOS_LIVE_DEPS.openSession(makeCtx({ kind: 'error', status: 403, reason: 'http_status' })),
    ).rejects.toMatchObject({ name: 'FilingFetchError', reason: 'challenge' });
  });
});
