import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import type { FetchRequest, Fetcher, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  MO_SOS_ROSTER,
  MO_SOS_ROSTER_DEFAULT_PDF_URL,
  MO_SOS_ROSTER_INDEX_URL,
  discoverMoRosterPdfUrl,
  inRosterPeriod,
  parseMoSosRosterPages,
  readMoSosRoster,
  rosterRoleStop,
} from './mo-sos-roster.ts';
import type { MoRosterPdfItem } from './mo-sos-roster.ts';
import { cleanRows, rowCarriesContact } from './types.ts';

const SAMPLE_ROSTER_PAGES: readonly (readonly MoRosterPdfItem[])[] = [
  // Statewide Executive section
  [
    { x: 36, y: 700, fontName: 'bold', str: 'Missouri Executive Officials' },
    {
      x: 36,
      y: 680,
      fontName: 'reg',
      str: 'Governor: Mike Kehoe (R), Room 216, State Capitol, (573) 751-3222',
    },
    {
      x: 36,
      y: 660,
      fontName: 'reg',
      str: 'Secretary of State: Denny Hoskins (R), 600 W. Main St., info@sos.mo.gov',
    },
    { x: 36, y: 640, fontName: 'reg', str: 'P.O. Box 1767, Jefferson City, MO 65102' },
  ],
  // Appellate Courts section
  [
    { x: 36, y: 700, fontName: 'bold', str: 'Supreme Court of Missouri' },
    {
      x: 36,
      y: 680,
      fontName: 'reg',
      str: 'Chief Justice Mary R. Russell, 207 W. High St., (573) 751-4144',
    },
    { x: 36, y: 660, fontName: 'reg', str: 'Judge Paul C. Wilson, Supreme Court Bldg.' },
    { x: 36, y: 620, fontName: 'bold', str: 'Missouri Court of Appeals, Eastern District' },
    {
      x: 36,
      y: 600,
      fontName: 'reg',
      str: 'Chief Judge Angela T. Quigless, 815 Olive St., (314) 539-4300',
    },
  ],
  // Circuit and Associate Circuit Judges section
  [
    { x: 36, y: 584, fontName: 'bold', str: 'Circuit' },
    { x: 72, y: 584, fontName: 'bold', str: 'Name, County, Office Address and Telephone Number' },
    {
      x: 36,
      y: 566,
      fontName: 'bold',
      str: 'No. 1, Alice A. Example, (Clark, Schuyler, Scotland), Courthouse, (555) 010-1000',
    },
    {
      x: 84,
      y: 546,
      fontName: 'reg',
      str: 'Robert B. Sample, (Clark), Courthouse, 100 Main St., (555) 010-1001',
    },
    {
      x: 36,
      y: 518,
      fontName: 'bold',
      str: 'No. 5, Maria C. Tester, Div. 1, (Andrew, Buchanan), Courthouse, (555) 010-1002',
    },
    {
      x: 96,
      y: 498,
      fontName: 'reg',
      str: 'Joanne E. Valley, Div. 5, (St. Louis City), Civil Courts Bldg., (555) 010-1004',
    },
  ],
  // End of judicial section & start of county officials section
  [
    { x: 36, y: 700, fontName: 'bold', str: 'Alphabetical List of Missouri Judges' },
    { x: 36, y: 680, fontName: 'reg', str: 'Ignored Index Entry' },
  ],
  [
    { x: 36, y: 700, fontName: 'bold', str: 'County Officials' },
    { x: 36, y: 680, fontName: 'bold', str: 'Boone County' },
    {
      x: 36,
      y: 660,
      fontName: 'reg',
      str: 'Presiding Commissioner, Kip Kendrick (D), 801 E. Walnut, (573) 886-4305',
    },
    {
      x: 36,
      y: 640,
      fontName: 'reg',
      str: 'Sheriff, Dwayne Carey (R), 2121 County Dr., sheriff@boonecountymo.org',
    },
    {
      x: 36,
      y: 620,
      fontName: 'reg',
      str: 'Commissioner, First District, Justin Aldred (D), Courthouse',
    },
  ],
];

function mockContext(
  handler: (req: FetchRequest) => { status: number; body: Uint8Array } | { kind: 'refused' },
): { ctx: RunContext; requests: FetchRequest[]; putSpy: ReturnType<typeof vi.fn> } {
  const requests: FetchRequest[] = [];
  const putSpy = vi.fn();
  const fetcher: Fetcher = {
    fetch: vi.fn(),
    download: vi.fn(),
    stream: async (req, consume): Promise<StreamResult> => {
      requests.push(req);
      const reply = handler(req);
      if ('kind' in reply) return { kind: 'challenge', status: 403 };
      const meta: StreamMeta = {
        status: reply.status,
        contentType: req.url.endsWith('.pdf') ? 'application/pdf' : 'text/html',
        etag: null,
        lastModified: null,
        contentRange: null,
        contentLength: reply.body.byteLength,
      };
      const outcome = await consume(Readable.from([Buffer.from(reply.body)]), meta);
      return {
        kind: 'streamed',
        finalUrl: req.url,
        status: reply.status,
        bytes: reply.body.byteLength,
        aborted: outcome === 'abort',
      };
    },
  };
  const ctx = {
    today: '2026-12-24',
    now: new Date('2026-12-24T12:00:00Z'),
    fetcher,
    bucket: { put: putSpy, getBytes: vi.fn() },
  } as unknown as RunContext;
  return { ctx, requests, putSpy };
}

describe('Missouri SOS Roster PDF reader', () => {
  it('discovers the newest official Missouri Roster PDF URL from the SOS publications page', () => {
    const html = `<html><body>
      <a href="/CMSImages/Publications/MORoster/2023-2024_MO_Roster.pdf">2023-2024 Roster</a>
      <a href="/CMSImages/Publications/MORoster/2025-2026_MO_Roster.pdf">2025-2026 Roster</a>
      <a href="https://other.example.com/2029-2030_MO_Roster.pdf">External</a>
    </body></html>`;
    expect(discoverMoRosterPdfUrl(html)).toBe(MO_SOS_ROSTER_DEFAULT_PDF_URL);
    expect(discoverMoRosterPdfUrl('<html><body>No links</body></html>')).toBeNull();
  });

  it('extracts statewide executives, appellate judges, circuit/associate judges, and county officers without contact PII', () => {
    const parsed = parseMoSosRosterPages(SAMPLE_ROSTER_PAGES, {
      sourceUrl: MO_SOS_ROSTER_DEFAULT_PDF_URL,
      readOn: '2026-12-24',
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const rows = parsed?.rows ?? [];
    expect(rows).toHaveLength(12);

    const summary = rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.party, r.role]);
    expect(summary).toContainEqual(['Missouri', 'Governor', 'Mike Kehoe', 'Republican', null]);
    expect(summary).toContainEqual([
      'Missouri',
      'Secretary of State',
      'Denny Hoskins',
      'Republican',
      null,
    ]);
    expect(summary).toContainEqual([
      'Missouri',
      'Judge, Supreme Court of Missouri',
      'Mary R. Russell',
      null,
      'Chief Justice',
    ]);
    expect(summary).toContainEqual([
      'Missouri',
      'Judge, Missouri Court of Appeals, Eastern District',
      'Angela T. Quigless',
      null,
      'Chief Judge',
    ]);
    expect(summary).toContainEqual([
      'Missouri',
      'Circuit Judge, Circuit 1',
      'Alice A. Example',
      null,
      'Circuit Judge',
    ]);
    expect(summary).toContainEqual([
      'Clark County',
      'Associate Circuit Judge, Clark County',
      'Robert B. Sample',
      null,
      'Associate Circuit Judge',
    ]);
    expect(summary).toContainEqual([
      'Missouri',
      'Circuit Judge, Circuit 5, Division 1',
      'Maria C. Tester',
      null,
      'Circuit Judge',
    ]);
    expect(summary).toContainEqual([
      'Missouri',
      'Associate Circuit Judge, City of St. Louis',
      'Joanne E. Valley',
      null,
      'Associate Circuit Judge',
    ]);
    expect(summary).toContainEqual([
      'Boone County',
      'Presiding Commissioner',
      'Kip Kendrick',
      'Democratic',
      null,
    ]);
    expect(summary).toContainEqual(['Boone County', 'Sheriff', 'Dwayne Carey', 'Republican', null]);
    expect(summary).toContainEqual([
      'Boone County',
      'Commissioner, District 1',
      'Justin Aldred',
      'Democratic',
      null,
    ]);

    // Strict PII guarantee
    const serialized = JSON.stringify(rows);
    expect(serialized).not.toMatch(/751-3222|555|info@sos|boonecountymo|100 Main|Box 1767/iu);
    const cleaned = cleanRows(rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('discovers the PDF link via transientStream, falls back safely, and handles malformed PDFs', async () => {
    const indexHtml = `<html><body><a href="/CMSImages/Publications/MORoster/2027-2028_MO_Roster.pdf">Latest</a></body></html>`;
    const { ctx, requests, putSpy } = mockContext((req) => {
      if (req.url === MO_SOS_ROSTER_INDEX_URL) {
        return { status: 200, body: new Uint8Array(Buffer.from(indexHtml, 'utf8')) };
      }
      return { status: 200, body: new Uint8Array([0x25, 0x50, 0x44, 0x46]) };
    });

    const result = await readMoSosRoster(ctx, {
      extractPages: () => Promise.resolve(SAMPLE_ROSTER_PAGES),
    });
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(MO_SOS_ROSTER.key);
    expect(result.rows).toHaveLength(12);
    expect(requests.map((r) => r.url)).toEqual([
      MO_SOS_ROSTER_INDEX_URL,
      'https://www.sos.mo.gov/CMSImages/Publications/MORoster/2027-2028_MO_Roster.pdf',
    ]);
    expect(requests.every((r) => r.transientStream === true)).toBe(true);
    expect(putSpy).not.toHaveBeenCalled();

    // Malformed PDF returns format failure without throwing
    const bad = await readMoSosRoster(ctx, {
      pdfUrl: MO_SOS_ROSTER_DEFAULT_PDF_URL,
      extractPages: () => Promise.reject(new Error('corrupt pdf')),
    });
    expect(bad).toEqual({
      kind: 'format',
      directory: MO_SOS_ROSTER.key,
      url: MO_SOS_ROSTER_DEFAULT_PDF_URL,
    });

    // Empty pages returns null from parser
    expect(
      parseMoSosRosterPages([], { sourceUrl: MO_SOS_ROSTER_DEFAULT_PDF_URL, readOn: '2026-12-24' }),
    ).toBeNull();
  });

  it('applies statutory stop dates to the 2025-2026 edition so outgoing officers are not stamped current in January', () => {
    expect(rosterRoleStop('Presiding Commissioner', 'Boone County', 2026)).toBe('2026-12-31');
    expect(rosterRoleStop('Collector of Revenue', 'Boone County', 2026)).toBe('2027-02-28');
    expect(rosterRoleStop('Auditor', 'Boone County', 2026)).toBe('2027-01-03');
    expect(rosterRoleStop('Treasurer', 'Boone County', 2026)).toBe('2028-12-31');
    expect(rosterRoleStop('Treasurer', 'Adair County', 2026)).toBe('2026-12-31');
    expect(rosterRoleStop('Prosecuting Attorney', 'Jackson County', 2026)).toBe('2028-12-31');
    expect(rosterRoleStop('Prosecuting Attorney', 'Boone County', 2026)).toBe('2026-12-31');
    expect(rosterRoleStop('Assessor', 'Boone County', 2026)).toBe('2029-08-31');
    expect(inRosterPeriod('2027-01-01', 'Presiding Commissioner', 'Boone County', 2026)).toBe(
      false,
    );
    expect(inRosterPeriod('2027-01-01', 'Sheriff', 'Boone County', 2026)).toBe(true);

    const jan2027 = parseMoSosRosterPages(SAMPLE_ROSTER_PAGES, {
      sourceUrl: MO_SOS_ROSTER_DEFAULT_PDF_URL,
      readOn: '2027-01-02',
    });
    expect(jan2027).not.toBeNull();
    const titles = (jan2027?.rows ?? []).map((r) => r.officeTitle);
    expect(titles).not.toContain('Presiding Commissioner');
    expect(titles).not.toContain('Judge, Supreme Court of Missouri');
    expect(titles).not.toContain('Circuit Judge, Circuit 1');
    expect(titles).toContain('Governor');
    expect(titles).toContain('Secretary of State');
    expect(titles).toContain('Sheriff');
    expect(titles).toContain('Commissioner, District 1');
  });
});
