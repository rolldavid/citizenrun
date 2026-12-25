import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { bucketKeys } from '../lib/bucket.ts';
import type { FetchRequest, FetchResult, Fetcher } from '../lib/fetch/types.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import { fakeFetcher, fixtureContext } from './__fixtures__/zz-fake-fetcher.ts';
import {
  CALIFORNIA_LAW_CODES,
  californiaCodeZipCandidateUrls,
  extractCaliforniaLawText,
  groundCaliforniaCodeItems,
  groundCaliforniaCodeItemsFromZip,
  isCaliforniaArchiveUrl,
  isCaliforniaCodeUrl,
  lookupCaliforniaSectionsFromZip,
  normalizeCaliforniaArticle,
  normalizeCaliforniaSectionNum,
  parseCaliforniaCitations,
  parseCaliforniaCodeUrl,
  parseCodesTable,
  parseLawSectionRow,
} from './ca-code-zip.ts';
import { groundCited } from './ground.ts';
import type { GroundItem, PreviousMarks } from './ground.ts';

const NOW = new Date('2026-12-20T18:00:00.000Z');
const tempDirs: string[] = [];

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir !== undefined) {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

/** Computes standard CRC-32 (IEEE 802.3) for building valid ZIP fixtures in tests. */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc & 1) === 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Builds a valid ZIP archive buffer from `{ name: content }` entries (deflate compressed). */
function buildZipBuffer(files: Readonly<Record<string, string | Buffer>>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = typeof content === 'string' ? Buffer.from(content, 'utf8') : content;
    const compressed = deflateRawSync(rawBuf);
    const checksum = crc32(rawBuf);

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(8, 8);
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(checksum, 14);
    localHeader.writeUInt32LE(compressed.length, 18);
    localHeader.writeUInt32LE(rawBuf.length, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(8, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(checksum, 16);
    centralHeader.writeUInt32LE(compressed.length, 20);
    centralHeader.writeUInt32LE(rawBuf.length, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    localParts.push(localHeader, nameBuf, compressed);
    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  const count = Object.keys(files).length;
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function datRow(fields: readonly (string | null)[]): string {
  return fields.map((v) => (v === null ? 'NULL' : `\`${v}\``)).join('\t');
}

function lawSectionLine(opts: {
  id: string;
  lawCode: string;
  sectionNum: string;
  article?: string | null;
  history?: string | null;
  contentXml: string;
  activeFlag?: string;
  effectiveDate?: string;
}): string {
  return datRow([
    opts.id,
    opts.lawCode,
    opts.sectionNum,
    null,
    null,
    null,
    opts.effectiveDate ?? '2025-01-01 00:00:00',
    `${opts.id}-v1`,
    null,
    null,
    null,
    null,
    opts.article ?? null,
    opts.history ?? null,
    opts.contentXml,
    opts.activeFlag ?? 'Y',
    'pubinfo',
    '2025-01-01 00:00:00',
  ]);
}

const CODES_TBL_FIXTURE = [
  datRow(['CONS', 'California Constitution - CONS']),
  datRow(['GOV', 'Government Code - GOV']),
  datRow(['ELEC', 'Elections Code - ELEC']),
  datRow(['EDC', 'Education Code - EDC']),
  datRow(['CCP', 'Code of Civil Procedure - CCP']),
].join('\n');

const CONS_V_2_XML =
  '<?xml version="1.0" encoding="UTF-8"?><caml:Content xmlns:caml="http://lc.ca.gov/legalservices/schemas/caml.1#"><caml:P>The Governor shall be elected every fourth year at the same time and places as members of the Assembly and hold office from the Monday after January 1 following the election until a successor qualifies. The Governor shall be an elector who has been a citizen of the United States and a resident of this State for 5 years immediately preceding the Governor&#x2019;s election. The Governor may not hold other public office. No Governor may serve more than 2 terms.</caml:P></caml:Content>';

const CONS_XII_1_XML = `<caml:Content xmlns:caml="http://lc.ca.gov/legalservices/schemas/caml.1#"><caml:P>The Public Utilities Commission consists of 5 members appointed by the Governor and approved by the Senate, a majority of the membership concurring, for staggered 6-year terms.</caml:P></caml:Content>`;

const GOV_25000_XML = `<caml:Content xmlns:caml="http://lc.ca.gov/legalservices/schemas/caml.1#"><caml:P>(a) Each county shall have a board of supervisors consisting of five members. Not more than three members shall be elected at the same general election. Thereafter the term of office of each member shall be four years.</caml:P></caml:Content>`;

const ELEC_201_LOB_XML = `<caml:Content xmlns:caml="http://lc.ca.gov/legalservices/schemas/caml.1#"><caml:P>Unless otherwise specifically provided, no person is eligible to be elected or appointed to an elective office unless that person is a registered voter and otherwise qualified to vote for that office at the time that nomination papers are issued to the person or at the time of the appointment of the person.</caml:P></caml:Content>`;

const GOV_27000_1_V1_XML = `<caml:Content xmlns:caml="http://lc.ca.gov/legalservices/schemas/caml.1#"><caml:P>Subject to Section 53607, the board of supervisors may, by ordinance, delegate to the county treasurer the authority to invest or reinvest the funds of the county.</caml:P></caml:Content>`;

const GOV_27000_1_INACTIVE_XML = `<caml:Content xmlns:caml="http://lc.ca.gov/legalservices/schemas/caml.1#"><caml:P>Superseded historical text that should not override the active version.</caml:P></caml:Content>`;

function buildSamplePubinfoZip(): Buffer {
  const lawSectionDat = [
    lawSectionLine({
      id: '1001',
      lawCode: 'CONS',
      sectionNum: 'SEC. 2.',
      article: 'ARTICLE V',
      history: '(Sec. 2 amended Nov. 6, 1990, by Prop. 140.)',
      contentXml: CONS_V_2_XML,
      activeFlag: 'Y',
    }),
    lawSectionLine({
      id: '1002',
      lawCode: 'CONS',
      sectionNum: 'SECTION 1.',
      article: 'XII',
      history: '(Sec. 1 added Nov. 5, 1974.)',
      contentXml: 'LAW_SECTION_TBL_1002.lob',
      activeFlag: 'Y',
    }),
    lawSectionLine({
      id: '2001',
      lawCode: 'GOV',
      sectionNum: '25000.',
      history: '(Amended by Stats. 1994, Ch. 923, Sec. 54.)',
      contentXml: GOV_25000_XML,
      activeFlag: 'Y',
    }),
    lawSectionLine({
      id: '2002',
      lawCode: 'ELEC',
      sectionNum: '201.',
      contentXml: 'LAW_SECTION_TBL_2002.lob',
      activeFlag: 'Y',
    }),
    lawSectionLine({
      id: '2003',
      lawCode: 'GOV',
      sectionNum: '27000.1.',
      contentXml: GOV_27000_1_INACTIVE_XML,
      activeFlag: 'N',
    }),
    lawSectionLine({
      id: '2004',
      lawCode: 'GOV',
      sectionNum: '27000.1.',
      contentXml: GOV_27000_1_V1_XML,
      activeFlag: 'Y',
    }),
  ].join('\n');

  return buildZipBuffer({
    'CODES_TBL.dat': CODES_TBL_FIXTURE,
    'LAW_SECTION_TBL.dat': lawSectionDat,
    'LAW_SECTION_TBL_1002.lob': CONS_XII_1_XML,
    'LAW_SECTION_TBL_2002.lob': ELEC_201_LOB_XML,
  });
}

describe('ca-code-zip URL and table parsing', () => {
  it('covers California Constitution plus all 29 statutory codes', () => {
    expect(CALIFORNIA_LAW_CODES.size).toBe(30);
    expect(CALIFORNIA_LAW_CODES.has('CONS')).toBe(true);
    expect(CALIFORNIA_LAW_CODES.has('GOV')).toBe(true);
    expect(CALIFORNIA_LAW_CODES.has('WIC')).toBe(true);
  });

  it('normalizes section numbers and constitutional article names', () => {
    expect(normalizeCaliforniaSectionNum('25000.')).toBe('25000');
    expect(normalizeCaliforniaSectionNum('27000.1.')).toBe('27000.1');
    expect(normalizeCaliforniaSectionNum('SEC. 2.')).toBe('2');
    expect(normalizeCaliforniaSectionNum('SECTION 1.')).toBe('1');
    expect(normalizeCaliforniaArticle('V')).toBe('V');
    expect(normalizeCaliforniaArticle('ARTICLE V')).toBe('V');
    expect(normalizeCaliforniaArticle('Art. XIII A.')).toBe('XIIIA');
  });

  it('parses California Leginfo section URLs and rejects non-section URLs', () => {
    expect(
      parseCaliforniaCodeUrl(
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=CONS&sectionNum=SEC.%202.&article=V',
      ),
    ).toEqual({ lawCode: 'CONS', sectionNum: '2', article: 'V' });
    expect(
      parseCaliforniaCodeUrl(
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=1020.',
      ),
    ).toEqual({ lawCode: 'GOV', sectionNum: '1020', article: null });
    expect(
      parseCaliforniaCodeUrl(
        'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=CONS&sectionNum=SECTION%201.&article=XII',
      ),
    ).toEqual({ lawCode: 'CONS', sectionNum: '1', article: 'XII' });
    expect(isCaliforniaCodeUrl('https://leginfo.legislature.ca.gov/')).toBe(false);
    expect(isCaliforniaCodeUrl('https://leginfo.legislature.ca.gov/faces/home.xhtml')).toBe(false);
    expect(
      isCaliforniaCodeUrl(
        'https://example.test/codes_displaySection.xhtml?lawCode=GOV&sectionNum=1',
      ),
    ).toBe(false);
  });

  it('resolves current odd-year session ZIP with prior session year fallback', () => {
    expect(californiaCodeZipCandidateUrls(new Date('2026-12-20T00:00:00.000Z'))).toEqual([
      { year: 2025, url: 'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip' },
      { year: 2023, url: 'https://downloads.leginfo.legislature.ca.gov/pubinfo_2023.zip' },
    ]);
    expect(californiaCodeZipCandidateUrls(new Date('2027-01-05T00:00:00.000Z'))).toEqual([
      { year: 2027, url: 'https://downloads.leginfo.legislature.ca.gov/pubinfo_2027.zip' },
      { year: 2025, url: 'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip' },
    ]);
  });

  it('parses CODES_TBL.dat, LAW_SECTION_TBL.dat rows, and CAML XML text', () => {
    const codes = parseCodesTable(CODES_TBL_FIXTURE);
    expect(codes.get('GOV')).toBe('Government Code - GOV');
    expect(codes.get('CONS')).toBe('California Constitution - CONS');

    const row = parseLawSectionRow(
      lawSectionLine({
        id: '1001',
        lawCode: 'CONS',
        sectionNum: 'SEC. 2.',
        article: 'ARTICLE V',
        contentXml: CONS_V_2_XML,
      }),
    );
    expect(row).toMatchObject({
      id: '1001',
      lawCode: 'CONS',
      sectionNum: '2',
      article: 'V',
      activeFlag: 'Y',
    });

    const plain = extractCaliforniaLawText(CONS_V_2_XML, { sectionNum: 'SEC. 2.' });
    expect(plain).toContain('The Governor may not hold other public office.');
    expect(plain).toContain('Governor’s election');
  });
});

describe('ca-code-zip streaming lookup and grounding', () => {
  it('resolves CA Constitution articles and statutory codes from inline XML and .lob entries', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'ca-code-zip-test-'));
    tempDirs.push(dir);
    const zipPath = join(dir, 'pubinfo_2025.zip');
    await writeFile(zipPath, buildSamplePubinfoZip());

    const bucket = createMemoryBucket();
    const items: GroundItem[] = [
      {
        path: 'governor.terms',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=CONS&sectionNum=SEC.%202.&article=V',
          quote: 'No Governor may serve more than 2 terms.',
          citation: 'Cal. Const. art. V, § 2',
        },
      },
      {
        path: 'puc.members',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=CONS&sectionNum=SECTION%201.&article=XII',
          quote:
            'The Public Utilities Commission consists of 5 members appointed by the Governor and approved by the Senate, a majority of the membership concurring, for staggered 6-year terms.',
          citation: 'Cal. Const. art. XII, § 1',
        },
      },
      {
        path: 'county.supervisors',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=25000',
          quote: 'Thereafter the term of office of each member shall be four years.',
          citation: 'Cal. Gov. Code § 25000',
        },
      },
      {
        path: 'elec.eligibility',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=201',
          quote:
            'no person is eligible to be elected or appointed to an elective office unless that person is a registered voter',
          citation: 'Cal. Elec. Code § 201',
        },
      },
      {
        path: 'treasurer.active',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=27000.1',
          quote: 'delegate to the county treasurer the authority to invest or reinvest',
          citation: 'Cal. Gov. Code § 27000.1',
        },
      },
      {
        path: 'treasurer.inactive_quote',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=27000.1',
          quote: 'Superseded historical text that should not override',
          citation: 'Cal. Gov. Code § 27000.1',
        },
      },
      {
        path: 'missing.section',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=999999',
          quote: 'No such section exists.',
          citation: 'Cal. Gov. Code § 999999',
        },
      },
    ];

    const lookup = await lookupCaliforniaSectionsFromZip(zipPath, [
      { lawCode: 'CONS', sectionNum: '2', article: 'V' },
      { lawCode: 'CONS', sectionNum: '1', article: 'XII' },
      { lawCode: 'GOV', sectionNum: '27000.1', article: null },
    ]);
    expect(lookup.get('CONS|2|V')?.length).toBe(1);
    expect(lookup.get('CONS|1|XII')?.length).toBe(1);
    // Prefers active_flg='Y' over inactive 'N' row.
    expect(lookup.get('GOV|27000.1')?.length).toBe(1);
    expect(lookup.get('GOV|27000.1')?.[0]?.row.id).toBe('2004');

    const marks = await groundCaliforniaCodeItemsFromZip(zipPath, items, {
      checkedAt: NOW.toISOString(),
      bucket,
    });
    expect(marks['governor.terms']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks['puc.members']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks['county.supervisors']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks['elec.eligibility']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks['treasurer.active']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks['treasurer.inactive_quote']).toMatchObject({
      grounded: false,
      reason: 'not_found',
    });
    expect(marks['missing.section']).toMatchObject({ grounded: false, reason: 'not_found' });
  });

  it('grounds multiple CA quotes through groundCited in 1 HTTP request and reuses ETag/304 cache', async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), 'ca-code-cache-'));
    tempDirs.push(cacheDir);
    const zipBytes = buildSamplePubinfoZip();
    const zipUrl = 'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip';
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [zipUrl]: {
        body: zipBytes,
        contentType: 'application/zip',
        etag: '"pubinfo-2025-etag"',
        lastModified: 'Fri, 19 Dec 2026 08:00:00 GMT',
      },
    });
    const ctx1 = fixtureContext({ bucket, fetcher, now: NOW });
    const items: GroundItem[] = [
      {
        path: 'gov.term',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=CONS&sectionNum=SEC.%202.&article=V',
          quote: 'The Governor may not hold other public office.',
          citation: 'Cal. Const. art. V, § 2',
        },
      },
      {
        path: 'sup.term',
        node: {
          source_url:
            'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=25000',
          quote: 'Each county shall have a board of supervisors consisting of five members.',
          citation: 'Cal. Gov. Code § 25000',
        },
      },
    ];

    const marks1 = await groundCited(ctx1, items, { state: 'CA', previous: null });
    expect(marks1['gov.term']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks1['sup.term']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(fetcher.requests).toHaveLength(1);
    expect(fetcher.requests[0]).toMatchObject({
      url: zipUrl,
      class: 'dataset',
      method: 'GET',
      state: 'CA',
    });

    // A second run with a fresh RunContext sends conditional validators and reuses the cached ZIP on 304.
    const ctx2 = fixtureContext({ bucket, fetcher, now: new Date('2026-12-21T18:00:00.000Z') });
    const marks2 = await groundCaliforniaCodeItems(ctx2, items, { state: 'CA', cacheDir });
    expect(marks2['gov.term']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(marks2['sup.term']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(fetcher.requests).toHaveLength(2);
    expect(fetcher.requests[1]?.conditional).toEqual({
      etag: '"pubinfo-2025-etag"',
      lastModified: 'Fri, 19 Dec 2026 08:00:00 GMT',
    });
  });

  it('falls back to the prior session year when the new odd-year archive is not published yet', async () => {
    const cacheDir = await mkdtemp(join(tmpdir(), 'ca-code-fallback-'));
    tempDirs.push(cacheDir);
    const zipBytes = buildSamplePubinfoZip();
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2027.zip': {
        kind: 'error',
        status: 404,
        reason: 'http_status',
      },
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip': {
        body: zipBytes,
        contentType: 'application/zip',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date('2027-01-10T12:00:00.000Z') });
    const marks = await groundCaliforniaCodeItems(
      ctx,
      [
        {
          path: 'sup.term',
          node: {
            source_url:
              'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=25000',
            quote: 'Thereafter the term of office of each member shall be four years.',
            citation: 'Cal. Gov. Code § 25000',
          },
        },
      ],
      { state: 'CA', cacheDir },
    );
    expect(marks['sup.term']).toMatchObject({ grounded: true, reason: 'grounded' });
    expect(fetcher.requests.map((r) => r.url)).toEqual([
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2027.zip',
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip',
    ]);
  });

  it('carries forward prior marks and records rule outages when the bulk archive is unreachable', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('should use bulk zip')),
      download(req): Promise<FetchResult> {
        requests.push(req);
        return Promise.resolve({ kind: 'error', status: 503, reason: 'http_status' });
      },
      stream: () => Promise.reject(new Error('unused')),
    };
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });
    const url =
      'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=GOV&sectionNum=25000';
    const quote = 'Thereafter the term of office of each member shall be four years.';
    const previous: PreviousMarks = {
      'sup.rule': {
        grounded: true,
        checked_at: '2026-11-01T00:00:00.000Z',
        text_sha256: 'a'.repeat(64),
        reason: 'grounded',
        source_url: url,
        quote,
      },
    };
    const outages = new Set<string>();
    const marks = await groundCited(
      ctx,
      [{ path: 'sup.rule', node: { source_url: url, quote, citation: 'Cal. Gov. Code § 25000' } }],
      { state: 'CA', previous, rulePaths: new Set(['sup.rule']), outages },
    );
    expect(marks['sup.rule']).toEqual({
      grounded: true,
      checked_at: '2026-11-01T00:00:00.000Z',
      text_sha256: 'a'.repeat(64),
      reason: 'carried',
    });
    expect(outages.has('sup.rule')).toBe(true);
    expect(requests.length).toBe(2);
    expect(
      await bucket.head(bucketKeys.dataset('ca-pubinfo', '2025', 'pubinfo_2025.zip')),
    ).toBeNull();
  });

  it('accepts direct pubinfo archive URLs, parses code citations, and carries marks when the law table is missing', async () => {
    const archiveUrl = 'https://downloads.leginfo.legislature.ca.gov/pubinfo_2027.zip';
    expect(isCaliforniaArchiveUrl(archiveUrl)).toBe(true);
    expect(isCaliforniaCodeUrl(archiveUrl)).toBe(true);
    expect(parseCaliforniaCitations('GOV 6508, 6503.5')).toEqual([
      { lawCode: 'GOV', sectionNum: '6508', article: null },
      { lawCode: 'GOV', sectionNum: '6503.5', article: null },
    ]);
    expect(parseCaliforniaCitations('HSC 13835 to 13837')).toEqual([
      { lawCode: 'HSC', sectionNum: '13835', article: null },
      { lawCode: 'HSC', sectionNum: '13836', article: null },
      { lawCode: 'HSC', sectionNum: '13837', article: null },
    ]);

    const dir = await mkdtemp(join(tmpdir(), 'ca-code-zip-archive-'));
    tempDirs.push(dir);
    const zipPath = join(dir, 'pubinfo_2027.zip');
    await writeFile(zipPath, buildSamplePubinfoZip());
    const bucket = createMemoryBucket();
    const marks = await groundCaliforniaCodeItemsFromZip(
      zipPath,
      [
        {
          path: 'special.sup',
          node: {
            source_url: archiveUrl,
            quote: 'Thereafter the term of office of each member shall be four years.',
            citation: 'GOV 25000',
          },
        },
      ],
      { checkedAt: NOW.toISOString(), bucket },
    );
    expect(marks['special.sup']).toMatchObject({ grounded: true, reason: 'grounded' });

    // An archive missing LAW_SECTION_TBL.dat carries forward prior marks instead of marking not_found.
    const emptyZip = buildZipBuffer({ 'CODES_TBL.dat': CODES_TBL_FIXTURE });
    const cacheDir = join(dir, 'cache');
    const badBucket = createMemoryBucket();
    const fetcher = fakeFetcher(badBucket, {
      'https://downloads.leginfo.legislature.ca.gov/pubinfo_2025.zip': {
        body: emptyZip,
        contentType: 'application/zip',
      },
    });
    const previous: PreviousMarks = {
      'special.sup': {
        grounded: true,
        checked_at: '2026-11-01T00:00:00.000Z',
        text_sha256: 'b'.repeat(64),
        reason: 'grounded',
        source_url: archiveUrl,
        quote: 'Thereafter the term of office of each member shall be four years.',
      },
    };
    const carried = await groundCaliforniaCodeItems(
      fixtureContext({ bucket: badBucket, fetcher, now: NOW }),
      [
        {
          path: 'special.sup',
          node: {
            source_url: archiveUrl,
            quote: 'Thereafter the term of office of each member shall be four years.',
            citation: 'GOV 25000',
          },
        },
      ],
      { state: 'CA', previous, cacheDir },
    );
    expect(carried['special.sup']).toEqual({
      grounded: true,
      checked_at: '2026-11-01T00:00:00.000Z',
      text_sha256: 'b'.repeat(64),
      reason: 'carried',
    });
  });
});
