import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { PipelineEnv } from '../env.ts';
import { loadSources } from '../lib/data-files.ts';
import { TestClock, makeFetcher, quietLogger } from '../lib/fetch/test-fakes.ts';
import { createRunContext } from '../lib/runner.ts';
import { storedZip } from '../lib/zip.fixtures.ts';
import { readSavedSample } from '../testing/saved-sample.ts';
import {
  HouseFdIndexChangedError,
  houseFdDocumentUrl,
  houseFdYears,
  houseFdZipUrl,
  parseHouseFdIndex,
  readHouseFd,
} from './house-fd.ts';
import type { HouseFdFiling } from './house-fd.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__', 'house-fd');
const FILING_KEYS = [
  'docId',
  'documentUrl',
  'filedOn',
  'filingType',
  'firstName',
  'lastName',
  'stateDistrict',
  'suffix',
  'year',
];

async function excerpt(): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, '2025FD.excerpt.xml'));
  return Buffer.from(bytes).toString('utf8');
}

async function madeUp(): Promise<string> {
  return readFile(join(FIXTURES, 'zz-house-fd-index.xml'), 'utf8');
}

function member(fields: Readonly<Record<string, string>>): string {
  const base: Record<string, string> = {
    Prefix: '',
    Last: 'Member 9',
    First: 'Fixture',
    Suffix: '',
    FilingType: 'O',
    StateDst: 'ZZ09',
    Year: '2025',
    FilingDate: '5/15/2026',
    DocID: '10000009',
    ...fields,
  };
  const inner = Object.entries(base)
    .map(([name, value]) => (value === '' ? `<${name} />` : `<${name}>${value}</${name}>`))
    .join('');
  return `<Member>${inner}</Member>`;
}

function index(...rows: string[]): string {
  return `<?xml version="1.0" encoding="utf-8"?><FinancialDisclosure>${rows.join('')}</FinancialDisclosure>`;
}

function changedCode(run: () => unknown): string | null {
  try {
    run();
  } catch (error) {
    return error instanceof HouseFdIndexChangedError ? error.code : 'other';
  }
  return null;
}

describe('parseHouseFdIndex', () => {
  it('the index parses into filings with document links', async () => {
    const filings = parseHouseFdIndex(await excerpt(), 2025);
    expect(filings).toHaveLength(9);
    expect(filings.every((filing) => filing.year === 2025)).toBe(true);
    const ptr = filings.find((filing) => filing.docId === '20026590');
    expect(ptr).toEqual({
      docId: '20026590',
      year: 2025,
      filingType: 'P',
      filedOn: '2025-01-17',
      stateDistrict: 'CA11',
      lastName: 'Pelosi',
      firstName: 'Nancy',
      suffix: null,
      documentUrl: 'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2025/20026590.pdf',
    });
    const annual = filings.find((filing) => filing.docId === '10076550');
    expect(annual?.filingType).toBe('O');
    expect(annual?.filedOn).toBe('2026-05-15');
    expect(annual?.firstName).toBe('Hakeem S.');
    expect(annual?.documentUrl).toBe(
      'https://disclosures-clerk.house.gov/public_disc/financial-pdfs/2025/10076550.pdf',
    );
    const candidate = filings.find((filing) => filing.filingType === 'C');
    expect(candidate).toMatchObject({
      stateDistrict: 'FL03',
      suffix: 'Jr.',
      filedOn: '2025-11-12',
    });
    expect(filings.map((filing) => filing.filingType).sort()).toEqual([
      'A',
      'C',
      'O',
      'O',
      'O',
      'P',
      'P',
      'P',
      'X',
    ]);
    for (const filing of filings) {
      expect(filing.documentUrl).toMatch(
        /^https:\/\/disclosures-clerk\.house\.gov\/public_disc\/(ptr|financial)-pdfs\/2025\/\d+\.pdf$/,
      );
    }
  });

  it('keeps the made-up edge cases as filed', async () => {
    const filings = parseHouseFdIndex(await madeUp(), 2025);
    // The row listed twice with the same facts is kept once.
    expect(filings.map((filing) => filing.docId)).toEqual([
      '20000001',
      '10000002',
      '8000003',
      '30000004',
    ]);
    const [, padded, empty, leap] = filings;
    expect(padded).toMatchObject({ lastName: 'Member 2', firstName: 'Fixture  Q.', suffix: 'Jr.' });
    expect(padded?.filedOn).toBe('2025-12-31');
    expect(empty).toMatchObject({
      lastName: 'Member 3 & Co',
      stateDistrict: null,
      filedOn: null,
      suffix: null,
    });
    expect(leap).toMatchObject({ stateDistrict: 'ZZATL', filedOn: '2024-02-29' });
  });

  it('an empty index has no filings', () => {
    expect(parseHouseFdIndex('<?xml version="1.0"?><FinancialDisclosure />', 2026)).toEqual([]);
    expect(parseHouseFdIndex(index(), 2026)).toEqual([]);
    expect(parseHouseFdIndex(index(member({})), 2026)).toHaveLength(1);
  });

  it('an unknown element layout fails with house_fd_index_changed', () => {
    expect(changedCode(() => parseHouseFdIndex(index(member({ Office: 'x' })), 2025))).toBe(
      'house_fd_index_changed',
    );
    const renamed = index(member({})).replace(/StateDst/g, 'StateDistrict');
    expect(changedCode(() => parseHouseFdIndex(renamed, 2025))).toBe('house_fd_index_changed');
    const missing = index(member({})).replace('<DocID>10000009</DocID>', '');
    expect(changedCode(() => parseHouseFdIndex(missing, 2025))).toBe('house_fd_index_changed');
    expect(
      changedCode(() => parseHouseFdIndex('<Disclosures><Member /></Disclosures>', 2025)),
    ).toBe('house_fd_index_changed');
    expect(
      changedCode(() =>
        parseHouseFdIndex(index(member({})).replace('<Member>', '<Member id="1">'), 2025),
      ),
    ).toBe('house_fd_index_changed');
    expect(
      changedCode(() => parseHouseFdIndex(index(member({}), '<Summary>1</Summary>'), 2025)),
    ).toBe('house_fd_index_changed');
  });

  it('a value out of its shape fails with house_fd_index_changed', () => {
    for (const fields of [
      { DocID: 'A123' },
      { FilingType: 'Annual' },
      { FilingDate: '2025-05-15' },
      { FilingDate: '2/30/2025' },
      { Year: 'FY25' },
    ]) {
      expect(changedCode(() => parseHouseFdIndex(index(member(fields)), 2025))).toBe(
        'house_fd_index_changed',
      );
    }
  });

  it('no output holds an address or a field beyond the type', async () => {
    const withExtra = index(member({ Prefix: 'Hon.' }), member({ DocID: '10000010' })).replace(
      '<DocID>10000010</DocID>',
      '<DocID>10000010</DocID><Address>1 Fixture St</Address>',
    );
    expect(changedCode(() => parseHouseFdIndex(withExtra, 2025))).toBe('house_fd_index_changed');
    const filings: HouseFdFiling[] = [
      ...parseHouseFdIndex(await excerpt(), 2025),
      ...parseHouseFdIndex(await madeUp(), 2025),
    ];
    for (const filing of filings) {
      expect(Object.keys(filing).sort()).toEqual(FILING_KEYS);
    }
    const text = JSON.stringify(filings);
    // The honorific prefix is read past and never kept.
    expect(text).not.toContain('Hon.');
    expect(text).not.toContain('Mr.');
    expect(text).not.toContain('Prefix');
  });
});

describe('houseFdDocumentUrl', () => {
  it('a periodic transaction report links to the transaction-report path', () => {
    expect(houseFdDocumentUrl(2025, '20026590', 'P')).toBe(
      'https://disclosures-clerk.house.gov/public_disc/ptr-pdfs/2025/20026590.pdf',
    );
    for (const code of ['O', 'A', 'C', 'X', 'W', 'D']) {
      expect(houseFdDocumentUrl(2024, '10000001', code)).toBe(
        'https://disclosures-clerk.house.gov/public_disc/financial-pdfs/2024/10000001.pdf',
      );
    }
  });

  it('refuses an id or a year that would not make a path', () => {
    expect(() => houseFdDocumentUrl(2025, '../1', 'P')).toThrow(RangeError);
    expect(() => houseFdDocumentUrl(25, '1', 'P')).toThrow(RangeError);
  });
});

describe('years and the source entry', () => {
  it('reads every year from 2018 to the current one', () => {
    expect(houseFdYears('2026-12-09')).toEqual([
      2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026,
    ]);
    expect(houseFdYears('2030-01-02')).toHaveLength(13);
    expect(houseFdYears('2030-01-02')[0]).toBe(2018);
  });

  it('the zip URL is the url_template of the source entry', async () => {
    const entry = (await loadSources()).find((source) => source.id === 'house-fd');
    expect(entry).toBeDefined();
    expect(entry?.url_template?.replace('{yyyy}', '2025')).toBe(houseFdZipUrl(2025));
  });
});

const ENV: PipelineEnv = {
  DATA_BUCKET: 'fixture',
  DATA_ENDPOINT: 'http://localhost:8333',
  DATA_REGION: 'us-east-1',
  DATA_ACCESS_KEY_ID: 'fixture',
  DATA_SECRET_ACCESS_KEY: 'fixture',
  S3_FORCE_PATH_STYLE: true,
  LOG_LEVEL: 'error',
  PIPELINE_RUN_ID: 'house-fd-unit',
  FEC_API_KEY: null,
  PIPELINE_SCRATCH_URL: null,
  ANTHROPIC_API_KEY: null,
  AI_BUDGET_USD: null,
  AI_LABELS_BUDGET_USD: null,
  isCi: false,
};

describe('readHouseFd', () => {
  it('leaves out a document id two years list with different facts, and never asks for a PDF', async () => {
    const now = '2026-12-09T12:00:00.000Z';
    const zips: Record<string, Buffer> = {
      '/public_disc/financial-pdfs/2024FD.zip': storedZip([
        { name: '2024FD.xml', data: Buffer.from(index(member({ DocID: '10000009' }))) },
      ]),
      '/public_disc/financial-pdfs/2025FD.zip': storedZip([
        { name: '2025FD.txt', data: Buffer.from('not read\n') },
        {
          name: '2025FD.xml',
          data: Buffer.from(index(member({ DocID: '10000009' }), member({ DocID: '10000011' }))),
        },
      ]),
    };
    const made = await makeFetcher({
      clock: new TestClock(now),
      handler: (_req, url) => {
        const body = zips[url.pathname];
        return body === undefined
          ? { status: 404, body: 'not found' }
          : { status: 200, headers: { 'content-type': 'application/zip' }, body };
      },
    });
    const ctx = createRunContext({
      env: ENV,
      now: new Date(now),
      bucket: made.bucket,
      fetcher: made.fetcher,
      log: quietLogger(),
    });
    const read = await readHouseFd(ctx, [2025, 2024]);
    expect(read.filings.map((filing) => filing.docId)).toEqual(['10000011']);
    expect(read.faults).toEqual(['house_fd_doc_conflict:10000009']);
    expect(read.editions).toEqual({ 2024: '2026-12-09', 2025: '2026-12-09' });
    expect(read.changed).toBe(true);
    const asked = made.transport.pages().map((req) => req.path);
    expect(asked.sort()).toEqual(Object.keys(zips).sort());
    expect(asked.some((path) => path.endsWith('.pdf'))).toBe(false);
  });
});
