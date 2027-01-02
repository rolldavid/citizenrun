import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { FetchResult, Fetcher } from '../../../lib/fetch/types.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { PreviousSnapshot } from '../../types.ts';
import { dcGeneralParseContext } from '../dc-boe-general/__fixtures__/zz-parse-context.fixtures.ts';
import {
  DC_BOE_SPECIAL_2027_ELECTION_DATE,
  DC_BOE_SPECIAL_2027_PAGE_URL,
  DC_BOE_SPECIAL_2027_SOURCE_ID,
  createDcBoeSpecial2027,
  dcBoeSpecial2027,
  parseDcBoeSpecial2027,
} from './adapter.ts';

const PDF_URL =
  'https://www.dcboe.org/getContentAsset/08776fc6-332e-4d36-9b26-69b783d9ec2d/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2027-At-Large-Ward-4-Special-Election-CANDIDATE-LIST_12142026.pdf?language=en';

const HEADER = [
  "97 Candidate's Name",
  '213 Contact Person / Slate (if any)',
  "307 Candidate or Campaign's Street Address",
  '424 Zip Code',
  '470 Phone Number',
  '560 Email Address',
  '639 Pick-up Date',
  '689 Date Filed',
].join('\t');

const SPECIAL_CONTEXT = {
  ...dcGeneralParseContext,
  offices: [
    ...dcGeneralParseContext.offices,
    {
      slug: 'dc-district-of-columbia-ward-4',
      jurisdictionKey: 'state:DC',
      officeTypeId: 'state-senate',
      districtKey: 'tiger:sldu:11004',
      title: 'Council of the District of Columbia, Ward 4',
      seats: 1,
      placeholder: false,
    },
  ],
  elections: [
    ...dcGeneralParseContext.elections,
    {
      key: 'e-dc-at-large-special-2027',
      officeSlug: 'dc-at-large-member-of-the-council-of-the-district-of-columbia',
      date: DC_BOE_SPECIAL_2027_ELECTION_DATE,
      kind: 'special' as const,
      party: null,
    },
    {
      key: 'e-dc-ward-4-special-2027',
      officeSlug: 'dc-district-of-columbia-ward-4',
      date: DC_BOE_SPECIAL_2027_ELECTION_DATE,
      kind: 'special' as const,
      party: null,
    },
  ],
};

function onePart(rows: readonly string[]): Uint8Array {
  const text = [
    `#PART\t${PDF_URL}\tSpecial Election Candidates`,
    '#PAGE\t1',
    '263 District of Columbia Board of Elections - April 6, 2027 Special Election',
    HEADER,
    ...rows,
    '',
  ].join('\n');
  return new Uint8Array(Buffer.from(text, 'utf8'));
}

async function pdfOf(
  items: readonly { x: number; y: number; text: string }[],
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([792, 612]);
  for (const item of items) {
    page.drawText(item.text, { x: item.x, y: item.y, size: 6, font });
  }
  return doc.save();
}

describe('dc-boe-special-2027 adapter', () => {
  it('declares the source metadata', () => {
    expect(dcBoeSpecial2027).toMatchObject({
      id: DC_BOE_SPECIAL_2027_SOURCE_ID,
      state: 'DC',
      class: 'single_file',
      conditional: true,
      coversLocalOffices: true,
    });
  });

  it('parses At-Large and Ward 4 candidates as filed (never on_ballot) and strips all contact PII', () => {
    const body = onePart([
      '40 At-Large Member of the Council',
      [
        '40 Jordan Sample - Democrat',
        '203 Campaign Contact',
        '299 123 Fixture Ave NW, Washington, DC 20001',
        '428 20001',
        '474 202-555-0101',
        '552 jordan@example.test',
        '643 11/18/2026',
      ].join('\t'),
      [
        '40 Taylor Example - Independent',
        '203 Second Contact',
        '299 456 Test Blvd NE, Washington, DC 20002',
        '428 20002',
        '474 202-555-0102',
        '552 taylor@example.test',
        '643 11/20/2026',
        '690 12/14/2026',
      ].join('\t'),
      '40 Ward 4 Member of the Council',
      [
        '40 Morgan Fixture - Statehood Green',
        '203 Ward Contact',
        '299 789 Sample Rd NW, Washington, DC 20011',
        '428 20011',
        '474 202-555-0103',
        '552 morgan@example.test',
        '643 12/05/2026',
      ].join('\t'),
    ]);

    const result = parseDcBoeSpecial2027(body, SPECIAL_CONTEXT);
    expect(result.errors).toBe(0);
    expect(result.rows).toHaveLength(3);
    expectNoPersonalData(result.rows);

    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.row.status).toBe('filed');
      expect(filing.row.election_date).toBe('2027-04-06');
      expect(filing.electionKind).toBe('special');
      expect(filing.row.jurisdiction_text).toBe('District of Columbia');
    }

    expect(
      result.rows.map((f) => [
        f.row.name,
        f.row.party,
        f.row.district_text,
        f.row.filed_on,
        f.officeHint,
      ]),
    ).toEqual([
      [
        'Jordan Sample',
        'democratic',
        null,
        null,
        'dc-at-large-member-of-the-council-of-the-district-of-columbia',
      ],
      [
        'Taylor Example',
        'independent',
        null,
        '2026-12-14',
        'dc-at-large-member-of-the-council-of-the-district-of-columbia',
      ],
      ['Morgan Fixture', 'd_c_statehood_green', 'Ward 4', null, 'dc-district-of-columbia-ward-4'],
    ]);

    const serialized = JSON.stringify(result);
    for (const forbidden of [
      '123 Fixture Ave',
      '456 Test Blvd',
      '789 Sample Rd',
      '202-555-0101',
      'jordan@example.test',
      'taylor@example.test',
      'morgan@example.test',
      'Campaign Contact',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('refuses a changed header', () => {
    const broken = new Uint8Array(
      Buffer.from(`#PART\t${PDF_URL}\tSpecial\n#PAGE\t1\n97 Candidate\t213 Notes\n`, 'utf8'),
    );
    expect(() => parseDcBoeSpecial2027(broken, SPECIAL_CONTEXT)).toThrow(FilingFormatError);
  });

  it('discovers the dated PDF link from the special-election page and downloads conditionally', async () => {
    const bucket = memoryBucket();
    const html = `
      <html><body>
        <a href="/getContentAsset/1111/2222/2027-APR-6-AL-CM-Special-Election-Calendar-11092026.pdf?language=en">Calendar</a>
        <a href="/getContentAsset/08776fc6-332e-4d36-9b26-69b783d9ec2d/5ebbd046-860b-4ee1-81c8-43d0e3bc446e/2027-At-Large-Ward-4-Special-Election-CANDIDATE-LIST_12142026.pdf?language=en">List of Candidates</a>
      </body></html>
    `;
    const pdf = await pdfOf([
      {
        x: 263,
        y: 563,
        text: 'District of Columbia Board of Elections - April 6, 2027 Special Election',
      },
      ...HEADER.split('\t').map((cell) => {
        const at = cell.indexOf(' ');
        return { x: Number(cell.slice(0, at)), y: 556, text: cell.slice(at + 1) };
      }),
      { x: 40, y: 548, text: 'Ward 4 Member of the Council' },
      { x: 40, y: 540, text: 'Casey Example - Democrat' },
      { x: 299, y: 540, text: '999 Sample St NW' },
      { x: 643, y: 540, text: '12/10/2026' },
    ]);

    const downloadedUrls: string[] = [];
    const fetcher: Fetcher = {
      async fetch(req) {
        const cacheKey = 'cache/dc-special-index.html';
        const stored = await bucket.putBytes(cacheKey, Buffer.from(html, 'utf8'), 'text/html');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/html; charset=utf-8',
          etag: null,
          lastModified: null,
          sha256: stored.sha256,
          bytes: stored.bytes,
          cacheKey,
        };
      },
      async download(req, key) {
        downloadedUrls.push(req.url);
        const stored = await bucket.putBytes(key, pdf, 'application/pdf');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'application/pdf',
          etag: '"special-etag"',
          lastModified: 'Mon, 14 Dec 2026 18:00:00 GMT',
          sha256: stored.sha256,
          bytes: stored.bytes,
          cacheKey: key,
        };
      },
      stream() {
        return Promise.reject(new Error('stream not used'));
      },
    };

    const adapter = createDcBoeSpecial2027({ fetcher });
    const ctx = {
      run: filingsRunContext({ bucket, now: '2027-01-02T12:00:00.000Z' }),
      parse: SPECIAL_CONTEXT,
      previous: null as PreviousSnapshot | null,
    };

    const snap = await adapter.fetch(ctx);
    expect(downloadedUrls).toEqual([PDF_URL]);
    expect(snap?.url).toBe(PDF_URL);
    const body = (await bucket.getBytes(snap?.bodyKey ?? '')) ?? new Uint8Array();
    const parsed = adapter.parse(body, SPECIAL_CONTEXT);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row.name).toBe('Casey Example');
    expect(parsed.rows[0]?.row.status).toBe('filed');
    expect(parsed.rows[0]?.officeHint).toBe('dc-district-of-columbia-ward-4');
    expectNoPersonalData(parsed.rows);

    // Maps fetch refusals cleanly.
    const refusedFetcher: Fetcher = {
      fetch(): Promise<FetchResult> {
        return Promise.resolve({ kind: 'challenge', status: 403 });
      },
      download: () => Promise.reject(new Error('unused')),
      stream: () => Promise.reject(new Error('unused')),
    };
    const refused = createDcBoeSpecial2027({ fetcher: refusedFetcher });
    expect(DC_BOE_SPECIAL_2027_PAGE_URL).toContain('dcboe.org');
    await expect(refused.fetch(ctx)).rejects.toMatchObject({
      name: 'FilingFetchError',
      reason: 'challenge',
    });
  });
});
