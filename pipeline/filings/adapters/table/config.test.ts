import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { DataFileError, parseYaml } from '../../../lib/yaml.ts';
import { parseTable } from './parse.ts';
import {
  TableAdapterConfigSchema,
  checkTableAdapterConfig,
  loadTableAdapterConfigs,
  parseTableAdapterConfig,
} from './config.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');

function fixtureText(name: string): string {
  return readFileSync(join(FIXTURES, name), 'utf8');
}

/** A fixture configuration as plain data, to change one field at a time. */
function raw(name: 'zz-fixture-county.yaml' | 'zz-fixture-state.yaml'): Record<string, unknown> {
  return structuredClone(parseYaml(fixtureText(name), name) as Record<string, unknown>);
}

/** The paths of the schema's problems with `value`; empty when it is accepted. */
function problems(value: unknown): string[] {
  const result = TableAdapterConfigSchema.safeParse(value);
  return result.success ? [] : result.error.issues.map((issue) => issue.path.join('.'));
}

function columnsOf(config: Record<string, unknown>): Record<string, unknown> {
  return config['columns'] as Record<string, unknown>;
}

function rulesOf(config: Record<string, unknown>): Record<string, unknown>[] {
  return config['contest_rules'] as Record<string, unknown>[];
}

describe('TableAdapterConfigSchema', () => {
  it('accepts both fixture configurations', () => {
    const county = parseTableAdapterConfig(fixtureText('zz-fixture-county.yaml'), 'county');
    expect(county.format).toBe('html');
    expect(county.contest_rules.map((rule) => rule.jurisdiction)).toEqual([
      'list',
      'list',
      'list',
      'list',
      'row',
    ]);
    const state = parseTableAdapterConfig(fixtureText('zz-fixture-state.yaml'), 'state');
    expect(state.presence_status).toBe('filed');
    expect(state.status_map).toEqual({});
    expect(state.contest_rules[0]?.case.district_text).toBe('DISTRICT 12');
  });

  it('refuses a configuration with a required field unmapped', () => {
    const noOffice = raw('zz-fixture-county.yaml');
    delete columnsOf(noOffice)['office'];
    expect(problems(noOffice)).toContain('columns.office');
    const noName = raw('zz-fixture-county.yaml');
    delete columnsOf(noName)['name'];
    expect(problems(noName)).toContain('columns.name');
    // The parts without the last name do not name the candidate.
    const noLast = raw('zz-fixture-state.yaml');
    delete columnsOf(noLast)['last_name'];
    expect(problems(noLast)).toContain('columns.name');
  });

  it('refuses an empty header or an empty heading', () => {
    const empty = raw('zz-fixture-county.yaml');
    empty['header'] = [];
    expect(problems(empty)).toContain('header');
    const blank = raw('zz-fixture-county.yaml');
    (blank['header'] as string[])[7] = '  ';
    expect(problems(blank)).toContain('header.7');
  });

  it('refuses a contest rule without a fixture case', () => {
    const config = raw('zz-fixture-county.yaml');
    delete rulesOf(config)[1]?.['case'];
    expect(problems(config)).toContain('contest_rules.1.case');
  });

  it('refuses a case another rule places first, or places as another key', () => {
    const shadowed = raw('zz-fixture-county.yaml');
    // A broad first rule takes the sheriff's case before the sheriff rule can.
    rulesOf(shadowed).unshift({
      id: 'everything',
      office_text: '.*',
      office_key: 'county-row-other',
      case: { office_text: 'Coroner', office_key: 'county-row-other' },
    });
    expect(problems(shadowed)).toEqual(
      expect.arrayContaining(['contest_rules.1.case', 'contest_rules.2.case']),
    );
    const otherKey = raw('zz-fixture-county.yaml');
    (rulesOf(otherKey)[1]?.['case'] as Record<string, unknown>)['office_key'] = 'county-clerk';
    expect(problems(otherKey)).toContain('contest_rules.1.case.office_key');
    const district = raw('zz-fixture-county.yaml');
    // The commission rule needs a district text its pattern matches.
    (rulesOf(district)[0]?.['case'] as Record<string, unknown>)['district_text'] = 'At-Large';
    expect(problems(district)).toContain('contest_rules.0.case');
  });

  it('refuses a pattern that does not compile', () => {
    const config = raw('zz-fixture-county.yaml');
    (rulesOf(config)[0] as Record<string, unknown>)['office_text'] = '^board of (county';
    expect(problems(config)).toContain('contest_rules.0.office_text');
  });

  it('maps only allow-listed fields, to headings of the header, never a contact column', () => {
    const unknownField = raw('zz-fixture-county.yaml');
    columnsOf(unknownField)['email'] = 'Email';
    expect(problems(unknownField)).toContain('columns');
    const notInHeader = raw('zz-fixture-county.yaml');
    columnsOf(notInHeader)['party'] = 'Party Affiliation';
    expect(problems(notInHeader)).toContain('columns.party');
    const contact = raw('zz-fixture-county.yaml');
    columnsOf(contact)['jurisdiction'] = 'Mailing Address';
    expect(problems(contact)).toContain('columns.jurisdiction');
    const twice = raw('zz-fixture-county.yaml');
    columnsOf(twice)['jurisdiction'] = 'Office';
    expect(problems(twice)).toContain('columns.jurisdiction');
    const repeated = raw('zz-fixture-county.yaml');
    (repeated['header'] as string[]).push('OFFICE');
    expect(problems(repeated)).toContain('header');
  });

  it('takes the full name or its parts, the parts last name first', () => {
    const both = raw('zz-fixture-county.yaml');
    columnsOf(both)['last_name'] = 'District';
    delete columnsOf(both)['district'];
    expect(problems(both)).toContain('columns.name');
    const order = raw('zz-fixture-state.yaml');
    order['name_format'] = 'first_last';
    expect(problems(order)).toContain('name_format');
  });

  it('takes a status column with its map, or the presence status', () => {
    const noMap = raw('zz-fixture-county.yaml');
    noMap['status_map'] = {};
    expect(problems(noMap)).toContain('status_map');
    const noPresence = raw('zz-fixture-state.yaml');
    delete noPresence['presence_status'];
    expect(problems(noPresence)).toContain('presence_status');
    const strayMap = raw('zz-fixture-state.yaml');
    strayMap['status_map'] = { Active: 'filed' };
    expect(problems(strayMap)).toContain('status_map');
    const badStatus = raw('zz-fixture-county.yaml');
    badStatus['status_map'] = { Active: 'won' };
    expect(problems(badStatus)).toContain('status_map.Active');
    const twice = raw('zz-fixture-county.yaml');
    twice['status_map'] = { Active: 'filed', ' active ': 'filed' };
    expect(problems(twice)).toContain('status_map');
  });

  it('finds the election in a mapped column or a fixed date', () => {
    const noColumn = raw('zz-fixture-state.yaml');
    delete columnsOf(noColumn)['election_date'];
    expect(problems(noColumn)).toContain('columns.election_date');
    const fixedWithColumn = raw('zz-fixture-state.yaml');
    fixedWithColumn['election'] = { from: 'fixed', date: '2027-05-04', kind: 'primary' };
    expect(problems(fixedWithColumn)).toContain('columns.election_date');
  });

  it('names the list by one https url, or a page with its link pattern', () => {
    const both = raw('zz-fixture-county.yaml');
    both['page'] = 'https://elections.example.test/fixture-county/';
    both['link_pattern'] = 'candidates';
    expect(problems(both)).toContain('url');
    const neither = raw('zz-fixture-county.yaml');
    delete neither['url'];
    expect(problems(neither)).toContain('url');
    const noPattern = raw('zz-fixture-state.yaml');
    delete noPattern['link_pattern'];
    expect(problems(noPattern)).toContain('link_pattern');
    const plain = raw('zz-fixture-county.yaml');
    plain['url'] = 'http://elections.example.test/fixture-county/candidates.html';
    expect(problems(plain)).toContain('url');
  });

  it('refuses another state jurisdiction key', () => {
    const config = raw('zz-fixture-county.yaml');
    config['jurisdiction_key'] = 'state:NC';
    expect(problems(config)).toContain('jurisdiction_key');
    config['jurisdiction_key'] = 'state:ZZ';
    expect(problems(config)).toEqual([]);
  });

  it('validates optional opens_on against a fixed election date', () => {
    const config = raw('zz-fixture-county.yaml');
    config['opens_on'] = '2026-06-01';
    expect(problems(config)).toEqual([]);
    const tooLate = raw('zz-fixture-county.yaml');
    tooLate['opens_on'] = '2030-01-01';
    expect(problems(tooLate)).toContain('opens_on');
  });
});

describe('checkTableAdapterConfig', () => {
  const ids = new Set(['county-commission', 'sheriff', 'school-board', 'county-row-other']);

  it('checks the file name, the state and the office keys', () => {
    const config = parseTableAdapterConfig(fixtureText('zz-fixture-county.yaml'), 'county');
    expect(checkTableAdapterConfig(config, 'zz-fixture-county.yaml', ids)).toEqual([
      'zz-fixture-county.yaml: state is not one of the 50 states or DC',
      'zz-fixture-county.yaml: contest_rules[4].office_key is not an office type of data/office-types.yaml',
    ]);
    expect(
      checkTableAdapterConfig(
        { ...config, state: 'NC' },
        'other.yaml',
        new Set([...ids, 'city-council']),
      ),
    ).toEqual(['other.yaml: the file is not named after its source']);
  });
});

describe('loadTableAdapterConfigs', () => {
  let dir: string | null = null;

  afterEach(async () => {
    if (dir !== null) {
      await rm(dir, { recursive: true, force: true });
      dir = null;
    }
  });

  it('loads every configuration of the repository including counties/fl/ with Unopposed and Elected mapped', async () => {
    const configs = await loadTableAdapterConfigs();
    expect(configs.length).toBeGreaterThanOrEqual(31);
    const fl = configs.filter((c) => c.state === 'FL');
    expect(fl.length).toBeGreaterThanOrEqual(31);
    for (const config of configs) {
      expect(TableAdapterConfigSchema.parse(config)).toEqual(config);
    }
    const flCsv = fl.filter((c) => c.format === 'csv');
    expect(flCsv.length).toBeGreaterThanOrEqual(31);
    for (const config of flCsv) {
      expect(config.presence_status).toBe('filed');
      expect(config.status_map['Incumbent']).toBe('filed');
      expect(config.status_map['Unopposed']).toBe('qualified');
      expect(config.status_map['Elected']).toBe('qualified');
      expect(config.status_map['Now files with State of Florida']).toBe('withdrawn');
    }
  });

  it('loads Norman OK (Feb 9, 2027 ward matrix) and Belle Isle FL (Mar 9, 2027 free-list) and strips all mailing addresses', async () => {
    const configs = await loadTableAdapterConfigs();
    const norman = configs.find((c) => c.source === 'ok-norman-2027');
    const belleIsle = configs.find((c) => c.source === 'fl-belle-isle-2027');
    expect(norman).toBeDefined();
    expect(belleIsle).toBeDefined();

    if (norman !== undefined) {
      expect(norman.election).toEqual({ from: 'fixed', date: '2027-02-09', kind: 'general' });
      expect(norman.presence_status).toBe('qualified');
      const html = `
        <table>
          <thead><tr><th>Candidate</th><th>Ward 1</th><th>Ward 3</th><th>Ward 5</th><th>Ward 7</th></tr></thead>
          <tbody>
            <tr><td>Alex Sample</td><td>X</td><td></td><td></td><td></td></tr>
            <tr><td>Jordan Example</td><td></td><td>X</td><td></td><td></td></tr>
            <tr><td>Taylor Fixture</td><td></td><td></td><td>X</td><td></td></tr>
            <tr><td>Morgan Test</td><td></td><td></td><td></td><td>X</td></tr>
          </tbody>
        </table>
      `;
      const parsed = parseTable(norman, new TextEncoder().encode(html), {
        state: 'OK',
        today: '2027-01-02',
        checkedAt: '2027-01-02T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      });
      expect(parsed.errors).toBe(0);
      expect(
        parsed.rows.map((r) => [
          r.row.name,
          r.row.office_text,
          r.row.district_text,
          r.row.status,
          r.row.election_date,
        ]),
      ).toEqual([
        ['Alex Sample', 'Ward 1', '1', 'qualified', '2027-02-09'],
        ['Jordan Example', 'Ward 3', '3', 'qualified', '2027-02-09'],
        ['Taylor Fixture', 'Ward 5', '5', 'qualified', '2027-02-09'],
        ['Morgan Test', 'Ward 7', '7', 'qualified', '2027-02-09'],
      ]);
    }

    if (belleIsle !== undefined) {
      expect(belleIsle.election).toEqual({ from: 'fixed', date: '2027-03-09', kind: 'general' });
      expect(belleIsle.presence_status).toBe('qualified');
      const html = `
        <html><body>
          <h2>Commissioner, District 5</h2>
          <p>Casey Sample, Incumbent<br/>123 Fixture Dr<br/>Belle Isle, FL 32809</p>
          <p>Devon Example<br/>456 Sample Ave<br/>Belle Isle, FL 32812</p>
          <h2>Commissioner, District 6</h2>
          <p>Quinn Fixture (Incumbent)<br/>PO Box 590001<br/>Orlando, FL 32859</p>
        </body></html>
      `;
      const parsed = parseTable(belleIsle, new TextEncoder().encode(html), {
        state: 'FL',
        today: '2027-01-02',
        checkedAt: '2027-01-02T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      });
      expect(parsed.errors).toBe(0);
      expect(
        parsed.rows.map((r) => [
          r.row.name,
          r.row.office_text,
          r.row.district_text,
          r.row.status,
          r.row.election_date,
        ]),
      ).toEqual([
        ['Casey Sample', 'Commissioner, District 5', '5', 'qualified', '2027-03-09'],
        ['Devon Example', 'Commissioner, District 5', '5', 'qualified', '2027-03-09'],
        ['Quinn Fixture', 'Commissioner, District 6', '6', 'qualified', '2027-03-09'],
      ]);
      const serialized = JSON.stringify(parsed);
      expect(serialized).not.toContain('123 Fixture Dr');
      expect(serialized).not.toContain('456 Sample Ave');
      expect(serialized).not.toContain('32809');
      expect(serialized).not.toContain('PO Box');
      expect(serialized).not.toContain('Incumbent');
    }
  });

  it('loads the Oregon May 18, 2027 special-district county table adapters and parses HTML candidate rows', async () => {
    const configs = await loadTableAdapterConfigs();
    const or = configs.filter((c) => c.state === 'OR');
    expect(or.map((c) => c.source)).toEqual([
      'or-benton-special-district-2027',
      'or-clackamas-special-district-2027',
      'or-coos-local-2027',
      'or-deschutes-special-district-2027',
      'or-hood-river-local-2027',
      'or-multnomah-special-district-2027',
      'or-umatilla-local-2027',
      'or-union-local-2027',
    ]);
    for (const config of or) {
      expect(TableAdapterConfigSchema.parse(config)).toEqual(config);
      expect(config.election).toEqual({ from: 'fixed', date: '2027-05-18', kind: 'general' });
      expect(config.jurisdiction_key).toMatch(/^tiger:county:41\d{3}$/u);
    }

    const clackamas = or.find((c) => c.source === 'or-clackamas-special-district-2027');
    expect(clackamas).toBeDefined();
    if (clackamas !== undefined) {
      const html = `
        <table>
          <thead><tr><th>District</th><th>Position</th><th>Candidate</th><th>Date Filed</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>North Clackamas School District</td><td>North Clackamas School District, Position 1</td><td>Alex Rivera</td><td>2027-02-12</td><td>Filed</td></tr>
            <tr><td>Clackamas County Fire District</td><td>Clackamas County Fire District, Position 1</td><td>Jordan Chen</td><td>2027-02-18</td><td>Qualified</td></tr>
          </tbody>
        </table>
      `;
      const parsed = parseTable(clackamas, new TextEncoder().encode(html), {
        state: 'OR',
        today: '2027-02-20',
        checkedAt: '2027-02-20T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      });
      expect(parsed.errors).toBe(0);
      expect(parsed.rows).toHaveLength(2);
      expect(parsed.rows.map((r) => [r.row.name, r.row.status, r.row.election_date])).toEqual([
        ['Alex Rivera', 'filed', '2027-05-18'],
        ['Jordan Chen', 'qualified', '2027-05-18'],
      ]);
    }
  });

  it('loads the Nevada Churchill, Clark, and Washoe County 2028 table adapters and parses HTML candidate rows', async () => {
    const configs = await loadTableAdapterConfigs();
    const nv = configs.filter((c) => c.state === 'NV');
    expect(nv.map((c) => c.source)).toEqual([
      'nv-churchill-county-2028',
      'nv-clark-county-2028',
      'nv-washoe-county-2028',
    ]);
    for (const config of nv) {
      expect(TableAdapterConfigSchema.parse(config)).toEqual(config);
      expect(config.election).toEqual({ from: 'fixed', date: '2028-11-07', kind: 'general' });
      expect(config.jurisdiction_key).toMatch(/^tiger:county:320(?:01|03|31)$/u);
    }

    const clark = nv.find((c) => c.source === 'nv-clark-county-2028');
    expect(clark).toBeDefined();
    if (clark !== undefined) {
      const html = `
        <table>
          <thead><tr><th>Office</th><th>Candidate</th><th>Party</th><th>Filing Date</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>County Commission, District A</td><td>Alex Rivera</td><td>Democratic</td><td>2028-03-06</td><td>Filed</td></tr>
            <tr><td>Sheriff</td><td>Jordan Chen</td><td>Nonpartisan</td><td>2028-03-08</td><td>Qualified</td></tr>
          </tbody>
        </table>
      `;
      const parsed = parseTable(clark, new TextEncoder().encode(html), {
        state: 'NV',
        today: '2028-03-10',
        checkedAt: '2028-03-10T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      });
      expect(parsed.errors).toBe(0);
      expect(parsed.rows).toHaveLength(2);
      expect(parsed.rows.map((r) => [r.row.name, r.row.status, r.row.election_date])).toEqual([
        ['Alex Rivera', 'filed', '2028-11-07'],
        ['Jordan Chen', 'qualified', '2028-11-07'],
      ]);
    }

    const washoe = nv.find((c) => c.source === 'nv-washoe-county-2028');
    expect(washoe).toBeDefined();
    if (washoe !== undefined) {
      const html = `
        <table>
          <thead><tr><th>Office</th><th>Candidate</th><th>Party</th><th>Date Filed</th><th>Status</th></tr></thead>
          <tbody>
            <tr><td>County Commission, District 1</td><td>Morgan Patel</td><td>Republican</td><td>2028-03-07</td><td>Certified</td></tr>
            <tr><td>Washoe County School District Trustee, District A</td><td>Taylor Brooks</td><td>Nonpartisan</td><td>2028-03-09</td><td>Withdrawn</td></tr>
          </tbody>
        </table>
      `;
      const parsed = parseTable(washoe, new TextEncoder().encode(html), {
        state: 'NV',
        today: '2028-03-10',
        checkedAt: '2028-03-10T12:00:00.000Z',
        jurisdictions: [],
        districts: [],
        offices: [],
        elections: [],
        tracks: [],
        officeholders: [],
      });
      expect(parsed.errors).toBe(0);
      expect(parsed.rows).toHaveLength(2);
      expect(parsed.rows.map((r) => [r.row.name, r.row.status, r.row.election_date])).toEqual([
        ['Morgan Patel', 'on_ballot', '2028-11-07'],
        ['Taylor Brooks', 'withdrawn', '2028-11-07'],
      ]);
    }
  });

  it('reads nested county folders while skipping __fixtures__ and refuses a misnamed file', async () => {
    dir = await mkdtemp(join(tmpdir(), 'table-adapters-'));
    expect(await loadTableAdapterConfigs(dir)).toEqual([]);
    const folder = join(dir, 'filings', 'table-adapters');
    const nested = join(folder, 'counties', 'fl');
    const fixtures = join(nested, '__fixtures__');
    await mkdir(fixtures, { recursive: true });
    await writeFile(
      join(dir, 'office-types.yaml'),
      ['county-commission', 'sheriff', 'school-board', 'county-row-other', 'city-council']
        .map((id) => `- id: ${id}`)
        .join('\n'),
    );
    const county = fixtureText('zz-fixture-county.yaml')
      .replace('source: zz-fixture-county', 'source: nc-fixture-county')
      .replace('state: ZZ', 'state: NC');
    const flCounty = fixtureText('zz-fixture-county.yaml')
      .replace('source: zz-fixture-county', 'source: fl-fixture-county')
      .replace('state: ZZ', 'state: FL');
    await writeFile(join(folder, 'nc-fixture-county.yaml'), county);
    await writeFile(join(nested, 'fl-fixture-county.yaml'), flCounty);
    await writeFile(join(fixtures, 'ignored.yaml'), 'not: valid: config');
    await writeFile(join(folder, 'README.md'), 'not a configuration');
    const configs = await loadTableAdapterConfigs(dir);
    expect(configs.map((config) => config.source)).toEqual([
      'fl-fixture-county',
      'nc-fixture-county',
    ]);
    await writeFile(join(folder, 'nc-other.yaml'), county);
    await expect(loadTableAdapterConfigs(dir)).rejects.toThrow(DataFileError);
  });

  it('accepts pdf (tabular and free-list) and free_list formats while enforcing presence_status and fixed election', () => {
    const tabularPdf = raw('zz-fixture-county.yaml');
    tabularPdf['format'] = 'pdf';
    expect(problems(tabularPdf)).toEqual([]);

    const freeListConfig = {
      source: 'zz-fixture-free-list',
      state: 'ZZ',
      jurisdiction_key: 'census:999001',
      url: 'https://www.zz-county.example.test/candidates.pdf',
      format: 'pdf',
      free_list: true,
      conditional: true,
      name_format: 'first_last',
      presence_status: 'filed',
      contest_rules: [
        {
          id: 'mayor',
          office_text: '^mayor\\b',
          office_key: 'mayor',
          case: { office_text: 'Mayor', office_key: 'mayor' },
        },
      ],
      election: { from: 'fixed', date: '2027-04-06', kind: 'general' },
    };
    expect(problems(freeListConfig)).toEqual([]);

    const pureFreeList = { ...freeListConfig, format: 'free_list', free_list: false };
    expect(problems(pureFreeList)).toEqual([]);

    // Free-list format requires fixed election and non-null presence_status.
    expect(
      problems({
        ...pureFreeList,
        presence_status: null,
      }),
    ).toContain('presence_status');
    expect(
      problems({
        ...pureFreeList,
        election: { from: 'column', kind: 'general' },
      }),
    ).toContain('election');
  });
});
