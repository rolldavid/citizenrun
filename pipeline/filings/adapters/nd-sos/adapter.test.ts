import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema, CandidacyStatusFromFilingSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { BrowserExportError } from '../../../lib/fetch/browser.ts';
import type { TablePage } from '../../../lib/fetch/browser.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { filingKey } from '../../filing-key.ts';
import { nameFormatOf } from '../../name-parts.ts';
import { FilingSidecarSchema } from '../../raw-snapshot.ts';
import { FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';
import { ndParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  ND_COMBINED_COLUMNS,
  ND_ELECTION_IDS,
  ND_FORM_SELECTOR,
  ND_GRID_COLUMNS,
  ND_GRID_CONTACT_COLUMNS,
  ND_HOST,
  ND_LIST_PAGE,
  ND_SEARCH_CONTROL,
  ND_SOS_NAME_FORMAT,
  combineNdParts,
  createNdSos,
  ndElectionOfHeader,
  ndListUrl,
  ndOfficeText,
  ndPartOfForm,
  ndSos,
  parseNdList,
  resolveNdElection,
} from './adapter.ts';
import type { NdSosSession } from './adapter.ts';
import { ND_SOS_PRESENCE_STATUS, ndParty } from './status-map.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'nd-sos-2026-12-15.csv'));
const PART = readFileSync(join(FIXTURES, 'nd-sos-part-2026-12-15.html'));
const PART_URL = 'https://vip.sos.nd.gov/candidatelist.aspx?eid=348';
const GENERAL = '2026 General Election';

function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(LIST.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[ND_COMBINED_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[ND_COMBINED_COLUMNS.indexOf(column)] = value;
  return copy;
}

function line(fields: readonly string[]): string {
  return fields.map((value) => `"${value.replaceAll('"', '""')}"`).join(',');
}

/** A combined body of the header and the given records, as `combineNdParts` writes it. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  return new TextEncoder().encode(
    [ND_COMBINED_COLUMNS, ...records].map((r) => `${line(r)}\r\n`).join(''),
  );
}

function recordOf(name: string): string[] {
  const found = fixtureRecords().find((record) => field(record, 'Name') === name);
  if (found === undefined) {
    throw new Error('the fixture has no such row');
  }
  return found;
}

function part(html: string | Uint8Array, url = PART_URL): RawPart {
  return {
    url,
    label: GENERAL,
    fetchedAt: '2026-12-15T18:03:41.000Z',
    body: typeof html === 'string' ? new TextEncoder().encode(html) : html,
  };
}

const HEADER_HTML = `<span id="ctl00_ContentPlaceHolder1_lblFormHeader">${GENERAL} Contest/Candidate List</span>`;

/** A part of one grid with the given rows of 19 cells each, as the page writes it. */
function gridPart(rows: readonly (readonly string[])[], columns = ND_GRID_COLUMNS): string {
  const head = columns.map((c) => `<th scope="col" class="rgHeader">${c}</th>`).join('');
  const body = rows
    .map((cells) => `<tr class="rgRow">${cells.map((c) => `<td>${c}</td>`).join('')}</tr>`)
    .join('');
  return `<div>${HEADER_HTML}<table class="rgMasterTable" id="ctl00_ContentPlaceHolder1_rgCandidate_ctl00"><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`;
}

/** One grid row of a statewide contest: the given contest, name and party, contact cells as given. */
function gridRow(input: {
  contest: string;
  name: string;
  party: string;
  address?: string;
  phone?: string;
  email?: string;
}): string[] {
  const address = input.address ?? '';
  const email = input.email ?? '';
  return [
    input.contest,
    '4',
    input.contest,
    '',
    'STATE',
    input.name,
    input.name.split(' ')[0] ?? '',
    '',
    input.name.split(' ').at(-1) ?? '',
    input.party,
    address,
    `${email}<br>`,
    address,
    'Testville',
    'ZZ',
    '00000',
    input.phone ?? '',
    email,
    '',
  ];
}

const parsed = parseNdList(LIST, ndParseContext);

describe('the North Dakota adapter', () => {
  it('parses the saved list', () => {
    // 20 rows: 18 candidates, a county's official newspaper and a contest with no candidate.
    expect(fixtureRecords()).toHaveLength(20);
    expect(parsed.rows).toHaveLength(18);
    expect(parsed.errors).toBe(0);
    expect(parsed.withheld).toBe(2);
    expect(parsed.listedEmpty).toBeUndefined();
    for (const filing of parsed.rows) {
      expect(() => AllowedFilingRowSchema.parse(filing.row)).not.toThrow();
      expect(filing.row.election_date).toBe('2026-11-03');
      expect(filing.electionKind).toBe('general');
      expect(filing.row.source_url).toBe(ND_LIST_PAGE);
    }
  });

  it('reads the row fields from their columns', () => {
    const judge = parsed.rows.find((filing) => filing.row.name === 'Stephanie R Hayden');
    expect(judge?.row).toMatchObject({
      office_text: 'Judge of the District Court No. 10 Unexpired 4-Year Term, East Central',
      district_text: 'East Central',
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed',
    });
    const soil = parsed.rows.find((filing) => filing.row.name === 'Tyler Zimmerman');
    expect(soil?.row).toMatchObject({
      office_text:
        'Supervisor, Soil Conservation District, Cass County Soil Conservation District, Cass',
      district_text: 'Cass County Soil Conservation District',
      jurisdiction_text: 'Cass',
    });
    const senator = parsed.rows.find((filing) => filing.row.name === 'Michelle Axtman');
    expect(senator?.row).toMatchObject({
      office_text: 'State Senator, District 07',
      district_text: 'District 07',
      jurisdiction_text: null,
      party: 'republican',
    });
  });

  it('withholds newspapers and contests with no candidate, never as rows', () => {
    expect(parsed.rows.some((filing) => filing.row.name === 'The Bismarck Tribune')).toBe(false);
    expect(
      parsed.rows.some((filing) => filing.row.office_text.startsWith('County Auditor, Slope')),
    ).toBe(false);
    const newspaper = fixtureRecords().filter(
      (r) => field(r, 'Contest') === 'County Official Newspaper',
    );
    const open = fixtureRecords().filter((r) => field(r, 'Name') === '');
    expect([newspaper.length, open.length]).toEqual([1, 1]);
    const result = parseNdList(body([...newspaper, ...open]), ndParseContext);
    expect([result.rows.length, result.errors, result.withheld]).toEqual([0, 0, 2]);
  });

  it('refuses a changed header', () => {
    const malformed = readFileSync(join(FIXTURES, 'nd-sos-malformed.csv'));
    expect(() => parseNdList(malformed, ndParseContext)).toThrow(FilingFormatError);
    expect(() => parseNdList(body([]).slice(0, 20), ndParseContext)).toThrow(FilingFormatError);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      parseNdList(
        new TextEncoder().encode('<html><body>Service Unavailable</body></html>'),
        ndParseContext,
      ),
    ).toThrow(FilingFormatError);
    expect(() => combineNdParts([part('<html><body>Service Unavailable</body></html>')])).toThrow(
      FilingFormatError,
    );
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    expect(ND_GRID_CONTACT_COLUMNS).toEqual([
      'Mailing Address',
      'Email / Web',
      'Address',
      'City',
      'State',
      'Zip',
      'Phone',
      'Email',
      'Website',
    ]);
    // The saved part carries the synthetic values in its contact cells; none reaches the body or a row.
    const partText = PART.toString('utf8');
    expect(partText).toContain('fixture@example.test');
    expect(partText).toContain('123 Fixture St, Testville, ZZ 00000');
    const combined = Buffer.from(combineNdParts([part(PART)])).toString('utf8');
    for (const value of ['123 Fixture St', '555-0100', 'fixture@example.test', 'Testville']) {
      expect(combined).not.toContain(value);
      expect(JSON.stringify(parsed)).not.toContain(value);
    }
    // A one-row grid with a phone the personal-data check matches, proving the cells are dropped.
    const marked = gridPart([
      gridRow({
        contest: 'Secretary of State',
        name: 'Fixture Person',
        party: 'Republican',
        address: '123 Fixture St, Testville, ZZ 00000',
        phone: '919-555-0100',
        email: 'fixture@example.test',
      }),
    ]);
    const one = combineNdParts([part(marked)]);
    const result = ndSos.parse(one, ndParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = `${Buffer.from(one).toString('utf8')}${JSON.stringify(result)}`;
    for (const value of ['919-555-0100', '123 Fixture St', 'fixture@example.test', 'Testville']) {
      expect(text).not.toContain(value);
    }
  });

  it('name parts of five rows', () => {
    const row = (name: string) => parsed.rows.find((filing) => filing.row.name === name)?.row;
    expect(row('Julie Fedorchak')).toMatchObject({
      first_name: 'Julie',
      middle_name: null,
      last_name: 'Fedorchak',
      suffix: null,
    });
    expect(row('Douglas A Bahr')).toMatchObject({
      first_name: 'Douglas',
      middle_name: 'A',
      last_name: 'Bahr',
      suffix: null,
    });
    expect(row('James Stacey, Jr')).toMatchObject({
      first_name: 'James',
      last_name: 'Stacey',
    });
    expect(row('James Stacey, Jr')?.suffix).not.toBeNull();
    expect(row('Anastassiya (Stass) Andrianova')).toMatchObject({
      first_name: 'Anastassiya',
      last_name: 'Andrianova',
    });
    expect(row('Tiffany Williams-Rice')).toMatchObject({
      first_name: 'Tiffany',
      middle_name: null,
      last_name: 'Williams-Rice',
    });
    expect(
      nameFormatOf(
        parsed.rows.map((filing) => filing.row.name).filter((name) => name !== 'James Stacey, Jr'),
      ),
    ).toBe(ND_SOS_NAME_FORMAT);
  });

  it('every status label is mapped', () => {
    // The list has no status column: presence is the status.
    expect(parsed.statusLabels).toEqual([]);
    expect(CandidacyStatusFromFilingSchema.parse(ND_SOS_PRESENCE_STATUS)).toBe('filed');
    expect(new Set(parsed.rows.map((filing) => filing.row.status))).toEqual(new Set(['filed']));
  });

  it('an unknown status label fails: a status column the grid gains is refused, never defaulted', () => {
    const withStatus = gridPart(
      [
        [
          ...gridRow({ contest: 'Secretary of State', name: 'Fixture Person', party: '' }),
          'Withdrawn',
        ],
      ],
      [...ND_GRID_COLUMNS, 'Status'],
    );
    expect(() => combineNdParts([part(withStatus)])).toThrow(FilingFormatError);
    // An election the header names that the parse cannot place is counted, not defaulted.
    const special = withField(recordOf('Michael Howe'), 'Election', '2026 Special Election');
    const result = parseNdList(body([special]), ndParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 1]);
  });

  it('every party label is listed', () => {
    expect(parsed.partyLabels).toEqual([
      'Democratic-NPL',
      'Nonpartisan',
      'Republican',
      'independent nomination',
    ]);
    expect(parsed.partyLabels.map((label) => ndParty(label))).toEqual([
      'democratic_nonpartisan_league',
      null,
      'republican',
      'independent',
    ]);
    expect(ndParty('')).toBeNull();
    expect(parsed.rows.find((filing) => filing.row.name === 'Helene Neville')?.row.party).toBe(
      'independent',
    );
  });

  it('a row outside the rules keeps a null hint', () => {
    const hint = (name: string) =>
      parsed.rows.find((filing) => filing.row.name === name)?.officeHint ?? null;
    // A combined county office the template does not hold, and a held board.
    expect(hint('Krista Ann Faller')).toBeNull();
    expect(hint('Jeff LeDoux')).toBeNull();
    // A county the context lacks.
    expect(hint('James Stacey, Jr')).toBeNull();
    expect(hint('Julie Fedorchak')).toBe(
      'nd-north-dakota-u-s-representative-congressional-district-at-large',
    );
    expect(hint('Tiffany Williams-Rice')).toBe('nd-north-dakota-state-house-district-7');
    expect(hint('Scot Kelsh')).toBe('nd-public-service-commissioner-of-north-dakota');
    expect(hint('Kay LaCoe')).toBe('nd-burleigh-county-board-of-commissioners');
    expect(parsed.rows.filter((filing) => filing.officeHint !== null)).toHaveLength(15);
  });

  it('filing key of one row', () => {
    const row = parsed.rows.find((filing) => filing.row.name === 'Michelle Axtman')?.row;
    expect(
      filingKey({
        state: 'ND',
        source: 'nd-sos',
        electionDate: row?.election_date ?? '',
        officeText: row?.office_text ?? '',
        rawName: row?.name ?? '',
      }),
    ).toBe('ND|nd-sos|2026-11-03|state senator, district 07|Michelle Axtman');
  });

  it('a short row or an empty name is counted, not kept', () => {
    const short = recordOf('Michael Howe').slice(0, 6);
    const unnamed = withField(recordOf('Michael Howe'), 'Name', ' ');
    const result = parseNdList(body([short, unnamed]), ndParseContext);
    expect([result.rows.length, result.errors]).toEqual([0, 2]);
  });

  it('a repeated row is one filing; a copy that disagrees is counted', () => {
    const howe = recordOf('Michael Howe');
    const same = parseNdList(body([howe, howe]), ndParseContext);
    expect([same.rows.length, same.errors]).toEqual([1, 0]);
    const other = withField(howe, 'Party', 'Democratic-NPL');
    const differs = parseNdList(body([howe, other]), ndParseContext);
    expect([differs.rows.length, differs.errors]).toEqual([1, 1]);
  });

  it('the election is read from the page header', () => {
    expect(ndElectionOfHeader('2026 General Election Contest/Candidate List')).toBe(GENERAL);
    expect(ndElectionOfHeader('  2026 Primary Election Contest/Candidate List ')).toBe(
      '2026 Primary Election',
    );
    expect(ndElectionOfHeader('Candidate List Results')).toBeNull();
    expect(resolveNdElection(GENERAL, ndParseContext)).toEqual({
      date: '2026-11-03',
      kind: 'general',
    });
    expect(resolveNdElection('2026 Primary Election', ndParseContext)).toEqual({
      date: '2026-06-09',
      kind: 'primary',
    });
    // The context holds no 2028 primary, and a special election is no list date.
    expect(resolveNdElection('2028 Primary Election', ndParseContext)).toBeNull();
    expect(resolveNdElection('2026 Special Election', ndParseContext)).toBeNull();
  });

  it('the office text is the shown contest, the district and a county other than STATE', () => {
    expect(ndOfficeText('State Representative', 'District 47', 'STATE')).toBe(
      'State Representative, District 47',
    );
    expect(ndOfficeText('County Sheriff', '', 'Burleigh')).toBe('County Sheriff, Burleigh');
    expect(ndOfficeText('Secretary of State', '', 'STATE')).toBe('Secretary of State');
  });

  describe('combineNdParts', () => {
    it('writes each grid row after its part and election, the allow-listed cells only', () => {
      const combined = combineNdParts([part(PART)]);
      const records: string[][] = parseCsv(Buffer.from(combined).toString('utf8'));
      expect(records[0]).toEqual([...ND_COMBINED_COLUMNS]);
      expect(records.slice(1)).toEqual(fixtureRecords());
      expect(parseNdList(combined, ndParseContext)).toEqual(parsed);
      // Same parts, same bytes, whatever their order.
      const second = part(PART, 'https://vip.sos.nd.gov/candidatelist.aspx?eid=349');
      expect(
        Buffer.from(combineNdParts([second, part(PART)])).equals(
          Buffer.from(combineNdParts([part(PART), second])),
        ),
      ).toBe(true);
    });

    it("reads the grid's empty message as no rows", () => {
      const empty = gridPart([]).replace(
        '<tbody></tbody>',
        '<tbody><tr class="rgNoRecords"><td colspan="19">No records to display.</td></tr></tbody>',
      );
      const result = parseNdList(combineNdParts([part(empty)]), ndParseContext);
      expect(result.rows).toHaveLength(0);
      expect(result.errors).toBe(0);
      expect(result.listedEmpty).toBe(true);
    });

    it('writes a grid row of another width as a row the parse counts', () => {
      const short = gridPart([['Secretary of State', '4', 'Secretary of State']]);
      const result = parseNdList(combineNdParts([part(short)]), ndParseContext);
      expect([result.rows.length, result.errors]).toEqual([0, 1]);
    });

    it('refuses a page, another header, no election or nothing to combine', () => {
      expect(() => combineNdParts([part('<!doctype html><title>Candidates</title>')])).toThrow(
        FilingFormatError,
      );
      const renamed = ND_GRID_COLUMNS.map((c) => (c === 'Party' ? 'Affiliation' : c));
      expect(() => combineNdParts([part(gridPart([], renamed))])).toThrow(FilingFormatError);
      expect(() =>
        combineNdParts([part(gridPart([]).replace('Contest/Candidate List', 'Results'))]),
      ).toThrow(FilingFormatError);
      expect(() => combineNdParts([])).toThrow(FilingFormatError);
    });

    it('a part keeps the header and the grid of the page form, nothing else', () => {
      const form = `<form><input type="hidden" name="__VIEWSTATE" value="x">${gridPart([])}<p>footer</p></form>`;
      const kept = Buffer.from(ndPartOfForm(form)).toString('utf8');
      expect(kept).toContain('Contest/Candidate List');
      expect(kept).toContain('rgMasterTable');
      expect(kept).not.toContain('__VIEWSTATE');
      expect(kept).not.toContain('footer');
      expect(() => ndPartOfForm('<form><p>Search</p></form>')).toThrow(FilingFormatError);
    });
  });

  describe('fetch', () => {
    const NOW = '2026-12-15T18:16:58.000Z';

    function setup(opts: { fail?: Error; html?: string }) {
      const bucket = memoryBucket();
      const calls: string[] = [];
      let closed = 0;
      const session: NdSosSession = {
        readTablePages(o) {
          calls.push(
            `read ${o.pageUrl} ${o.table} ${(o.presses ?? []).join('+')} ${String(o.choices.length)}`,
          );
          if (opts.fail !== undefined) {
            return Promise.reject(opts.fail);
          }
          const page: TablePage = {
            url: o.pageUrl,
            html: `<form>${opts.html ?? PART.toString('utf8')}</form>`,
          };
          return Promise.resolve([page]);
        },
        close() {
          closed += 1;
          return Promise.resolve();
        },
      };
      const adapter = createNdSos({ openSession: () => Promise.resolve(session) });
      const ctx = {
        run: filingsRunContext({ bucket, now: NOW }),
        parse: ndParseContext,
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
      const noSession = createNdSos({ openSession: () => Promise.reject(new Error('launch')) });
      await expect(noSession.fetch(failed.ctx)).rejects.toMatchObject({ reason: 'fetch_failed' });
    });

    it('stores one combined body of every election list', async () => {
      const { bucket, calls, adapter, ctx, closed } = setup({});
      const snapshot = await adapter.fetch(ctx);
      expect(calls).toEqual([
        `read ${ndListUrl('348')} ${ND_FORM_SELECTOR} ${ND_SEARCH_CONTROL} 0`,
      ]);
      expect(closed()).toBe(1);
      expect(snapshot?.bodyKey).toBe('raw/filings/ND/2026-12-15/nd-sos/181658Z.csv');
      const sidecar = FilingSidecarSchema.parse(
        JSON.parse(
          Buffer.from(
            (await bucket.getBytes('raw/filings/ND/2026-12-15/nd-sos/181658Z.json')) ?? [],
          ).toString('utf8'),
        ),
      );
      expect(sidecar.url).toBe(ND_LIST_PAGE);
      expect(sidecar.parts).toEqual([PART_URL]);
      const stored = await bucket.getBytes(snapshot?.bodyKey ?? '');
      expect(parseNdList(stored ?? new Uint8Array(), ndParseContext)).toEqual(parsed);
    });
  });

  it('declares the source', () => {
    expect(ndSos).toMatchObject({
      id: 'nd-sos',
      state: 'ND',
      class: 'fragmented',
      conditional: false,
      coversLocalOffices: true,
    });
    expect(typeof ndSos.combineParts).toBe('function');
    expect(ND_HOST).toBe('vip.sos.nd.gov');
    expect(ND_ELECTION_IDS).toEqual(['348']);
    expect(ndListUrl('348')).toBe(PART_URL);
  });
});
