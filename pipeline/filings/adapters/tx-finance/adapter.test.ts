import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { describe, expect, it } from 'vitest';
import { TX_TEC_SEARCH_PAGE } from '../../../sources/tx-tec.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import { txFinanceParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';
import {
  TX_FINANCE_COLUMNS,
  nextTexasGeneral,
  parseTxFinance,
  txFinance,
  txFinanceElection,
} from './adapter.ts';

const FIXTURE = readFileSync(
  join(import.meta.dirname, '__fixtures__', 'tx-finance-filers-2026-12-04.csv'),
);

/** The fixture's data records, each a full row of the index's columns. */
function fixtureRecords(): string[][] {
  const records: string[][] = parseCsv(FIXTURE.toString('utf8'));
  return records.slice(1);
}

function field(record: readonly string[], column: string): string {
  return record[TX_FINANCE_COLUMNS.indexOf(column)] ?? '';
}

function withField(record: readonly string[], column: string, value: string): string[] {
  const copy = [...record];
  copy[TX_FINANCE_COLUMNS.indexOf(column)] = value;
  return copy;
}

/** A CSV body of the index's header and the given records. */
function body(records: readonly (readonly string[])[]): Uint8Array {
  const line = (fields: readonly string[]): string =>
    fields
      .map((value) => (/[",\n]/u.test(value) ? `"${value.replaceAll('"', '""')}"` : value))
      .join(',');
  return new TextEncoder().encode(`${[TX_FINANCE_COLUMNS, ...records].map(line).join('\n')}\n`);
}

function recordOf(code: string): string[] {
  const found = fixtureRecords().find(
    (record) => field(record, 'ctaSeekOfficeCd') === code && field(record, 'treasEffStopDt') === '',
  );
  if (found === undefined) {
    throw new Error('the fixture has no such record');
  }
  return found;
}

const parsed = parseTxFinance(FIXTURE, txFinanceParseContext);

describe('the Texas finance-registration adapter', () => {
  it('parses the saved index', () => {
    expect(fixtureRecords()).toHaveLength(20);
    expect(parsed.rows).toHaveLength(12);
    expect(parsed.errors).toBe(0);
    expect(parsed.counts).toEqual({
      noOffice: 1,
      notCandidate: 2,
      ended: 2,
      undated: 1,
      pastElection: 2,
    });
    expect(parsed.withheld).toBe(8);
    for (const filing of parsed.rows) {
      expect(AllowedFilingRowSchema.safeParse(filing.row).success).toBe(true);
      expect(filing.row.status).toBe('committee_registered');
      expect(filing.row.source_url).toBe(TX_TEC_SEARCH_PAGE);
    }
    expect(txFinance.id).toBe('tx-finance');
    expect(txFinance.class).toBe('single_file');
  });

  it('a registration naming an office gives one row with the expected office key', () => {
    const governor = parseTxFinance(body([recordOf('GOVERNOR')]), txFinanceParseContext);
    expect(governor.rows).toHaveLength(1);
    expect(governor.rows[0]).toEqual({
      row: {
        name: 'Brooks, Evelyn L.',
        first_name: 'Evelyn',
        middle_name: 'L.',
        last_name: 'Brooks',
        suffix: null,
        office_text: 'Governor',
        district_text: null,
        jurisdiction_text: 'Texas',
        party: null,
        filed_on: '2023-01-01',
        status: 'committee_registered',
        election_date: '2026-11-03',
        source_url: TX_TEC_SEARCH_PAGE,
      },
      electionKind: 'general',
      officeHint: 'tx-texas-governor',
      facts: [],
    });
    const judge = parseTxFinance(body([recordOf('JUDGEDIST')]), txFinanceParseContext);
    expect(judge.rows[0]?.row.office_text).toBe('District Judge, District 133');
    expect(judge.rows[0]?.officeHint).toBe('tx-texas-district-judge-133rd-judicial-district');
  });

  it('a committee with no office gives no row and counts one', () => {
    const record = recordOf('COMPTROLLER');
    const noOffice = parseTxFinance(
      body([withField(withField(record, 'ctaSeekOfficeCd', ''), 'contestSeekOfficeCd', 'NONE')]),
      txFinanceParseContext,
    );
    expect(noOffice.rows).toHaveLength(0);
    expect(noOffice.errors).toBe(0);
    expect(noOffice.counts.noOffice).toBe(1);
    const committee = parseTxFinance(
      body([withField(record, 'filerTypeCd', 'GPAC')]),
      txFinanceParseContext,
    );
    expect(committee.rows).toHaveLength(0);
    expect(committee.counts.notCandidate).toBe(1);
  });

  it('counts an office code it does not know as an error, unless a description names the office', () => {
    const record = withField(recordOf('COMPTROLLER'), 'contestSeekOfficeCd', '');
    const read = (code: string, description: string) =>
      parseTxFinance(
        body([
          withField(withField(record, 'ctaSeekOfficeCd', code), 'ctaSeekOfficeDescr', description),
        ]),
        txFinanceParseContext,
      );
    expect(read('NEW_COURT', '')).toMatchObject({ rows: [], errors: 1, counts: { noOffice: 0 } });
    expect(read('NEW_COURT', 'New Court Judge').rows[0]?.row.office_text).toContain('New Court');
    expect(read('OTHER', '')).toMatchObject({ rows: [], errors: 0, counts: { noOffice: 1 } });
    expect(read('AGUASUDDIR', '').rows[0]?.row.office_text).toContain(
      'Agua Special Utility District Director',
    );
  });

  it('reads the office the ballot data names when the appointment names none', () => {
    const fromContest = parsed.rows.filter((filing) =>
      ['State Senator, District 9', 'State Board of Education, District 4'].includes(
        filing.row.office_text,
      ),
    );
    expect(fromContest).toHaveLength(2);
  });

  it('an ended or undated appointment and a past election give no row', () => {
    const record = recordOf('COMPTROLLER');
    const ended = parseTxFinance(
      body([withField(record, 'treasEffStopDt', '20260901')]),
      txFinanceParseContext,
    );
    expect(ended.rows).toHaveLength(0);
    expect(ended.counts.ended).toBe(1);
    const after = parseTxFinance(FIXTURE, { ...txFinanceParseContext, today: '2026-11-04' });
    expect(after.rows).toHaveLength(0);
    expect(after.counts.pastElection).toBe(14);
    // A 2019 appointment is more than a term before the 2026 general: its election is 2020's.
    expect(
      txFinanceElection('tx-texas-lieutenant-governor', '2019-01-01', txFinanceParseContext),
    ).toEqual({
      date: '2020-11-03',
      kind: 'general',
    });
    expect(nextTexasGeneral('2025-07-07')).toBe('2026-11-03');
    expect(nextTexasGeneral('2026-11-04')).toBe('2028-11-07');
  });

  it('counts a row with an unreadable date or no name as an error', () => {
    const record = recordOf('COMPTROLLER');
    const result = parseTxFinance(
      body([
        withField(record, 'treasEffStartDt', '20261332'),
        withField(withField(record, 'filerNameLast', ''), 'filerNameFirst', ''),
        record,
      ]),
      txFinanceParseContext,
    );
    expect(result.rows).toHaveLength(1);
    expect(result.errors).toBe(2);
  });

  it('no personal data in any row', () => {
    expectNoPersonalData(parsed.rows);
    let record = recordOf('COMPTROLLER');
    for (const column of TX_FINANCE_COLUMNS) {
      if (/(?:Addr1|Addr2|City|PostalCode)$/u.test(column)) {
        record = withField(record, column, '123 Fixture St, Testville, ZZ 00000');
      } else if (/PhoneNumber$/u.test(column)) {
        record = withField(record, column, '919-555-0100');
      }
    }
    const result = parseTxFinance(body([record]), txFinanceParseContext);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result);
    expect(text).not.toContain('123 Fixture St');
    expect(text).not.toContain('919-555-0100');
    expect(text).not.toContain('FIXTURE');
    const phoneName = parseTxFinance(
      body([withField(recordOf('COMPTROLLER'), 'filerNameFirst', '919-555-0100')]),
      txFinanceParseContext,
    );
    expect(phoneName.rows).toHaveLength(0);
    expect(phoneName.errors).toBe(1);
  });

  it('name parts of five rows', () => {
    const expected = [
      { name: 'Brooks, Evelyn L.', first: 'Evelyn', middle: 'L.', last: 'Brooks', suffix: null },
      {
        name: 'Middleton, David M. II',
        first: 'David',
        middle: 'M.',
        last: 'Middleton',
        suffix: 'ii',
      },
      {
        name: 'Huffines, Donald B.',
        first: 'Donald',
        middle: 'B.',
        last: 'Huffines',
        suffix: null,
      },
      {
        name: 'Campolo, Allison Renee',
        first: 'Allison',
        middle: 'Renee',
        last: 'Campolo',
        suffix: null,
      },
      { name: 'Ligon, Brett', first: 'Brett', middle: null, last: 'Ligon', suffix: null },
    ];
    for (const e of expected) {
      const row = parsed.rows.find((filing) => filing.row.name === e.name)?.row;
      expect({
        first: row?.first_name,
        middle: row?.middle_name,
        last: row?.last_name,
        suffix: row?.suffix,
      }).toEqual({ first: e.first, middle: e.middle, last: e.last, suffix: e.suffix });
    }
  });

  it('rejects a changed header and a body that is not the index', () => {
    const header = [...TX_FINANCE_COLUMNS];
    header[8] = 'officeSought';
    expect(() =>
      parseTxFinance(new TextEncoder().encode(`${header.join(',')}\n`), txFinanceParseContext),
    ).toThrow(FilingFormatError);
    expect(() =>
      parseTxFinance(new TextEncoder().encode('<html>Fixture error</html>'), txFinanceParseContext),
    ).toThrow(FilingFormatError);
    expect(() => parseTxFinance(new TextEncoder().encode(''), txFinanceParseContext)).toThrow(
      FilingFormatError,
    );
  });
});
