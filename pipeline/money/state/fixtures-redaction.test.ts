// Every committed state funding and LD-203 fixture is a redacted copy that names no individual and
// records its transformations and original hash (TEST-pipeline-parsers rules 2 and 3; D-592).
// One `it` per file and rule, so a failure names the file; a message names the file, the rule and
// the column or pattern, never the matched value.
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, relative, sep } from 'node:path';
import { EMAIL, PHONE, PO_BOX, STREET_ADDRESS } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { afterAll, describe, expect, it } from 'vitest';

const PIPELINE = join(import.meta.dirname, '..', '..');
const STATE_ROOT = join(import.meta.dirname, '__fixtures__');
const ROOTS = [
  STATE_ROOT,
  join(PIPELINE, 'sources', '__fixtures__', 'house-lda'),
  join(PIPELINE, 'money', '__fixtures__', 'lobbying'),
];
const FAKE = join(STATE_ROOT, 'fake');
const SIDECAR = '.meta.json';
const MADE_UP = 'zz-';

const FIXTURE_VALUES: ReadonlySet<string> = new Set([
  'Fixture Person',
  'Fixture',
  'Person',
  'Fixture Organisation',
  '123 Fixture St',
  'Testville',
  'ZZ',
  '00000',
  '555-0100',
  '919-555-0100',
  'fixture@example.test',
  '',
]);
const TRANSACTION_ID = /^FIXTURE-\d+$/;
const HEX64 = /^[0-9a-f]{64}$/;

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      return entry.isDirectory() ? filesUnder(path) : [path];
    })
    .sort();
}

/** Every file under the roots that is not a sidecar. */
const DATA_FILES = ROOTS.flatMap(filesUnder).filter((path) => !path.endsWith(SIDECAR));

function label(path: string): string {
  return relative(PIPELINE, path).split(sep).join('/');
}

function isMadeUp(path: string): boolean {
  return basename(path).startsWith(MADE_UP);
}

function inFake(path: string): boolean {
  return path === FAKE || path.startsWith(`${FAKE}${sep}`);
}

/** The path below the state fixture root with a leading `zz-` of the file name removed. */
function stateName(path: string): string | null {
  const rel = relative(STATE_ROOT, path);
  if (rel.startsWith('..')) return null;
  const parts = rel.split(sep);
  const last = parts.pop() ?? '';
  return [...parts, last.startsWith(MADE_UP) ? last.slice(MADE_UP.length) : last].join('/');
}

function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------------------------
// Rules 1 and 2: sidecars

const SIDECAR_KEYS = ['url', 'fetchedAt', 'sha256', 'contentType'];
const REDACTION_KEYS = ['originalSha256', 'transformations'];

function sidecarFindings(path: string): string[] {
  const name = label(path);
  const sidecar = `${path}${SIDECAR}`;
  if (isMadeUp(path)) {
    return existsSync(sidecar) ? [`${name}: rule 1: a made-up fixture has a sidecar`] : [];
  }
  if (inFake(path)) return [];
  if (!existsSync(sidecar)) return [`${name}: rule 1: no sidecar`];
  const meta = readJson(sidecar);
  if (!isRecord(meta)) return [`${name}: rule 1: the sidecar is not an object`];
  const findings: string[] = [];
  for (const key of Object.keys(meta)) {
    if (!SIDECAR_KEYS.includes(key) && !REDACTION_KEYS.includes(key)) {
      findings.push(`${name}: rule 1: the sidecar has the key ${key}`);
    }
  }
  for (const key of SIDECAR_KEYS) {
    if (typeof meta[key] !== 'string') findings.push(`${name}: rule 1: the sidecar has no ${key}`);
  }
  if (typeof meta.url !== 'string' || !meta.url.startsWith('https://')) {
    findings.push(`${name}: rule 1: the sidecar url is not https`);
  }
  if ('originalSha256' in meta !== 'transformations' in meta) {
    findings.push(`${name}: rule 1: originalSha256 and transformations are not together`);
  }
  const sha = createHash('sha256').update(readFileSync(path)).digest('hex');
  if (meta.sha256 !== sha) findings.push(`${name}: rule 1: sha256 is not the file's`);
  return findings;
}

function redactionFindings(path: string): string[] {
  const name = label(path);
  const sidecar = `${path}${SIDECAR}`;
  if (!existsSync(sidecar)) return [];
  const meta = readJson(sidecar);
  if (!isRecord(meta) || !('originalSha256' in meta)) return [];
  const findings: string[] = [];
  const original = meta.originalSha256;
  if (typeof original !== 'string' || !HEX64.test(original)) {
    findings.push(`${name}: rule 2: originalSha256 is not 64 lower-case hex characters`);
  } else if (original === meta.sha256) {
    findings.push(`${name}: rule 2: originalSha256 equals sha256`);
  }
  const list = meta.transformations;
  if (!Array.isArray(list) || list.length < 1 || list.length > 10) {
    findings.push(`${name}: rule 2: transformations is not an array of 1 to 10 entries`);
  } else {
    list.forEach((entry, i) => {
      if (typeof entry !== 'string' || entry.length > 200) {
        findings.push(
          `${name}: rule 2: transformations[${String(i)}] is not a string of at most 200 characters`,
        );
      }
    });
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// Rule 3: the files that name individuals

const NAMES_INDIVIDUALS = [
  /^wa\/contributions-full\.json$/,
  /^wa\/ie-full\.json$/,
  /^tx\/contribs\.csv$/,
  /^tx\/(statewide-)?filers\.csv$/,
  /^va\/([^/]+\/|statewide-)ScheduleA\.csv$/,
  /^va\/([^/]+\/|statewide-)Report\.csv$/,
  /^nc\/export-[^/]*\.csv$/,
  /^la\/contributions(-statewide)?\.csv$/,
  /^ar\/contributions\.csv$/,
  /^az\/income-\d+\.csv$/,
  /^ks\/contributions-\d{4}\.html$/,
  /^ky\/export-[^/]*\.csv$/,
  /^nd\/contributions-\d{4}\.csv$/,
  /^ut\/report-year\.csv$/,
  /^vt\/contributions\.csv$/,
  /^wi\/(committees|transactions)\.csv$/,
  /^wy\/export\.txt$/,
  /^wa\/local-filers\.json$/,
  /^ny-nyc\/contributions-\d{4}\.csv$/,
  /^ca-sf\/sums\.json$/,
  /^dc\/contributions\.json$/,
];
const LDA_XML = /^ld2(03)?-[^/]*\.xml$/;
const HOUSE_LDA = join(PIPELINE, 'sources', '__fixtures__', 'house-lda');

function transformations(path: string): string[] | null {
  const sidecar = `${path}${SIDECAR}`;
  if (!existsSync(sidecar)) return null;
  const meta = readJson(sidecar);
  if (!isRecord(meta) || typeof meta.originalSha256 !== 'string') return null;
  return Array.isArray(meta.transformations)
    ? meta.transformations.filter((entry): entry is string => typeof entry === 'string')
    : null;
}

const RULE3_FILES = DATA_FILES.filter((path) => {
  const state = stateName(path);
  if (state !== null && !inFake(path))
    return NAMES_INDIVIDUALS.some((pattern) => pattern.test(state));
  return (
    relative(HOUSE_LDA, path) === basename(path) && LDA_XML.test(basename(path).replace(/^zz-/, ''))
  );
});

function individualsFindings(path: string): string[] {
  if (isMadeUp(path)) return [];
  const name = label(path);
  const list = transformations(path);
  const lda = stateName(path) === null;
  const prefix = lda ? 'cut to ' : 'redacted: ';
  if (list === null || !list.some((entry) => entry.startsWith(prefix))) {
    return [
      `${name}: rule 3: no originalSha256 with a transformations entry beginning "${prefix}"`,
    ];
  }
  return [];
}

// ---------------------------------------------------------------------------------------------
// Rule 4: the personal-data patterns

type Format = 'csv' | 'json' | 'xml' | 'yaml' | 'text';

function formatOf(path: string): Format {
  if (path.endsWith('.csv')) return 'csv';
  if (path.endsWith('.json')) return 'json';
  if (path.endsWith('.xml') || path.endsWith('.html')) return 'xml';
  if (path.endsWith('.yaml') || path.endsWith('.yml')) return 'yaml';
  return 'text';
}

function global(pattern: RegExp): RegExp {
  return new RegExp(
    pattern.source,
    pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`,
  );
}

/** A ten-digit identifier that is the whole of a CSV field, a JSON string or number, or an XML element's text. */
function wholeIdentifier(text: string, index: number, match: string, format: Format): boolean {
  if (!/^\d{10}$/.test(match)) return false;
  const before = text.slice(0, index);
  const after = text.slice(index + match.length);
  switch (format) {
    case 'csv':
      return (
        /(^|[,\n])"?$/.test(before) &&
        /^"?(\r?\n|,|$)/.test(after) &&
        before.endsWith('"') === after.startsWith('"')
      );
    case 'json':
      return (
        (before.endsWith('"') && after.startsWith('"')) ||
        (/[:[,]\s*$/.test(before) && /^\s*[,\]}]/.test(after))
      );
    case 'xml':
      return before.endsWith('>') && after.startsWith('<');
    case 'yaml':
      return (
        /:\s*["']?$/.test(before.slice(before.lastIndexOf('\n') + 1)) &&
        /^["']?\s*(\r?\n|$)/.test(after)
      );
    case 'text':
      return false;
    default:
      return false;
  }
}

/** The rule 4 findings of one file's text: each names the pattern and never the matched value. */
function patternFindings(name: string, text: string, format: Format): string[] {
  const findings: string[] = [];
  for (const match of text.matchAll(global(STREET_ADDRESS))) {
    if (!match[0].includes('Fixture'))
      findings.push(`${name}: rule 4: STREET_ADDRESS at offset ${String(match.index)}`);
  }
  for (const match of text.matchAll(global(EMAIL))) {
    if (!match[0].endsWith('@example.test'))
      findings.push(`${name}: rule 4: EMAIL at offset ${String(match.index)}`);
  }
  for (const match of text.matchAll(global(PHONE))) {
    if (match[0] === '919-555-0100') continue;
    if (wholeIdentifier(text, match.index, match[0], format)) continue;
    findings.push(`${name}: rule 4: PHONE at offset ${String(match.index)}`);
  }
  for (const match of text.matchAll(global(PO_BOX))) {
    findings.push(`${name}: rule 4: PO_BOX at offset ${String(match.index)}`);
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// Rule 5: individual rows and contact columns

type Row = Readonly<Record<string, unknown>>;

function isFixtureValue(value: unknown): boolean {
  return (
    value === undefined ||
    value === null ||
    (typeof value === 'string' && FIXTURE_VALUES.has(value))
  );
}

/** The CSV's records as strings, the header first. */
function csvRecords(text: string): string[][] {
  const records: unknown[] = parseCsv(text, { bom: true, relax_quotes: true });
  return records.map((record) =>
    Array.isArray(record) ? record.map((value) => (typeof value === 'string' ? value : '')) : [],
  );
}

function csvRows(text: string): { header: string[]; rows: Row[] } {
  const records = csvRecords(text);
  const header = records[0] ?? [];
  const rows = records
    .slice(1)
    .map((record) => Object.fromEntries(header.map((column, i) => [column, record[i] ?? ''])));
  return { header, rows };
}

/** A column and whether a value it holds is allowed. */
type Check = readonly [string, (value: unknown) => boolean];

function check(column: string, allowed: (value: unknown) => boolean): Check {
  return [column, allowed];
}

type TableRule = {
  /** The rows of the file. */
  rows(text: string): { columns: string[]; rows: Row[] };
  /** Columns the rule reads by name; a file without one fails. */
  required: readonly string[];
  isIndividual(row: Row): boolean;
  /** On an individual row: the columns and whether each holds an allowed value. */
  onIndividual(columns: readonly string[]): readonly Check[];
  /** On every row. */
  onEvery(columns: readonly string[]): readonly Check[];
};

const holds = (words: readonly string[]) => (column: string) =>
  words.some((word) => column.includes(word));
const exactly =
  (...allowed: string[]) =>
  (value: unknown) =>
    value === undefined || value === null || (typeof value === 'string' && allowed.includes(value));
const transactionId = (value: unknown) => typeof value === 'string' && TRANSACTION_ID.test(value);

function csvTable(text: string): { columns: string[]; rows: Row[] } {
  const { header, rows } = csvRows(text);
  return { columns: header, rows };
}

/** A delimited file's rows: tab-separated with or without quoting, or comma-separated under another extension. */
function delimitedTable(
  delimiter: string,
  quoted: boolean,
): (text: string) => { columns: string[]; rows: Row[] } {
  return (text) => {
    const records: unknown[] = parseCsv(text, {
      bom: true,
      delimiter,
      relax_quotes: true,
      relax_column_count: true,
      ...(quoted ? {} : { quote: false }),
    });
    const strings = records.map((record) =>
      Array.isArray(record) ? record.map((value) => (typeof value === 'string' ? value : '')) : [],
    );
    const header = strings[0] ?? [];
    const rows = strings
      .slice(1)
      .map((record) => Object.fromEntries(header.map((column, i) => [column, record[i] ?? ''])));
    return { columns: header, rows };
  };
}

function jsonTable(text: string): { columns: string[]; rows: Row[] } {
  const value = JSON.parse(text) as unknown;
  const rows = Array.isArray(value) ? value.filter(isRecord) : [];
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return { columns, rows };
}

const WA_CONTRIBUTOR = [
  'contributor_address',
  'contributor_city',
  'contributor_state',
  'contributor_zip',
  'contributor_occupation',
  'contributor_employer_name',
  'contributor_employer_city',
  'contributor_employer_state',
];
const WA_SPONSOR = [
  'sponsor_address',
  'sponsor_city',
  'sponsor_state',
  'sponsor_zip',
  'sponsor_email',
  'sponsor_phone',
];

/** The column the North Carolina export names its transaction type by (the board spells it `Transction Type`). */
function ncTypeColumn(columns: readonly string[]): string {
  return (
    columns.find((column) => column === 'Transaction Type' || column === 'Transction Type') ??
    'Transaction Type'
  );
}

const NC_NOT_INDIVIDUAL = ['Party Comm', 'Non-Party Comm', 'Outside Source', 'Nonprofit'];

/** A fixture value once surrounding blanks are removed (Massachusetts writes a lone space for none). */
const blankOrFixture = (value: unknown) =>
  isFixtureValue(value) || (typeof value === 'string' && FIXTURE_VALUES.has(value.trim()));

/** California's contact, treasurer, intermediary, employer and description columns. */
const CA_CONTACT =
  /(_CITY|_ST|_ZIP4|_PHON|_FAX|_EMP|_OCC)$|EMAIL$|^(TRES|INTR)_NAM[LFTS]$|^(EMPLOYER|OCCUPATION)$|^AMENDEXP_\d$|^CTRIB_DSCR$/;
const CO_CONTACT = [
  'Address1',
  'Address2',
  'City',
  'State',
  'Zip',
  'Employer',
  'Occupation',
  'OccupationComments',
];
const CO_INDIVIDUAL = ['Individual', 'Individual (Member of LLC)', 'Candidate'];
const IA_CONTACT = ['address_line_1', 'address_line_2', 'city', 'state', 'zip_code'];
const MA_CONTACT = [
  'Street_Address',
  'City',
  'State',
  'Zip',
  'Occupation',
  'Employer',
  'Principal_Officer',
  'Description',
];
const MN_INDIVIDUAL = ['Individual', 'Lobbyist', 'Self'];
const NY_INDIVIDUAL = ['Individual', 'Candidate Family Member', 'Sole Proprietorship'];
const NY_SELF = 'Candidate/Candidate Spouse';
const NY_CONTACT = [
  'flng_ent_add1',
  'flng_ent_city',
  'flng_ent_state',
  'flng_ent_zip',
  'flng_ent_country',
  'pay_number',
  'trans_explntn',
  'employer',
  'emp_occupation',
];
const NY_FILER_CONTACT = [
  'treasurer_first_name',
  'treasurer_middle_name',
  'treasurer_last_name',
  'address',
  'city',
  'state',
  'zipcode',
];
const PA_CONTRIB_CONTACT = [
  'ADDRESS1',
  'ADDRESS2',
  'CITY',
  'STATE',
  'ZIPCODE',
  'OCCUPATION',
  'ENAME',
  'EADDRESS1',
  'EADDRESS2',
  'ECITY',
  'ESTATE',
  'EZIPCODE',
  'CONTDESC',
];
const PA_FILER_CONTACT = ['ADDRESS1', 'ADDRESS2', 'CITY', 'STATE', 'ZIPCODE', 'COUNTY', 'PHONE'];
const PA_INDIVIDUAL = ['IB', 'ID'];
const AR_INDIVIDUAL = ['Individual', 'Candidate'];
const AR_TYPE = 'Funding Source / Loan Source Type';
const AZ_INDIVIDUAL = /Individual|Candidate or Family|Candidate\/Family|\$100 or Less|Qualifying/;
const KY_INDIVIDUAL = ['INDIVIDUAL', 'CANDIDATE', 'CANDIDATE_DEBT_ASSUMPTION'];
const KY_CONTACT = [
  'Address 1',
  'Address 2',
  'City',
  'State',
  'Zip',
  'Occupation',
  'Other Occupation',
  'Employer',
  'Spouse Prefix',
  'Spouse Last Name',
  'Spouse First Name',
  'Spouse Middle Initial',
  'Spouse Suffix',
  'Spouse Occupation',
  'Spouse Employer',
  'OtherText',
];
const ND_INDIVIDUAL = ['Individual', 'Self', 'Candidate'];
const ND_ADDRESS = '1 Fixture St, Testville, ZZ, 00000';
const UT_CONTACT = ['ADDRESS1', 'ADDRESS2', 'CITY', 'STATE', 'ZIP'];
const VT_INDIVIDUAL = ['', 'Individual', 'Family', 'Candidate', 'Self'];
const VT_CONTACT = [
  'Contributor Address Line 1',
  'Contributor Address Line 2',
  'Contributor Address City',
  'Contributor Address Zip Code',
];
const WI_PARTIES = ['Contributor', 'Payee', 'Related Entity', 'Final Recipient'];
const WI_PLACE = ['Address 1', 'Address 2', 'City', 'Zip'];
/** A value a capture tool writes for a redacted street, city or ZIP code, or blanks only. */
const fixturePlace = (value: unknown) =>
  isFixtureValue(value) ||
  (typeof value === 'string' && ['Fixture City', '123 Fixture St'].includes(value.trim())) ||
  (typeof value === 'string' && value.trim() === '');

/** New York City's classes of a person: an individual, a family member, a spouse, the candidate, unknown. */
const NYC_INDIVIDUAL = ['IND', 'FAM', 'SPO', 'CAN', 'UNKN'];
/** New York City's contributor and employer address columns. */
const NYC_CONTACT = [
  'STRNO',
  'STRNAME',
  'APARTMENT',
  'BOROUGHCD',
  'CITY',
  'STATE',
  'ZIP',
  'OCCUPATION',
  'EMPNAME',
  'EMPSTRNO',
  'EMPSTRNAME',
  'EMPCITY',
  'EMPSTATE',
];
/** The District's contributor types of a person, and a row filed with no type. */
const DC_INDIVIDUAL = [
  'Individual',
  'Elected Official',
  'Senator',
  'Representative',
  'Candidate',
  '',
];
/** San Francisco's contributor name and contact columns. */
const SF_CONTACT =
  /^transaction_(first_name|last_name|middle_name|street|city|state|zip|employer|occupation)/;
/** A value San Francisco's capture tool writes for a redacted employer or occupation. */
const sfNumbered = (value: unknown) =>
  isFixtureValue(value) ||
  (typeof value === 'string' && /^Fixture (Employer|Occupation) \d+$/.test(value));

/** An ArcGIS REST query answer's rows: each feature's attributes, the attributes' names as columns. */
function arcgisTable(text: string): { columns: string[]; rows: Row[] } {
  const value = JSON.parse(text) as unknown;
  const features = isRecord(value) && Array.isArray(value.features) ? value.features : [];
  const rows = features
    .map((feature) => (isRecord(feature) ? feature.attributes : null))
    .filter(isRecord);
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return { columns, rows };
}

/** The Kansas viewer's rows: each row's labelled spans by their label, the header's cells as columns. */
function ksTable(text: string): { columns: string[]; rows: Row[] } {
  const byRow = new Map<string, Record<string, string>>();
  for (const match of text.matchAll(/<span id="lbl([A-Za-z0-9]+)_(\d+)">([^<]*)<\/span>/g)) {
    const [, column = '', id = '', value = ''] = match;
    const row = byRow.get(id) ?? {};
    row[column] = value;
    byRow.set(id, row);
  }
  const rows = [...byRow.values()];
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))];
  return { columns, rows };
}

const TABLE: readonly [RegExp, (columns: readonly string[]) => TableRule][] = [
  [
    /^wa\/contributions-full\.json$/,
    () => ({
      rows: jsonTable,
      required: [],
      isIndividual: (row) => row.contributor_category === 'Individual',
      onIndividual: () => [check('contributor_name', exactly('Fixture Person'))],
      onEvery: () => [
        ...WA_CONTRIBUTOR.map((c) => check(c, isFixtureValue)),
        check('id', transactionId),
      ],
    }),
  ],
  [
    /^wa\/ie-full\.json$/,
    () => ({
      rows: jsonTable,
      required: [],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: (columns) => [
        ...WA_SPONSOR.map((c) => check(c, isFixtureValue)),
        ...columns
          .filter((c) => /vendor|funder/.test(c) && /name|address|city|state|zip/.test(c))
          .map((c) => check(c, isFixtureValue)),
        check('id', transactionId),
      ],
    }),
  ],
  [
    /^tx\/contribs\.csv$/,
    () => ({
      rows: csvTable,
      required: ['contributorPersentTypeCd', 'contributionInfoId'],
      isIndividual: (row) => row.contributorPersentTypeCd === 'INDIVIDUAL',
      onIndividual: (columns) =>
        columns
          .filter((c) => c.startsWith('contributorName') && c !== 'contributorNameOrganization')
          .map((c) => check(c, exactly('Fixture', 'Person', ''))),
      onEvery: (columns) => [
        ...columns
          .filter(
            (c) =>
              c.startsWith('contributor') &&
              holds([
                'Street',
                'City',
                'StateCd',
                'PostalCode',
                'Employer',
                'Occupation',
                'JobTitle',
              ])(c),
          )
          .map((c) => check(c, isFixtureValue)),
        check('contributionInfoId', transactionId),
      ],
    }),
  ],
  [
    /^tx\/(statewide-)?filers\.csv$/,
    () => ({
      rows: csvTable,
      required: [],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: (columns) =>
        columns
          .filter(holds(['Phone', 'Email', 'StreetAddr', 'PostalCode']))
          .map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^va\/([^/]+\/|statewide-)ScheduleA\.csv$/,
    () => ({
      rows: csvTable,
      required: ['IsIndividual', 'LastOrCompanyName', 'ScheduleAId'],
      isIndividual: (row) => row.IsIndividual === 'True',
      onIndividual: (columns) => [
        check('LastOrCompanyName', exactly('Person')),
        ...columns
          .filter((c) => c !== 'LastOrCompanyName' && c.includes('Name'))
          .map((c) => check(c, exactly('Fixture', ''))),
      ],
      onEvery: (columns) => [
        ...columns
          .filter(holds(['Address', 'City', 'Zip', 'Employer', 'Occupation', 'Employment']))
          .map((c) => check(c, isFixtureValue)),
        check('ScheduleAId', transactionId),
      ],
    }),
  ],
  [
    /^va\/([^/]+\/|statewide-)Report\.csv$/,
    () => ({
      rows: csvTable,
      required: [],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: (columns) =>
        columns
          .filter(holds(['Phone', 'Email', 'Address', 'Street']))
          .map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^nc\/export-[^/]*\.csv$/,
    (columns) => {
      const type = ncTypeColumn(columns);
      return {
        rows: csvTable,
        required: [type, 'Name'],
        isIndividual: (row) =>
          !NC_NOT_INDIVIDUAL.includes(typeof row[type] === 'string' ? row[type] : ''),
        onIndividual: () => [check('Name', exactly('Fixture Person'))],
        onEvery: (all) =>
          all
            .filter(holds(['Street', 'City', 'Zip', 'Profession', 'Employer', 'Purpose']))
            .map((c) => check(c, isFixtureValue)),
      };
    },
  ],
  [
    /^la\/contributions(-statewide)?\.csv$/,
    () => ({
      rows: csvTable,
      required: ['ContributorTypeCode', 'ContributorName', 'FilerLastName'],
      isIndividual: (row) => row.ContributorTypeCode === 'IND' || row.ContributorTypeCode === 'CAN',
      onIndividual: () => [check('ContributorName', exactly('Fixture Person'))],
      onEvery: (columns) => [
        ...columns
          .filter(holds(['Addr', 'City', 'Zip', 'Employer', 'Occupation', 'Description']))
          .map((c) => check(c, isFixtureValue)),
        check(
          'FilerLastName',
          (value: unknown) => typeof value === 'string' && value.startsWith('Fixture'),
        ),
      ],
    }),
  ],
  [
    /^ca\/(statewide-)?RCPT_CD\.TSV$/,
    () => ({
      rows: delimitedTable('\t', false),
      required: ['ENTITY_CD', 'CTRIB_NAML', 'TRAN_ID'],
      isIndividual: (row) => row.ENTITY_CD === 'IND',
      onIndividual: () => [
        check('CTRIB_NAML', exactly('Person', '')),
        check('CTRIB_NAMF', exactly('Fixture', '')),
        check('CTRIB_NAMT', exactly('')),
        check('CTRIB_NAMS', exactly('')),
      ],
      onEvery: (columns) => [
        ...columns.filter((c) => CA_CONTACT.test(c)).map((c) => check(c, isFixtureValue)),
        check('TRAN_ID', transactionId),
      ],
    }),
  ],
  [
    /^ca\/(statewide-)?CVR_CAMPAIGN_DISCLOSURE_CD\.TSV$/,
    () => ({
      rows: delimitedTable('\t', false),
      required: ['FILING_ID'],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: (columns) =>
        columns.filter((c) => CA_CONTACT.test(c)).map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^co\/\d{4}_ContributionData\.csv$/,
    () => ({
      rows: csvTable,
      required: ['ContributorType', 'LastName', 'FirstName', 'RecordID'],
      isIndividual: (row) =>
        CO_INDIVIDUAL.includes(
          typeof row.ContributorType === 'string' ? row.ContributorType : '',
        ) || row.FirstName !== '',
      onIndividual: () => [
        check('LastName', exactly('Person', '')),
        check('FirstName', exactly('Fixture', '')),
        check('MI', exactly('')),
        check('Suffix', exactly('')),
      ],
      onEvery: () => [
        ...CO_CONTACT.map((c) => check(c, isFixtureValue)),
        check('RecordID', transactionId),
        check('AmendedRecordID', (value) => value === '0' || transactionId(value)),
      ],
    }),
  ],
  [
    /^ia\/(statewide-)?contributions\.csv$/,
    () => ({
      rows: csvTable,
      required: ['first_nm', 'last_nm', 'organization_nm'],
      isIndividual: (row) => row.first_nm !== '' || row.last_nm !== '',
      onIndividual: () => [],
      // A row may name a person and an organisation together: the person's name is redacted on every row.
      onEvery: () => [
        check('first_nm', exactly('Fixture', '')),
        check('last_nm', exactly('Person', '')),
        ...IA_CONTACT.map((c) => check(c, isFixtureValue)),
        check('check_number', (value) => isFixtureValue(value) || transactionId(value)),
      ],
    }),
  ],
  [
    /^ia\/(statewide-)?committees\.csv$/,
    () => ({
      rows: csvTable,
      required: [],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: (columns) =>
        columns
          .filter(
            (c) =>
              /^(chair|treasurer|contact)_/.test(c) ||
              holds(['address', 'city_state_zip', 'phone', 'email'])(c),
          )
          .map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^ma\/(statewide-)?ocpf-\d{4}-report-items\.txt$/,
    () => ({
      rows: delimitedTable('\t', true),
      required: ['Record_Type_ID', 'Name', 'First_Name', 'Item_ID'],
      isIndividual: (row) => row.Record_Type_ID === '201',
      onIndividual: () => [
        check('Name', exactly('Person', '')),
        check('First_Name', exactly('Fixture', '')),
      ],
      onEvery: () => [
        ...MA_CONTACT.map((c) => check(c, isFixtureValue)),
        check('First_Name', exactly('Fixture', '')),
        check('Item_ID', (value) => typeof value === 'string' && /^FIXTURE-\d{4}-\d+$/.test(value)),
      ],
    }),
  ],
  [
    /^ma\/(statewide-)?ocpf-\d{4}-reports\.txt$/,
    () => ({
      rows: delimitedTable('\t', true),
      required: ['Report_ID'],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: () => ['Reimbursee', 'Vendor_Name'].map((c) => check(c, blankOrFixture)),
    }),
  ],
  [
    /^mn\/(statewide-)?contributions\.csv$/,
    () => ({
      rows: csvTable,
      required: ['Contrib type', 'Contributor', 'Contrib zip'],
      isIndividual: (row) =>
        MN_INDIVIDUAL.includes(typeof row['Contrib type'] === 'string' ? row['Contrib type'] : ''),
      onIndividual: () => [
        check('Contributor', exactly('Fixture Person')),
        check('Contrib Reg Num', exactly('')),
      ],
      onEvery: () => [
        check('Contrib zip', isFixtureValue),
        check('Contrib Employer name', isFixtureValue),
      ],
    }),
  ],
  [
    /^ny\/contributions-full\.json$/,
    () => ({
      rows: jsonTable,
      required: [],
      isIndividual: (row) =>
        NY_INDIVIDUAL.includes(
          typeof row.cntrbr_type_desc === 'string' ? row.cntrbr_type_desc : '',
        ) || row.cntrbr_type_desc === NY_SELF,
      onIndividual: () => [
        check('flng_ent_first_name', exactly('Fixture')),
        check('flng_ent_middle_name', exactly('Fixture', '')),
        check('flng_ent_last_name', exactly('Person')),
        check('flng_ent_name', exactly('Fixture Person', '')),
      ],
      onEvery: () => [
        ...NY_CONTACT.map((c) => check(c, isFixtureValue)),
        check('flng_ent_first_name', exactly('Fixture', '')),
        check('flng_ent_middle_name', exactly('Fixture', '')),
        check('flng_ent_last_name', exactly('Person', '')),
        check('trans_number', transactionId),
        check('filing_trans_id', transactionId),
      ],
    }),
  ],
  [
    /^ny\/(statewide-)?contributions-org\.json$/,
    () => ({
      rows: jsonTable,
      required: [],
      isIndividual: (row) =>
        NY_INDIVIDUAL.includes(
          typeof row.cntrbr_type_desc === 'string' ? row.cntrbr_type_desc : '',
        ) || row.cntrbr_type_desc === NY_SELF,
      onIndividual: () => [check('flng_ent_name', exactly('Fixture Person', ''))],
      onEvery: () => NY_CONTACT.map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^ny\/(statewide-)?filers\.json$/,
    () => ({
      rows: jsonTable,
      required: [],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: () => NY_FILER_CONTACT.map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^pa\/(statewide-)?contrib_\d{4}\.txt$/,
    () => ({
      rows: delimitedTable(',', true),
      required: ['Section', 'CONTRIBUTOR'],
      isIndividual: (row) =>
        PA_INDIVIDUAL.includes(typeof row.Section === 'string' ? row.Section : '') ||
        row.OCCUPATION !== '' ||
        row.ENAME !== '',
      onIndividual: () => [check('CONTRIBUTOR', exactly('Fixture Person'))],
      onEvery: () => PA_CONTRIB_CONTACT.map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^pa\/(statewide-)?filer_\d{4}\.txt$/,
    () => ({
      rows: delimitedTable(',', true),
      required: ['FILERNAME'],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: () => PA_FILER_CONTACT.map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^ar\/contributions\.csv$/,
    () => ({
      rows: csvTable,
      required: [AR_TYPE, 'Source Name', 'Transaction ID'],
      isIndividual: (row) =>
        AR_INDIVIDUAL.includes(typeof row[AR_TYPE] === 'string' ? row[AR_TYPE] : ''),
      onIndividual: () => [
        check('Source Name', exactly('Fixture Person')),
        check('Employer Name', isFixtureValue),
        check('Occupation', isFixtureValue),
        check('Occupation Other', isFixtureValue),
      ],
      onEvery: () => [
        check('Source Address', fixturePlace),
        check('Guarantor Name', isFixtureValue),
        check('Guarantor Address', fixturePlace),
        check('Transaction Description', exactly('')),
        check('Transaction ID', transactionId),
      ],
    }),
  ],
  [
    /^az\/income-\d+\.csv$/,
    () => ({
      rows: csvTable,
      required: ['TransactionName', 'TransactionType', 'Occupation', 'Employer'],
      isIndividual: (row) =>
        AZ_INDIVIDUAL.test(typeof row.TransactionType === 'string' ? row.TransactionType : ''),
      onIndividual: () => [check('TransactionName', exactly('Fixture Person'))],
      onEvery: () =>
        ['Occupation', 'Employer', 'City', 'State', 'ZipCode'].map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^ks\/contributions-\d{4}\.html$/,
    () => ({
      rows: ksTable,
      required: ['Contributor', 'Address', 'City', 'Zip', 'Occupation'],
      isIndividual: () => true,
      onIndividual: () => [check('Contributor', exactly('Fixture Person'))],
      onEvery: () => [
        ...['Address', 'Address2', 'City', 'State', 'Zip', 'Occupation', 'Industry'].map((c) =>
          check(c, isFixtureValue),
        ),
        check(
          'InKindDescription',
          (value) =>
            isFixtureValue(value) || (typeof value === 'string' && value.startsWith('Fixture')),
        ),
      ],
    }),
  ],
  [
    /^ky\/export-[^/]*\.csv$/,
    () => ({
      rows: csvTable,
      required: ['Contribution Type', 'Contributor Last Name', 'Contributor First Name'],
      isIndividual: (row) =>
        KY_INDIVIDUAL.includes(
          typeof row['Contribution Type'] === 'string' ? row['Contribution Type'] : '',
        ),
      onIndividual: () => [
        check('Contributor Last Name', exactly('Person')),
        check('Contributor First Name', exactly('Fixture')),
      ],
      onEvery: () => [
        check('Contributor Last Name', exactly('Person', '')),
        check('Contributor First Name', exactly('Fixture', '')),
        ...KY_CONTACT.map((c) => check(c, isFixtureValue)),
        check(
          'In kind Description',
          (value) =>
            isFixtureValue(value) || (typeof value === 'string' && value.startsWith('Fixture')),
        ),
      ],
    }),
  ],
  [
    /^nd\/contributions-\d{4}\.csv$/,
    () => ({
      rows: csvTable,
      required: ['ContributorPayeeType', 'ContributorPayeeName', 'ContributorAddress'],
      isIndividual: (row) =>
        ND_INDIVIDUAL.includes(
          typeof row.ContributorPayeeType === 'string' ? row.ContributorPayeeType : '',
        ),
      onIndividual: () => [
        check('ContributorPayeeName', exactly('Person, Fixture', 'Fixture Candidate Committee')),
      ],
      onEvery: () => [
        check('ContributorAddress', (value) => fixturePlace(value) || value === ND_ADDRESS),
        check('EmployerName', isFixtureValue),
      ],
    }),
  ],
  [
    /^ut\/report-year\.csv$/,
    () => ({
      rows: csvTable,
      required: ['NAME', 'TRAN_ID'],
      // The file has no contributor class: every contributor's or payee's name is redacted.
      isIndividual: () => true,
      onIndividual: () => [check('NAME', exactly('Fixture Person'))],
      onEvery: () => [
        ...UT_CONTACT.map((c) => check(c, fixturePlace)),
        check('PURPOSE', exactly('')),
        check('INKIND_COMMENTS', exactly('')),
        check('TRAN_ID', transactionId),
      ],
    }),
  ],
  [
    /^vt\/contributions\.csv$/,
    () => ({
      rows: csvTable,
      required: [
        'Contributor Type',
        'Contributor Last Name',
        'Contributor First Name',
        'Transaction Id',
      ],
      isIndividual: (row) =>
        VT_INDIVIDUAL.includes(
          typeof row['Contributor Type'] === 'string' ? row['Contributor Type'] : '',
        ),
      onIndividual: () => [
        check('Contributor Last Name', exactly('Person')),
        check('Contributor First Name', exactly('Fixture', '')),
      ],
      onEvery: () => [
        ...VT_CONTACT.map((c) => check(c, fixturePlace)),
        check('Goods Donated/ Service Donated', exactly('')),
        check('Transaction Comments', exactly('')),
        check('Transaction Id', transactionId),
      ],
    }),
  ],
  [
    /^wi\/transactions\.csv$/,
    (columns) => {
      const name = columns.find((c) => c.startsWith('Contributor Name')) ?? 'Contributor Name';
      const entity =
        columns.find((c) => c.startsWith('Contributor Entity ID')) ?? 'Contributor Entity ID';
      return {
        rows: csvTable,
        required: ['Contributor Entity Type', 'Contributor Occupation', 'ID'],
        isIndividual: (row) => row['Contributor Entity Type'] === 'Individual',
        onIndividual: () => [
          check(name, exactly('Fixture Person')),
          check(entity, exactly('0', '')),
        ],
        onEvery: (all) => [
          ...WI_PARTIES.flatMap((party) => WI_PLACE.map((part) => `${party} ${part}`))
            .filter((c) => all.includes(c))
            .map((c) => check(c, fixturePlace)),
          check('Contributor Occupation', isFixtureValue),
          check('Comment', exactly('')),
          check('ID', exactly('')),
        ],
      };
    },
  ],
  [
    /^wi\/committees\.csv$/,
    () => ({
      rows: csvTable,
      required: ['Registrant Address', 'Registrant Email', 'Registrant Phone'],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: () => [
        check(
          'Registrant Address',
          (value) =>
            isFixtureValue(value) ||
            (typeof value === 'string' &&
              /^123 Fixture St Fixture City, [A-Z]{2} 00000$/.test(value)),
        ),
        check('Registrant Email', exactly('')),
        check('Registrant Phone', exactly('')),
      ],
    }),
  ],
  [
    /^wy\/export\.txt$/,
    () => ({
      rows: csvTable,
      required: ['Contributor Name', 'City State Zip'],
      // Every contributor's name is redacted, organisations' too.
      isIndividual: () => true,
      onIndividual: () => [check('Contributor Name', exactly('FIXTURE CONTRIBUTOR'))],
      onEvery: () => [
        check(
          'City State Zip',
          (value) => typeof value === 'string' && /^FIXTURE CITY, [A-Z]{2} 00000$/.test(value),
        ),
      ],
    }),
  ],
  [
    /^wa\/local-filers\.json$/,
    () => ({
      rows: jsonTable,
      required: ['filer_name', 'filer_id'],
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: () => [
        check('filer_name', exactly('Fixture Person')),
        check('filer_id', exactly('Fixture')),
      ],
    }),
  ],
  [
    /^ny-nyc\/contributions-\d{4}\.csv$/,
    () => ({
      rows: csvTable,
      required: ['C_CODE', 'NAME', 'REFNO', ...NYC_CONTACT],
      isIndividual: (row) =>
        NYC_INDIVIDUAL.includes(typeof row.C_CODE === 'string' ? row.C_CODE : ''),
      onIndividual: () => [check('NAME', exactly('Fixture Person'))],
      onEvery: (columns) => [
        ...NYC_CONTACT.map((c) => check(c, isFixtureValue)),
        // Every intermediary column but the intermediary's class code.
        ...columns
          .filter((c) => c.startsWith('INT') && c !== 'INT_C_CODE')
          .map((c) => check(c, isFixtureValue)),
        check('REFNO', transactionId),
      ],
    }),
  ],
  [
    /^ca-lac\/sums\.json$/,
    () => ({
      rows: jsonTable,
      required: ['cmt_id', 'amount_sum'],
      // Sums by committee and schedule: no row names a contributor.
      isIndividual: () => false,
      onIndividual: () => [],
      onEvery: (columns) =>
        columns
          .filter((c) => /^con_(?!amount|date)|name|addr|city|zip|employ|occup/.test(c))
          .map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^ca-sf\/sums\.json$/,
    () => ({
      rows: jsonTable,
      required: ['entity_code', 'transaction_employer', 'transaction_occupation'],
      isIndividual: (row) => row.entity_code === 'IND',
      onIndividual: () => [],
      onEvery: (columns) =>
        columns.filter((c) => SF_CONTACT.test(c)).map((c) => check(c, sfNumbered)),
    }),
  ],
  [
    /^ca-sf\/named\.json$/,
    () => ({
      rows: jsonTable,
      required: ['entity_code', 'transaction_last_name'],
      // Named rows are the committees' and organisations' only; a person's row holds fixture text.
      isIndividual: (row) =>
        row.entity_code === 'IND' || (isRecord(row) && 'transaction_first_name' in row),
      onIndividual: () => [check('transaction_last_name', exactly('Fixture Person'))],
      onEvery: (columns) =>
        columns
          .filter((c) => SF_CONTACT.test(c) && c !== 'transaction_last_name')
          .map((c) => check(c, isFixtureValue)),
    }),
  ],
  [
    /^dc\/contributions\.json$/,
    () => ({
      rows: arcgisTable,
      required: ['CONTRIBUTORTYPE', 'CONTRIBUTORNAME', 'EMPLOYER'],
      isIndividual: (row) =>
        row.CONTRIBUTORTYPE === null ||
        DC_INDIVIDUAL.includes(
          typeof row.CONTRIBUTORTYPE === 'string' ? row.CONTRIBUTORTYPE.trim() : '',
        ),
      onIndividual: () => [check('CONTRIBUTORNAME', exactly('Fixture Person'))],
      onEvery: (columns) => [
        check('EMPLOYER', isFixtureValue),
        ...columns
          .filter((c) => /ADDRESS|CITY|ZIP|WARD|LATITUDE|LONGITUDE|^X$|^Y$/.test(c))
          .map((c) => check(c, isFixtureValue)),
      ],
    }),
  ],
];

/** The table row of a state fixture, by its path below the state root with `zz-` removed. */
function tableRuleFor(state: string): ((columns: readonly string[]) => TableRule) | null {
  return TABLE.find(([pattern]) => pattern.test(state))?.[1] ?? null;
}

/** The rule 5 findings of one state fixture's text; each names the row and column, never the value. */
function rowFindings(name: string, state: string, text: string): string[] {
  const make = tableRuleFor(state);
  if (make === null) return [];
  const first = make([]);
  const { columns, rows } = first.rows(text);
  const rule = make(columns);
  const findings: string[] = [];
  for (const column of rule.required) {
    if (!columns.includes(column)) findings.push(`${name}: rule 5: no column ${column}`);
  }
  if (findings.length > 0) return findings;
  const every = rule.onEvery(columns);
  const individual = rule.onIndividual(columns);
  rows.forEach((row, i) => {
    const checks = rule.isIndividual(row) ? [...individual, ...every] : every;
    for (const [column, allowed] of checks) {
      if (!allowed(row[column])) {
        findings.push(
          `${name}: rule 5: row ${String(i + 1)} column ${column} is not a fixture value`,
        );
      }
    }
  });
  return findings;
}

// The house-lda and lobbying XML: no personal element, or in a made-up file only fixture text.
const PERSONAL_ELEMENT =
  /lobbyist|contact|phone|email|address|street|city|zip|employer|occupation/i;

function xmlFindings(name: string, text: string, madeUp: boolean): string[] {
  const findings: string[] = [];
  for (const match of text.matchAll(/<([A-Za-z_][\w.-]*:)?([A-Za-z_][\w.-]*)(\s[^>]*)?>/g)) {
    const local = match[2] ?? '';
    if (!PERSONAL_ELEMENT.test(local)) continue;
    if (!madeUp) {
      findings.push(`${name}: rule 5: element ${local}`);
      continue;
    }
    const rest = text.slice(match.index + match[0].length);
    const leaf = /^([^<]*)<\//.exec(rest);
    if (leaf === null) continue;
    const value = (leaf[1] ?? '').trim();
    if (!FIXTURE_VALUES.has(value) && !value.startsWith('Fixture')) {
      findings.push(`${name}: rule 5: element ${local} is not a fixture value`);
    }
  }
  return findings;
}

function rule5Findings(path: string): string[] {
  const name = label(path);
  const text = readFileSync(path, 'utf8');
  const state = stateName(path);
  if (state !== null) return inFake(path) ? [] : rowFindings(name, state, text);
  return path.endsWith('.xml') ? xmlFindings(name, text, isMadeUp(path)) : [];
}

const RULE5_FILES = DATA_FILES.filter((path) => {
  const state = stateName(path);
  return state === null ? path.endsWith('.xml') : !inFake(path) && tableRuleFor(state) !== null;
});

// ---------------------------------------------------------------------------------------------

describe('state and LD-203 fixtures', () => {
  it('the roots hold data files', () => {
    expect(DATA_FILES.length).toBeGreaterThan(0);
    expect(RULE3_FILES.length).toBeGreaterThan(0);
    expect(RULE5_FILES.length).toBeGreaterThan(0);
  });

  describe('rule 1: every data file has its sidecar of url, fetchedAt, sha256 and contentType, with originalSha256 and transformations together or not at all; a zz- file has none', () => {
    for (const path of DATA_FILES) {
      it(label(path), () => {
        expect(sidecarFindings(path)).toEqual([]);
      });
    }
  });

  describe('rule 2: a cut or redacted copy records a 64-character original hash and 1 to 10 transformations', () => {
    for (const path of DATA_FILES) {
      it(label(path), () => {
        expect(redactionFindings(path)).toEqual([]);
      });
    }
  });

  describe('rule 3: a file that can name individuals is made up or a redacted (LD-203 and LD-2: cut) copy', () => {
    for (const path of RULE3_FILES) {
      it(label(path), () => {
        expect(individualsFindings(path)).toEqual([]);
      });
    }
  });

  describe('rule 4: every street address, email and phone pattern is a fixture value or an identifier', () => {
    for (const path of DATA_FILES) {
      it(label(path), () => {
        expect(patternFindings(label(path), readFileSync(path, 'utf8'), formatOf(path))).toEqual(
          [],
        );
      });
    }
  });

  describe('rule 5: individual rows and contact columns hold fixture values', () => {
    for (const path of RULE5_FILES) {
      it(label(path), () => {
        expect(rule5Findings(path)).toEqual([]);
      });
    }
  });
});

describe('the checker', () => {
  const dirs: string[] = [];
  afterAll(() => {
    for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  });

  it('the test finds a planted address', () => {
    const folder = join(STATE_ROOT, 'la');
    const source = ['contributions.csv', 'zz-contributions.csv']
      .map((file) => join(folder, file))
      .find((path) => existsSync(path));
    expect(source).toBeDefined();
    if (source === undefined) return;
    const dir = mkdtempSync(join(tmpdir(), 'redaction-planted-'));
    dirs.push(dir);
    const copy = join(dir, 'contributions.csv');
    copyFileSync(source, copy);
    const text = readFileSync(copy, 'utf8');
    expect(patternFindings('copy', text, 'csv')).toEqual([]);
    expect(rowFindings('copy', 'la/contributions.csv', text)).toEqual([]);

    const records = csvRecords(text);
    const header = records[0] ?? [];
    const nameAt = header.indexOf('ContributorName');
    const typeAt = header.indexOf('ContributorTypeCode');
    const addressAt = header.indexOf('ContributorAddr1');
    const row = records.findIndex((record, i) => i > 0 && record[typeAt] === 'IND');
    expect(row).toBeGreaterThan(0);
    const planted = records.map((record, i) =>
      i === row
        ? record.map((value, j) =>
            j === nameAt ? 'Real Name' : j === addressAt ? '12 Main St' : value,
          )
        : record,
    );
    const quote = (value: string) =>
      /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
    writeFileSync(copy, `${planted.map((record) => record.map(quote).join(',')).join('\n')}\n`);
    const leaked = readFileSync(copy, 'utf8');

    const patterns = patternFindings('copy', leaked, 'csv');
    const rows = rowFindings('copy', 'la/contributions.csv', leaked);
    expect(patterns.some((finding) => finding.includes('rule 4: STREET_ADDRESS'))).toBe(true);
    expect(rows.some((finding) => finding.includes('column ContributorName'))).toBe(true);
    expect(rows.some((finding) => finding.includes('column ContributorAddr1'))).toBe(true);
    for (const finding of [...patterns, ...rows]) {
      expect(finding).not.toContain('Real Name');
      expect(finding).not.toContain('12 Main St');
    }
  });

  it('the test finds a planted name and employer in a tab-separated file', () => {
    const source = join(STATE_ROOT, 'ca', 'RCPT_CD.TSV');
    expect(existsSync(source)).toBe(true);
    const text = readFileSync(source, 'utf8');
    expect(rowFindings('copy', 'ca/RCPT_CD.TSV', text)).toEqual([]);
    const lines = text.split('\n');
    const header = (lines[0] ?? '').split('\t');
    const nameAt = header.indexOf('CTRIB_NAML');
    const employerAt = header.indexOf('CTRIB_EMP');
    const typeAt = header.indexOf('ENTITY_CD');
    const row = lines.findIndex((line, i) => i > 0 && line.split('\t')[typeAt] === 'IND');
    expect(row).toBeGreaterThan(0);
    const leaked = lines
      .map((line, i) =>
        i === row
          ? line
              .split('\t')
              .map((value, j) =>
                j === nameAt ? 'Realname' : j === employerAt ? 'Real Employer' : value,
              )
              .join('\t')
          : line,
      )
      .join('\n');
    const rows = rowFindings('copy', 'ca/RCPT_CD.TSV', leaked);
    expect(rows.some((finding) => finding.includes('column CTRIB_NAML'))).toBe(true);
    expect(rows.some((finding) => finding.includes('column CTRIB_EMP'))).toBe(true);
    for (const finding of rows) {
      expect(finding).not.toContain('Realname');
      expect(finding).not.toContain('Real Employer');
    }
  });

  it("the test finds a planted name and street in a local scope's export", () => {
    const source = join(STATE_ROOT, 'ny-nyc', 'contributions-2025.csv');
    expect(existsSync(source)).toBe(true);
    const text = readFileSync(source, 'utf8');
    expect(rowFindings('copy', 'ny-nyc/contributions-2025.csv', text)).toEqual([]);
    const records = csvRecords(text);
    const header = records[0] ?? [];
    const codeAt = header.indexOf('C_CODE');
    const nameAt = header.indexOf('NAME');
    const streetAt = header.indexOf('STRNAME');
    const row = records.findIndex((record, i) => i > 0 && record[codeAt] === 'IND');
    expect(row).toBeGreaterThan(0);
    const quote = (value: string) =>
      /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
    const leaked = `${records
      .map((record, i) =>
        i === row
          ? record.map((value, j) =>
              j === nameAt ? 'Real Name' : j === streetAt ? 'Main Street' : value,
            )
          : record,
      )
      .map((record) => record.map(quote).join(','))
      .join('\n')}\n`;
    const rows = rowFindings('copy', 'ny-nyc/contributions-2025.csv', leaked);
    expect(rows.some((finding) => finding.includes('column NAME'))).toBe(true);
    expect(rows.some((finding) => finding.includes('column STRNAME'))).toBe(true);
    for (const finding of rows) {
      expect(finding).not.toContain('Real Name');
      expect(finding).not.toContain('Main Street');
    }
  });

  it("the test finds a planted contributor name in the District's ArcGIS answer", () => {
    const source = join(STATE_ROOT, 'dc', 'contributions.json');
    expect(existsSync(source)).toBe(true);
    const text = readFileSync(source, 'utf8');
    expect(rowFindings('copy', 'dc/contributions.json', text)).toEqual([]);
    const value = JSON.parse(text) as { features: { attributes: Record<string, unknown> }[] };
    const feature = value.features.find(
      (candidate) => candidate.attributes.CONTRIBUTORTYPE === 'Individual',
    );
    expect(feature).toBeDefined();
    if (feature === undefined) return;
    feature.attributes.CONTRIBUTORNAME = 'Real Name';
    feature.attributes.EMPLOYER = 'Real Employer';
    const rows = rowFindings('copy', 'dc/contributions.json', JSON.stringify(value));
    expect(rows.some((finding) => finding.includes('column CONTRIBUTORNAME'))).toBe(true);
    expect(rows.some((finding) => finding.includes('column EMPLOYER'))).toBe(true);
    for (const finding of rows) {
      expect(finding).not.toContain('Real Name');
      expect(finding).not.toContain('Real Employer');
    }
  });

  it("the test finds a planted name and street in a new state's export", () => {
    const source = join(STATE_ROOT, 'vt', 'contributions.csv');
    expect(existsSync(source)).toBe(true);
    const text = readFileSync(source, 'utf8');
    expect(rowFindings('copy', 'vt/contributions.csv', text)).toEqual([]);
    const records = csvRecords(text);
    const header = records[0] ?? [];
    const typeAt = header.indexOf('Contributor Type');
    const lastAt = header.indexOf('Contributor Last Name');
    const streetAt = header.indexOf('Contributor Address Line 1');
    const row = records.findIndex((record, i) => i > 0 && record[typeAt] === 'Individual');
    expect(row).toBeGreaterThan(0);
    const quote = (value: string) =>
      /[",\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;
    const leaked = `${records
      .map((record, i) =>
        i === row
          ? record.map((value, j) =>
              j === lastAt ? 'Realname' : j === streetAt ? '12 Main St' : value,
            )
          : record,
      )
      .map((record) => record.map(quote).join(','))
      .join('\n')}\n`;
    const rows = rowFindings('copy', 'vt/contributions.csv', leaked);
    expect(rows.some((finding) => finding.includes('column Contributor Last Name'))).toBe(true);
    expect(rows.some((finding) => finding.includes('column Contributor Address Line 1'))).toBe(
      true,
    );
    for (const finding of rows) {
      expect(finding).not.toContain('Realname');
      expect(finding).not.toContain('12 Main St');
    }
  });
});
