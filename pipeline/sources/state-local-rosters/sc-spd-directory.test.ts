import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, Fetcher } from '../../lib/fetch/types.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  SC_SPD_ELECTED_DIRECTORY,
  SC_SPD_FALLBACK_PDF_URL,
  SC_SPD_INDEX_URL,
  findNewestScSpdPdfUrl,
  isExplicitlyElectedSpdMethod,
  parseScSpdElectedPages,
  readScSpdElectedDirectory,
} from './sc-spd-directory.ts';
import type { PdfItem } from './va.ts';

function line(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, width: str.length * 5, str }));
}

const SAMPLE_PAGES: readonly (readonly PdfItem[])[] = [
  [
    ...line(760, [[40, 'Special Purpose Districts by County']]),
    ...line(730, [[40, 'Abbeville County']]),
    ...line(710, [[40, 'Donalds - Due West Water and Sewer Authority, SPD # 42']]),
    ...line(690, [
      [80, 'Board of Directors:'],
      [180, 'Selection Method:'],
      [270, 'Appointed by Governor'],
    ]),
    ...line(670, [
      [80, 'Board Member'],
      [300, 'Term'],
      [420, 'Title'],
    ]),
    ...line(650, [
      [80, 'Katie U. Parnell'],
      [300, '06/30/2027'],
      [420, 'Chair'],
    ]),
    ...line(630, [[80, 'Address and Contact Information:']]),
    ...line(610, [[80, '100 Main St, Donalds, SC 29638 | 864-555-0100 | office@example.test']]),
    ...line(580, [[40, 'Aiken County']]),
    ...line(560, [[40, 'Bath Water and Sewer District, SPD # 105']]),
    ...line(540, [
      [80, 'Board of Directors:'],
      [180, 'Selection Method:'],
      [270, 'Elected by Residents'],
    ]),
    ...line(520, [
      [80, 'Board Member'],
      [300, 'Term'],
      [420, 'Title'],
    ]),
    ...line(500, [
      [80, 'Billy L. Kight'],
      [300, '06/30/2030'],
      [420, 'Chairman'],
    ]),
    ...line(480, [
      [80, 'Russell Whitaker'],
      [300, '11/01/2028'],
      [420, 'Commissioner'],
    ]),
    ...line(460, [
      [80, 'Jerry Cromer'],
      [300, '06/30/2026'],
      [420, 'Commissioner'],
    ]),
    ...line(440, [[80, 'Address and Contact Information:']]),
    ...line(420, [[80, 'PO Box 99, Bath, SC 29816 | 803-555-0199 | bath@example.test']]),
    ...line(390, [[40, 'Charleston County']]),
    ...line(370, [[40, 'James Island Public Service District, SPD # 201']]),
    ...line(350, [
      [80, 'Board of Directors:'],
      [180, 'Selection Method:'],
      [270, 'General Election'],
    ]),
    ...line(330, [
      [80, 'Board Member'],
      [300, 'Term'],
      [420, 'Title'],
    ]),
    ...line(310, [
      [80, 'Marilyn Clifford'],
      [300, '12/31/2028'],
      [420, 'Chair'],
    ]),
    ...line(290, [[40, 'Mixed Board District, SPD # 202']]),
  ],
  [
    ...line(730, [[40, 'Greenville County']]),
    ...line(710, [[40, 'Taylors Fire and Sewer District, SPD # 305']]),
    ...line(690, [
      [80, 'Board of Directors:'],
      [180, 'Selection Method:'],
      [270, 'Elected by Residents'],
    ]),
    ...line(670, [
      [80, 'Board Member'],
      [300, 'Term'],
      [420, 'Title'],
    ]),
    ...line(650, [
      [80, 'Mark Bowen'],
      [300, '11/30/2028'],
      [420, 'Chairman'],
    ]),
    ...line(630, [[40, 'Hybrid Fire District, SPD # 306']]),
    ...line(610, [
      [80, 'Board of Directors:'],
      [180, 'Selection Method:'],
      [270, '6 elected, 1 appointed'],
    ]),
    ...line(590, [
      [80, 'Board Member'],
      [300, 'Term'],
      [420, 'Title'],
    ]),
    ...line(570, [
      [80, 'Jordan Hybrid'],
      [300, '12/31/2028'],
      [420, 'Member'],
    ]),
  ],
];

describe('South Carolina elected Special Purpose Districts directory adapter', () => {
  it('strictly accepts only explicitly voter-elected selection methods', () => {
    expect(isExplicitlyElectedSpdMethod('Elected by Residents')).toBe(true);
    expect(isExplicitlyElectedSpdMethod('General Election')).toBe(true);
    expect(isExplicitlyElectedSpdMethod('Elected by Voters')).toBe(true);
    expect(isExplicitlyElectedSpdMethod('Appointed by Governor')).toBe(false);
    expect(isExplicitlyElectedSpdMethod('Appointed by legislative delegation')).toBe(false);
    expect(isExplicitlyElectedSpdMethod("Elected by Special Purpose District's Board")).toBe(false);
    expect(isExplicitlyElectedSpdMethod('6 elected, 1 appointed')).toBe(false);
    expect(isExplicitlyElectedSpdMethod('')).toBe(false);
  });

  it('discovers the newest SPD PDF link on sos.sc.gov while rejecting external hosts', () => {
    const html = `
      <a href="/sites/sos/files/Documents/Mail%20In%20Service/Municipalities/2024%20SPD%20Directory.pdf">2024 SPD Directory</a>
      <a href="https://sos.sc.gov/sites/sos/files/Documents/2026%20SPD%20Directory.pdf">2026 SPD Directory</a>
      <a href="https://evil.example/2028%20SPD%20Directory.pdf">2028 SPD Directory</a>
    `;
    expect(findNewestScSpdPdfUrl(html, SC_SPD_INDEX_URL)).toBe(
      'https://sos.sc.gov/sites/sos/files/Documents/2026%20SPD%20Directory.pdf',
    );
  });

  it('keeps only unexpired commissioners in explicitly elected districts and strips all contact PII', () => {
    const parsed = parseScSpdElectedPages(SAMPLE_PAGES, {
      sourceUrl: SC_SPD_FALLBACK_PDF_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.stats).toEqual({
      totalDistricts: 6,
      electedDistricts: 3,
      droppedExpired: 1,
    });
    expect(
      parsed?.rows.map((r) => [
        r.unit.county,
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.termEnd,
        r.selection,
      ]),
    ).toEqual([
      [
        'Aiken',
        'Bath Water and Sewer District',
        'Water and Sewer Commissioner',
        'Billy L. Kight',
        '2030-06-30',
        'elected',
      ],
      [
        'Aiken',
        'Bath Water and Sewer District',
        'Water and Sewer Commissioner',
        'Russell Whitaker',
        '2028-11-01',
        'elected',
      ],
      [
        'Charleston',
        'James Island Public Service District',
        'Public Service District Commissioner',
        'Marilyn Clifford',
        '2028-12-31',
        'elected',
      ],
      [
        'Greenville',
        'Taylors Fire and Sewer District',
        'Fire District Commissioner',
        'Mark Bowen',
        '2028-11-30',
        'elected',
      ],
    ]);

    // Zero PII leaked from address/contact blocks
    const serialized = JSON.stringify(parsed);
    expect(serialized).not.toMatch(/555-|example\.test|Main St|PO Box/iu);
  });

  it('streams index and PDF with transientStream: true and falls back cleanly when index 404s', async () => {
    const bucket = createMemoryBucket();
    const requests: FetchRequest[] = [];
    const pdfPayload = Buffer.from(JSON.stringify(SAMPLE_PAGES), 'utf8');

    const fetcher: Fetcher = {
      fetch: () => Promise.reject(new Error('must use transientStream')),
      download: () => Promise.reject(new Error('must use transientStream')),
      async stream(req, consume) {
        requests.push(req);
        if (req.url === SC_SPD_INDEX_URL) {
          return { kind: 'error', status: 404, reason: 'http_status' };
        }
        if (req.url === SC_SPD_FALLBACK_PDF_URL) {
          const outcome = await consume(Readable.from([pdfPayload]), {
            status: 200,
            contentType: 'application/pdf',
            etag: null,
            lastModified: null,
            contentRange: null,
            contentLength: pdfPayload.length,
          });
          return {
            kind: 'streamed',
            finalUrl: req.url,
            status: 200,
            bytes: pdfPayload.length,
            aborted: outcome === 'abort',
          };
        }
        return { kind: 'error', status: 404, reason: 'http_status' };
      },
    };

    const read = await readScSpdElectedDirectory(
      fixtureContext({ bucket, fetcher, now: new Date('2026-12-24T12:00:00.000Z') }),
      (bytes) => Promise.resolve(JSON.parse(Buffer.from(bytes).toString('utf8')) as PdfItem[][]),
    );
    expect(requests.map((r) => r.url)).toEqual([SC_SPD_INDEX_URL, SC_SPD_FALLBACK_PDF_URL]);
    expect(requests.every((r) => r.transientStream === true && r.class === 'adapter')).toBe(true);
    expect(read).toMatchObject({
      kind: 'ok',
      directory: SC_SPD_ELECTED_DIRECTORY.key,
      counts: { documents: 1, rows: 4, holders: 4, droppedContact: 0, unread: 0 },
    });
  });
});
