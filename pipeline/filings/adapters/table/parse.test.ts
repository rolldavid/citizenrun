import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../../lib/xlsx.ts';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import type { ParseResult } from '../../types.ts';
import { foldHeading, parseTableAdapterConfig } from './config.ts';
import type { TableAdapterConfig } from './config.ts';
import { parseTable, tableDate } from './parse.ts';
import { zzParseContext } from './__fixtures__/zz-parse-context.fixtures.ts';

function fixture(name: string): string {
  return readFileSync(join(import.meta.dirname, '__fixtures__', name), 'utf8');
}

const COUNTY = parseTableAdapterConfig(fixture('zz-fixture-county.yaml'), 'county');
const STATE = parseTableAdapterConfig(fixture('zz-fixture-state.yaml'), 'state');
const COUNTY_HTML = fixture('zz-fixture-county.html');
const STATE_CSV = fixture('zz-fixture-state.csv');

function bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function parsed(config: TableAdapterConfig, body: string | Uint8Array): ParseResult {
  return parseTable(config, typeof body === 'string' ? bytes(body) : body, zzParseContext);
}

function byName(result: ParseResult, name: string) {
  const found = result.rows.filter((filing) => filing.row.name === name);
  expect(found, name).toHaveLength(1);
  const [only] = found;
  if (only === undefined) {
    throw new Error(name);
  }
  return only;
}

/** The fixture's status labels that the configuration's map does not hold. */
function unmappedLabels(config: TableAdapterConfig, result: ParseResult): string[] {
  const mapped = new Set(Object.keys(config.status_map).map(foldHeading));
  return result.statusLabels.filter((label) => !mapped.has(foldHeading(label)));
}

/** The contact values the fixtures write in their unmapped columns. */
const CONTACT_VALUES = ['123 Fixture St', '00000', '555-0100', 'fixture@example.test'];

describe('the HTML table', () => {
  const result = parsed(COUNTY, COUNTY_HTML);

  it('reads the table whose header matches after trim and case fold', () => {
    expect(result.rows.map((filing) => filing.row.name)).toEqual([
      'Avery Q. Fixture',
      'Blake Testperson Jr.',
      'Casey Sampleton',
      'Dana "Dee" Exampleford',
      'Emery Placeholder-Smith',
      'Finley Mockwell',
      'Gray de la Fixture',
      'Harper Nomatch',
    ]);
    // The row spanning every column fits no heading; the repeated header, the empty row and the
    // repeated filing are not errors.
    expect(result.errors).toBe(1);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.source_url).toBe(COUNTY.url);
      expect(filing.row.election_date).toBe('2027-11-02');
      expect(filing.facts).toEqual([]);
    }
  });

  it('maps every status label of the fixture, and the party and dates', () => {
    expect(unmappedLabels(COUNTY, result)).toEqual([]);
    expect(result.statusLabels).toEqual(['Active', 'Qualified', 'Withdrawn']);
    expect(result.partyLabels).toEqual(['Democratic', 'Independent', 'Libertarian', 'Republican']);
    const casey = byName(result, 'Casey Sampleton');
    expect(casey.row.status).toBe('withdrawn');
    expect(casey.row.party).toBe('independent');
    expect(casey.row.filed_on).toBe('2027-03-03');
    const emery = byName(result, 'Emery Placeholder-Smith');
    expect(emery.row.status).toBe('qualified');
    expect(emery.row.party).toBeNull();
    expect(emery.row.filed_on).toBe('2027-03-05');
    expect(emery.row.district_text).toBe('At-Large');
    expect(byName(result, 'Avery Q. Fixture').row.status).toBe('filed');
    expect(byName(result, 'Avery Q. Fixture').row.party).toBe('democratic');
    expect(byName(result, 'Dana "Dee" Exampleford').row.district_text).toBeNull();
  });

  it('places offices and takes the election kind from the placed office', () => {
    expect(byName(result, 'Avery Q. Fixture').officeHint).toBe(
      'zz-fixture-county-commissioner-district-1',
    );
    expect(byName(result, 'Gray de la Fixture').officeHint).toBe(
      'zz-testville-city-council-ward-3',
    );
    expect(byName(result, 'Finley Mockwell').officeHint).toBe(
      'zz-fixture-county-register-of-deeds',
    );
    expect(byName(result, 'Harper Nomatch').officeHint).toBeNull();
    for (const filing of result.rows) {
      expect(filing.electionKind).toBe('general');
    }
  });

  it('gives name parts through the one name parser', () => {
    const parts = (name: string) => {
      const { first_name, middle_name, last_name, suffix } = byName(result, name).row;
      return { first_name, middle_name, last_name, suffix };
    };
    expect(parts('Avery Q. Fixture')).toEqual({
      first_name: 'Avery',
      middle_name: 'Q.',
      last_name: 'Fixture',
      suffix: null,
    });
    expect(parts('Blake Testperson Jr.')).toEqual({
      first_name: 'Blake',
      middle_name: null,
      last_name: 'Testperson',
      suffix: 'jr',
    });
    expect(parts('Dana "Dee" Exampleford')).toEqual({
      first_name: 'Dana',
      middle_name: null,
      last_name: 'Exampleford',
      suffix: null,
    });
    expect(parts('Emery Placeholder-Smith')).toEqual({
      first_name: 'Emery',
      middle_name: null,
      last_name: 'Placeholder-Smith',
      suffix: null,
    });
    expect(parts('Gray de la Fixture')).toEqual({
      first_name: 'Gray',
      middle_name: null,
      last_name: 'de la Fixture',
      suffix: null,
    });
  });

  it('never reads an unmapped address, phone or email column', () => {
    const text = JSON.stringify(result);
    for (const value of CONTACT_VALUES) {
      expect(text).not.toContain(value);
    }
    expectNoPersonalData(result.rows);
  });

  it('fails the whole parse when a heading changed, moved or was added', () => {
    const renamed = parsed(
      COUNTY,
      COUNTY_HTML.replaceAll('<th> Office </th>', '<th>Office Sought</th>'),
    );
    expect(renamed.rows).toEqual([]);
    expect(renamed.errors).toBeGreaterThanOrEqual(10);
    const moved = parsed(
      COUNTY,
      COUNTY_HTML.replace(
        '<th>Party</th><th>Filing Date</th>',
        '<th>Filing Date</th><th>Party</th>',
      ),
    );
    expect(moved.rows).toEqual([]);
    expect(moved.errors).toBeGreaterThan(0);
    const added = parsed(
      COUNTY,
      COUNTY_HTML.replace(
        '<th>Email</th></tr>\n</thead>',
        '<th>Email</th><th>Notes</th></tr>\n</thead>',
      ),
    );
    expect(added.rows).toEqual([]);
    expect(parsed(COUNTY, '<html><body>Access denied</body></html>')).toEqual({
      rows: [],
      errors: 1,
      partyLabels: [],
      statusLabels: [],
    });
  });

  it('never defaults a status label outside the map', () => {
    const changed = parsed(
      COUNTY,
      COUNTY_HTML.replace('<td>Withdrawn</td>', '<td>Pending Review</td>'),
    );
    expect(unmappedLabels(COUNTY, changed)).toEqual(['Pending Review']);
    expect(changed.rows.map((filing) => filing.row.name)).not.toContain('Casey Sampleton');
    expect(changed.errors).toBe(2);
  });
});

describe('the CSV file', () => {
  const result = parsed(STATE, STATE_CSV);

  it('reads the rows by the header, with the presence status and each row its election', () => {
    expect(result.rows.map((filing) => filing.row.name)).toEqual([
      'FIXTURE, AVERY Q.',
      'SAMPLETON, CASEY',
      'TESTPERSON, ROWAN JR',
      'DE LA FIXTURE, MORGAN',
      'EXAMPLEFORD, JORDAN LEE III',
      'MOCKWELL, QUINN',
    ]);
    // An election date that is not a date, a row with no name, and a short row.
    expect(result.errors).toBe(3);
    expect(result.statusLabels).toEqual([]);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('filed');
      expect(filing.row.election_date).toBe('2027-05-04');
      expect(filing.row.source_url).toBe(STATE.page);
      expect(filing.row.filed_on).toBeNull();
    }
    expect(byName(result, 'DE LA FIXTURE, MORGAN').row.jurisdiction_text).toBe('FIXTURE');
    expect(byName(result, 'MOCKWELL, QUINN').row.district_text).toBeNull();
    expect(byName(result, 'FIXTURE, AVERY Q.').row.district_text).toBe('DISTRICT 12');
  });

  it('joins name parts last name first', () => {
    const parts = (name: string) => {
      const { first_name, middle_name, last_name, suffix } = byName(result, name).row;
      return { first_name, middle_name, last_name, suffix };
    };
    expect(parts('FIXTURE, AVERY Q.')).toEqual({
      first_name: 'AVERY',
      middle_name: 'Q.',
      last_name: 'FIXTURE',
      suffix: null,
    });
    expect(parts('TESTPERSON, ROWAN JR')).toEqual({
      first_name: 'ROWAN',
      middle_name: null,
      last_name: 'TESTPERSON',
      suffix: 'jr',
    });
    expect(parts('EXAMPLEFORD, JORDAN LEE III')).toEqual({
      first_name: 'JORDAN',
      middle_name: 'LEE',
      last_name: 'EXAMPLEFORD',
      suffix: 'iii',
    });
    expect(parts('DE LA FIXTURE, MORGAN')).toEqual({
      first_name: 'MORGAN',
      middle_name: null,
      last_name: 'DE LA FIXTURE',
      suffix: null,
    });
    expect(parts('MOCKWELL, QUINN')).toEqual({
      first_name: 'QUINN',
      middle_name: null,
      last_name: 'MOCKWELL',
      suffix: null,
    });
  });

  it('places offices and takes the kind from the context, else the configured kind', () => {
    const avery = byName(result, 'FIXTURE, AVERY Q.');
    expect(avery.officeHint).toBe('zz-state-senate-district-12');
    expect(avery.electionKind).toBe('primary');
    const morgan = byName(result, 'DE LA FIXTURE, MORGAN');
    expect(morgan.officeHint).toBe('zz-fixture-county-commissioner-district-3');
    expect(morgan.electionKind).toBe('special');
    expect(byName(result, 'TESTPERSON, ROWAN JR').electionKind).toBe('primary');
    expect(byName(result, 'MOCKWELL, QUINN').officeHint).toBeNull();
  });

  it('never reads an unmapped address, city, zip, phone or email column', () => {
    const text = JSON.stringify(result);
    for (const value of [...CONTACT_VALUES, 'Testville']) {
      expect(text).not.toContain(value);
    }
    expectNoPersonalData(result.rows);
  });

  it('fails the whole parse when the header changed', () => {
    const renamed = parsed(STATE, STATE_CSV.replace('OFFICE_TITLE', 'OFFICE_NAME'));
    expect(renamed.rows).toEqual([]);
    expect(renamed.errors).toBe(9);
    const dropped = parsed(STATE, STATE_CSV.replace(',EMAIL\n', '\n'));
    expect(dropped.rows).toEqual([]);
    expect(dropped.errors).toBe(9);
    expect(parsed(STATE, '<html>blocked</html>').rows).toEqual([]);
  });

  it('counts two different rows under one filing key as an error', () => {
    const twice = parsed(
      STATE,
      `${STATE_CSV}2027-05-04,STATE SENATE,DISTRICT 12,,FIXTURE,AVERY,Q.,,REPUBLICAN,,,,,\n`,
    );
    expect(twice.rows).toHaveLength(6);
    expect(twice.errors).toBe(4);
    expect(byName(twice, 'FIXTURE, AVERY Q.').row.party).toBe('democratic');
  });
});

describe('the XLSX workbook', () => {
  const XLSX: TableAdapterConfig = {
    ...STATE,
    format: 'xlsx',
    header: ['Election', 'Office', 'District', 'County', 'Last', 'First', 'Phone'],
    columns: {
      election_date: 'Election',
      office: 'Office',
      district: 'District',
      jurisdiction: 'County',
      last_name: 'Last',
      first_name: 'First',
    },
  };

  it('finds the header below a title row and reads date serials', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Candidates',
        rows: [
          ['Fixture State candidate list'],
          ['Election', 'Office', 'District', 'County', 'Last', 'First', 'Phone'],
          [46511, 'State Senate', 'District 12', null, 'Fixture', 'Avery', '555-0100'],
          ['2027-05-04', 'County Commissioner', 'District 3', 'Fixture', 'Tester', 'Morgan'],
        ],
      },
    ]);
    const result = parsed(XLSX, workbook);
    expect(result.errors).toBe(0);
    expect(
      result.rows.map((filing) => [filing.row.name, filing.row.election_date, filing.officeHint]),
    ).toEqual([
      ['Fixture, Avery', '2027-05-04', 'zz-state-senate-district-12'],
      ['Tester, Morgan', '2027-05-04', 'zz-fixture-county-commissioner-district-3'],
    ]);
    expect(JSON.stringify(result)).not.toContain('555-0100');
  });

  it('fails the whole parse when no sheet has the header', async () => {
    const workbook = await writeXlsx([
      {
        name: 'Candidates',
        rows: [
          ['Election', 'Office Sought', 'District', 'County', 'Last', 'First', 'Phone'],
          ['2027-05-04', 'State Senate', 'District 12', null, 'Fixture', 'Avery', null],
        ],
      },
    ]);
    expect(parsed(XLSX, workbook)).toMatchObject({ rows: [], errors: 1 });
    expect(parsed(XLSX, 'not a workbook')).toMatchObject({ rows: [], errors: 1 });
  });
});

describe('tableDate', () => {
  it('reads ISO, US and workbook dates and refuses anything else', () => {
    expect(tableDate('2027-03-01', 'csv')).toBe('2027-03-01');
    expect(tableDate('2027-03-01T00:00:00', 'csv')).toBe('2027-03-01');
    expect(tableDate('3/1/2027', 'html')).toBe('2027-03-01');
    expect(tableDate('03/01/2027 9:15 AM', 'html')).toBe('2027-03-01');
    expect(tableDate('46511', 'xlsx')).toBe('2027-05-04');
    expect(tableDate('46511', 'csv')).toBeNull();
    expect(tableDate('02/30/2027', 'csv')).toBeNull();
    expect(tableDate('2027-13-01', 'csv')).toBeNull();
    expect(tableDate('March 1, 2027', 'csv')).toBeNull();
    expect(tableDate('', 'csv')).toBeNull();
  });
});

describe('Florida county VoterFocus status mappings', () => {
  it('maps blank status and Incumbent to filed, and Now files with State of Florida to withdrawn', () => {
    const flConfig = parseTableAdapterConfig(
      readFileSync(
        join(
          import.meta.dirname,
          '../../../../data/filings/table-adapters/counties/fl/fl-duval-soe-jacksonville-2027.yaml',
        ),
        'utf8',
      ),
      'fl-duval-soe-jacksonville-2027.yaml',
    );
    const flCsv = [
      'Name,Address1,Address2,City,State,Zip,email,phone1,phone2,party,office,status',
      'Jordan Example,123 Fixture St,,Testville,ZZ,00000,fixture@example.test,555-0100,,DEM,Mayor,',
      'Taylor Sample,123 Fixture St,,Testville,ZZ,00000,fixture@example.test,555-0100,,REP,Sheriff,Incumbent',
      'Morgan Fixture,123 Fixture St,,Testville,ZZ,00000,fixture@example.test,555-0100,,NOP,Tax Collector,Now files with State of Florida',
    ].join('\n');
    const result = parsed(flConfig, flCsv);
    expect(result.errors).toBe(0);
    expect(result.rows.map((filing) => [filing.row.name, filing.row.status])).toEqual([
      ['Jordan Example', 'filed'],
      ['Taylor Sample', 'filed'],
      ['Morgan Fixture', 'withdrawn'],
    ]);
  });

  it('recognizes VoterFocus explicit empty-list alert for Citrus and Lee 2028 separately from changed headers and partial row errors', () => {
    const flFixturesDir = join(
      import.meta.dirname,
      '../../../../data/filings/table-adapters/counties/fl',
    );
    for (const source of ['fl-citrus-soe-2028', 'fl-lee-soe-2028'] as const) {
      const cfg = parseTableAdapterConfig(
        readFileSync(join(flFixturesDir, `${source}.yaml`), 'utf8'),
        `${source}.yaml`,
      );
      const emptyFixture = readFileSync(join(flFixturesDir, '__fixtures__', `${source}.csv`));
      // 1. Explicit VoterFocus empty-list response -> 0 errors, listedEmpty: true
      expect(parseTable(cfg, emptyFixture, zzParseContext)).toEqual({
        rows: [],
        errors: 0,
        partyLabels: [],
        statusLabels: [],
        listedEmpty: true,
      });
      // 2. Changed header / HTML block page still fails with errors > 0 and never listedEmpty
      const changedHeader = parseTable(
        cfg,
        bytes('WrongCol,Office,Status\nAlex Example,Sheriff,Filed\n'),
        zzParseContext,
      );
      expect(changedHeader.rows).toEqual([]);
      expect(changedHeader.errors).toBe(1);
      expect(changedHeader.listedEmpty).toBeUndefined();
      const blockedHtml = parseTable(
        cfg,
        bytes('<html><body>Access denied</body></html>'),
        zzParseContext,
      );
      expect(blockedHtml.errors).toBe(1);
      expect(blockedHtml.listedEmpty).toBeUndefined();
      // 3. Partial list with one bad row between two valid rows preserves both intact county records
      const partialCsv = [
        'Name,Address1,Address2,City,State,Zip,email,phone1,phone2,party,office,status',
        'Avery Sample,123 Main St,,Testville,FL,00000,a@example.invalid,555-0101,,DEM,County Commissioner District 2,Filed',
        'Bad Row Missing Columns,OnlyTwo',
        'Casey Mock,123 Main St,,Testville,FL,00000,b@example.invalid,555-0102,,REP,School Board District 1,Qualified',
      ].join('\n');
      const partial = parseTable(cfg, bytes(partialCsv), zzParseContext);
      expect(partial.errors).toBe(1);
      expect(partial.rows.map((r) => r.row.name)).toEqual(['Avery Sample', 'Casey Mock']);
    }
  });
});
