import { join } from 'node:path';
import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import type { FetchRequest, StreamMeta, StreamResult } from '../../lib/fetch/types.ts';
import type { RunContext } from '../../lib/runner.ts';
import { matchDirectoryUnit, matchPartyOffice } from '../../stages/local/directory-match.ts';
import { directoryHolderOf } from '../../stages/s09-local.ts';
import { readSavedSample } from '../../testing/saved-sample.ts';
import {
  AZ_PRECINCT_COMMITTEEMEN_SOURCES,
  AZ_PRECINCT_TERM_END,
  AZ_PRECINCT_TERM_START,
  COCHISE_URL,
  GILA_ITEM_URL,
  GREENLEE_DEM_URL,
  GREENLEE_REP_URL,
  LA_PAZ_URL,
  MARICOPA_DEM_URL,
  MARICOPA_LBT_URL,
  MARICOPA_REP_URL,
  PIMA_URL,
  PINAL_URL,
  SOURCE_IDS,
  YUMA_URL,
  azPrecinctCommitteemenPeriod,
  extractGilaOrderPdfUrl,
  parseCochisePrecinctCommitteemen,
  parseGilaPrecinctCommitteemen,
  parseGreenleePrecinctCommitteemen,
  parseLaPazPrecinctCommitteemen,
  parseMaricopaPrecinctCommitteemen,
  parsePimaPrecinctCommitteemen,
  parsePinalPrecinctCommitteemen,
  parseYumaPrecinctCommitteemen,
  readAzGilaPrecinctCommitteemen,
  readAzMaricopaPrecinctCommitteemen,
  readAzPimaPrecinctCommitteemen,
} from './az-precinct-committeemen.ts';
import type { YumaPageBorders } from './az-precinct-committeemen.ts';
import { isPublicPartyReader, officialPartyLabel } from './official-affiliation.ts';
import { rowCarriesContact } from './types.ts';
import type { PdfItem } from './va.ts';

const DAY = '2026-12-27';
const FIXTURES = join(import.meta.dirname, '__fixtures__', 'az-precinct-committeemen');

async function loadJsonFixture<T>(name: string): Promise<T> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return JSON.parse(Buffer.from(bytes).toString('utf8')) as T;
}

async function loadTextFixture(name: string): Promise<string> {
  const { bytes } = await readSavedSample(join(FIXTURES, name));
  return Buffer.from(bytes).toString('utf8');
}

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

function makeStreamContext(
  handler: (req: FetchRequest) => {
    readonly status?: number | undefined;
    readonly bytes?: Uint8Array | undefined;
    readonly result?: Exclude<StreamResult, { kind: 'streamed' }> | undefined;
  },
  today = DAY,
): RunContext {
  return {
    today,
    fetcher: {
      stream: async (
        req: FetchRequest,
        consume: (body: Readable, meta: StreamMeta) => Promise<'done' | 'abort'>,
      ): Promise<StreamResult> => {
        const res = handler(req);
        if (res.result !== undefined) return res.result;
        const body = res.bytes ?? new Uint8Array();
        const status = res.status ?? 200;
        const meta: StreamMeta = {
          status,
          contentType: 'application/pdf',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: body.byteLength,
        };
        const decision = await consume(Readable.from([body]), meta);
        return {
          kind: 'streamed',
          finalUrl: req.url,
          status,
          bytes: body.byteLength,
          aborted: decision === 'abort',
        };
      },
    },
  } as unknown as RunContext;
}

describe('Arizona precinct committeemen (eight counties)', () => {
  it('registers all eight counties in playbook order and excludes every key from isPublicPartyReader', () => {
    expect(SOURCE_IDS).toEqual([
      'az-maricopa-precinct-committeemen',
      'az-pima-precinct-committeemen',
      'az-pinal-precinct-committeemen',
      'az-cochise-precinct-committeemen',
      'az-yuma-precinct-committeemen',
      'az-gila-precinct-committeemen',
      'az-la-paz-precinct-committeemen',
      'az-greenlee-precinct-committeemen',
    ]);
    expect(AZ_PRECINCT_COMMITTEEMEN_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    for (const key of SOURCE_IDS) {
      expect(isPublicPartyReader(key), key).toBe(false);
    }
  });

  it('enforces the A.R.S. § 16-822 term period window through 2028-10-01', () => {
    expect(azPrecinctCommitteemenPeriod('2026-04-30')).toBe(false);
    expect(azPrecinctCommitteemenPeriod('2026-05-01')).toBe(true);
    expect(azPrecinctCommitteemenPeriod('2026-12-27')).toBe(true);
    expect(azPrecinctCommitteemenPeriod('2028-09-30')).toBe(true);
    expect(azPrecinctCommitteemenPeriod('2028-10-01')).toBe(false);
    expect(azPrecinctCommitteemenPeriod('not-a-date')).toBe(false);
  });

  it('parses Maricopa DEM, REP, and LBT cancellation exhibits without dropping street-named precincts or suffixes', () => {
    const demPage: PdfItem[] = [
      item(211, 717, 'Maricopa County Elections Department'),
      item(168, 703, 'Primary Election, July 21, 2026 - ELECTIONS TO BE CANCELLED'),
      item(31, 638, 'Party'),
      item(88, 638, 'LD'),
      item(134, 638, 'Prec #'),
      item(175, 638, 'Precinct Name'),
      item(353, 638, 'Candidate Name'),
      item(33, 624, 'DEM'),
      item(92, 624, '2'),
      item(137, 624, '0001'),
      item(175, 624, 'ACACIA'),
      item(353, 624, 'ASHLEY, KEVIN'),
      // Street-like precinct names must NOT falsely trip the street-address PII heuristic
      item(33, 610, 'DEM'),
      item(92, 610, '4'),
      item(137, 610, '0111'),
      item(175, 610, 'CARRIAGE LANE'),
      item(353, 610, 'GEHLKER, CHRISTOPHER. (CHRIS). ROBERT'),
      item(33, 596, 'DEM'),
      item(92, 596, '5'),
      item(137, 596, '0785'),
      item(175, 596, 'ST FRANCIS'),
      item(353, 596, `QUINTANILLA, CESAR "JEREMY' JEREMY`),
    ];
    const repPage: PdfItem[] = [
      item(211, 717, 'Maricopa County Elections Department'),
      item(34, 624, 'REP'),
      item(92, 624, '2'),
      item(137, 624, '0762'),
      item(175, 624, 'SONORAN'),
      item(353, 624, 'ALLEN JR, JOHN F.'),
      item(34, 610, 'REP'),
      item(92, 610, '2'),
      item(137, 610, '0762'),
      item(175, 610, 'SONORAN'),
      item(353, 610, 'ALLEN III, JOHN F.'),
      item(34, 596, 'REP'),
      item(92, 596, '24'),
      item(137, 596, '0717'),
      item(175, 596, 'SAHUARO RANCH'),
      item(353, 596, 'FURNISS, NALAN NONE D.'),
    ];
    const lbtPage: PdfItem[] = [
      item(211, 717, 'Maricopa County Elections Department'),
      item(34, 624, 'LBT'),
      item(92, 624, '3'),
      item(137, 624, '0716'),
      item(175, 624, 'SAGUARO'),
      item(353, 624, 'MUELLER, GABRIEL M'),
    ];

    const res = parseMaricopaPrecinctCommitteemen(
      [
        { party: 'democratic', sourceUrl: MARICOPA_DEM_URL, pages: [demPage] },
        { party: 'republican', sourceUrl: MARICOPA_REP_URL, pages: [repPage] },
        { party: 'libertarian', sourceUrl: MARICOPA_LBT_URL, pages: [lbtPage] },
      ],
      DAY,
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.documents).toBe(3);
    expect(res.counts.unread).toBe(0);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows).toHaveLength(7);

    // Father/son in same precinct stay distinct (Jr. vs III)
    const sonoran = res.rows.filter((r) => r.seat === '0762: SONORAN');
    expect(sonoran.map((r) => r.holder?.full)).toEqual(['John F. Allen, III', 'John F. Allen, Jr']);

    // Street-like precinct names preserved cleanly with zero PII
    expect(res.rows.some((r) => r.seat === '0111: CARRIAGE LANE')).toBe(true);
    expect(res.rows.some((r) => r.seat === '0785: ST FRANCIS')).toBe(true);

    // Every row is a party post with termStart/termEnd and zero VTD key or PII
    for (const row of res.rows) {
      expect(row.unit.kind).toBeNull();
      expect(row.officeTitle).toBe('Precinct Committeeman');
      expect(row.selection).toBe('elected');
      expect(row.termStart).toBe(AZ_PRECINCT_TERM_START);
      expect(row.termEnd).toBe(AZ_PRECINCT_TERM_END);
      expect(rowCarriesContact(row)).toBe(false);
      expect(officialPartyLabel(row)).toBeNull();
      expect(JSON.stringify(row)).not.toContain('tiger:vtd:');

      // Stored directory holder preserves party for all recognized parties (including Libertarian)
      const stored = directoryHolderOf(row);
      expect(stored?.roster_party).toBe(row.party);
    }
  });

  it('holds 2020 VTD precinct matches as precinct_vtd_unverified and matches current non-VTD precincts', () => {
    const demPage: PdfItem[] = [
      item(211, 717, 'Maricopa County Elections Department'),
      item(33, 624, 'DEM'),
      item(92, 624, '2'),
      item(137, 624, '0001'),
      item(175, 624, 'ACACIA'),
      item(353, 624, 'ASHLEY, KEVIN'),
    ];
    const res = parseMaricopaPrecinctCommitteemen(
      [{ party: 'democratic', sourceUrl: MARICOPA_DEM_URL, pages: [demPage] }],
      DAY,
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    const row = res.rows[0];
    if (row === undefined) throw new Error('expected row');
    const stored = directoryHolderOf(row);
    if (stored === null) throw new Error('expected stored holder');

    const unitKey = matchDirectoryUnit(stored, [
      {
        source_key: 'party:AZ:04013:democratic',
        kind: 'party',
        name: 'Maricopa County Democratic Party',
        state: 'AZ',
      },
      {
        source_key: 'tiger:county:04013',
        kind: 'county',
        name: 'Maricopa County',
        state: 'AZ',
      },
    ]);
    expect(unitKey).toBe('party:AZ:04013:democratic');

    // Against a 2020 VTD placeholder office, main holds it back as precinct_vtd_unverified
    const vtdPlacement = matchPartyOffice({
      officeTitle: stored.office_title,
      seat: stored.seat,
      unitName: 'Maricopa County Democratic Party',
      unitOffices: [
        {
          slug: 'az-maricopa-dem-pc-vtd-0001',
          jurisdictionKey: 'party:AZ:04013:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'az-maricopa-dem-pc-vtd-0001',
          {
            title: 'Maricopa County Democratic Party Precinct Committeeman, Precinct 0001 ACACIA',
            placeholder: true,
            district_key: 'tiger:vtd:040130001',
          },
        ],
      ]),
    });
    expect(vtdPlacement).toEqual({
      listed: 'precinct_vtd_unverified',
      matchedSlug: 'az-maricopa-dem-pc-vtd-0001',
    });

    // Against a current (non-2020-VTD) precinct office, it matches cleanly by number and name
    const currentPlacement = matchPartyOffice({
      officeTitle: stored.office_title,
      seat: stored.seat,
      unitName: 'Maricopa County Democratic Party',
      unitOffices: [
        {
          slug: 'az-maricopa-dem-pc-2026-0001',
          jurisdictionKey: 'party:AZ:04013:democratic',
          officeTypeId: 'party-precinct-committee',
          seats: 1,
          label: null,
        },
      ],
      records: new Map([
        [
          'az-maricopa-dem-pc-2026-0001',
          {
            title: 'Maricopa County Democratic Party Precinct Committeeman, Precinct 0001 ACACIA',
            placeholder: true,
            district_key: 'az:maricopa:precinct:0001',
          },
        ],
      ]),
    });
    expect(currentPlacement).toEqual({
      slug: 'az-maricopa-dem-pc-2026-0001',
      seat: '0001: ACACIA',
    });
  });

  it('parses Pima Matter 21233 tables across all four parties while stripping Address/Phone/Email columns', () => {
    const page1: PdfItem[] = [
      item(180, 740, 'Pima County Board of Supervisors - Matter 21233'),
      item(36, 700, 'Precinct'),
      item(110, 700, 'Party'),
      item(190, 700, 'Candidate Name'),
      item(360, 700, 'Residential Address'),
      item(500, 700, 'Phone'),
      item(36, 680, '001'),
      item(110, 680, 'DEM'),
      item(190, 680, 'RIVERA, ELENA M'),
      item(360, 680, '1234 E Speedway Blvd Tucson AZ 85719'),
      item(500, 680, '520-555-0101'),
      item(36, 665, '014'),
      item(110, 665, 'REP'),
      item(190, 665, 'CARTER, SAMUEL'),
      item(360, 665, 'PO Box 4422 Tucson AZ 85717'),
      item(500, 665, 'sam@example.test'),
      item(36, 650, '120'),
      item(110, 650, 'LBT'),
      item(190, 650, 'Hannah Brooks'),
      item(360, 650, '900 N Oracle Rd'),
      item(36, 635, '204'),
      item(110, 635, 'GRN'),
      item(190, 635, 'Devon Morales'),
      item(360, 635, '455 S Stone Ave'),
    ];
    const res = parsePimaPrecinctCommitteemen([page1], DAY, PIMA_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows).toHaveLength(4);
    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', '001', 'Elena M Rivera'],
      ['green', '204', 'Devon Morales'],
      ['libertarian', '120', 'Hannah Brooks'],
      ['republican', '014', 'Samuel Carter'],
    ]);
    for (const row of res.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/Speedway|520-555|PO Box|example\.test|Oracle|Stone/i);
      expect(directoryHolderOf(row)?.roster_party).toBe(row.party);
    }
  });

  it('parses Pinal two-column resolution without skipping the right column when closing text starts in the left column', () => {
    const page: PdfItem[] = [
      item(224, 746, 'RESOLUTION NO. 052726-ED'),
      // Left column
      item(72, 709, 'Precinct #132:'),
      item(72, 686, 'Michael O. Johnson (DEM)'),
      item(72, 672, 'And are the only persons to have done so'),
      item(72, 658, 'NOW THEREFORE BE IT RESOLVED by the County of Pinal as follows:'),
      // Right column (precincts above the closing paragraph must still be parsed!)
      item(324, 709, 'Precinct #134:'),
      item(324, 686, 'Lisa Horne (REP)'),
      item(324, 672, 'Precinct #135:'),
      item(324, 658, 'No Candidates'),
      item(324, 644, 'Precinct #138:'),
      item(324, 630, 'Christopher Gunter (LIB)'),
    ];
    const res = parsePinalPrecinctCommitteemen([page], DAY, PINAL_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', '132', 'Michael O. Johnson'],
      ['libertarian', '138', 'Christopher Gunter'],
      ['republican', '134', 'Lisa Horne'],
    ]);
  });

  it('beats the Cochise running header trap (Democratic on all pages, party switches on sections 2 and 3) and drops City/State/ZIP', () => {
    // Section 1 (Democratic): precincts 01 -> 55
    const demPage1: PdfItem[] = [
      item(13, 580, 'Current as of 12/11/2026'),
      item(295, 580, '2026-2028 Democratic Precinct Committeemen'),
      item(700, 580, 'Cochise County, AZ'),
      item(15, 537, 'Prec #'),
      item(32, 537, 'Prec. Name'),
      item(135, 537, 'NTE'),
      item(175, 537, 'Last Name'),
      item(254, 537, 'First Name'),
      item(315, 539, 'Middle'),
      item(368, 537, 'City'),
      item(421, 537, 'State'),
      item(460, 538, 'ZIP'),
      item(15, 522, '01'),
      item(32, 522, 'BE BENSON'),
      item(143, 522, '4'),
      item(158, 523, 'Hernandez'),
      item(251, 523, 'Belinda'),
      item(318, 523, 'M'),
      item(340, 523, 'Benson'),
      item(423, 523, 'AZ'),
      item(450, 523, '85602'),
      // Street-like precinct name ST DAVID must NOT be dropped
      item(15, 500, '24'),
      item(32, 500, 'ST DAVID'),
      item(143, 500, '3'),
      item(158, 500, 'White'),
      item(251, 500, 'Laura'),
      item(340, 500, 'St. David'),
      item(423, 500, 'AZ'),
      item(450, 500, '85630'),
      item(15, 480, '55'),
      item(32, 480, 'MONTEZUMA'),
      item(143, 480, '1'),
      item(382, 26, 'Page 7'),
    ];
    // Section 2 (Libertarian — page STILL prints "Democratic" in top header!)
    const lbtPage: PdfItem[] = [
      item(13, 759, 'Current as of 12/11/2026'),
      item(503, 759, '2026-2028 Democratic Precinct Committeemen'),
      item(1125, 759, 'Cochise County, AZ'),
      item(188, 728, 'Last Name'),
      item(264, 728, 'First Name'),
      item(333, 729, 'Middle'),
      item(384, 728, 'City'),
      item(433, 728, 'State'),
      item(478, 728, 'ZIP'),
      item(15, 713, 'Prec #'),
      item(31, 713, 'Prec. Name'),
      item(161, 713, 'NTE'),
      item(15, 697, '01'),
      item(31, 697, 'BE BENSON'),
      item(166, 697, '1'),
      item(15, 680, '47'),
      item(31, 680, 'WI KANSAS SETTLEMENT'),
      item(166, 680, '1'),
      item(179, 680, 'Yokem'),
      item(261, 680, 'Brice'),
      item(362, 680, 'Willcox'),
      item(435, 680, 'AZ'),
      item(464, 680, '85643'),
      item(15, 660, '55'),
      item(31, 660, 'MONTEZUMA'),
      item(166, 660, '0'),
      item(597, 26, 'Page 9'),
    ];
    // Section 3 (Republican — page STILL prints "Democratic" in top header!)
    const repPage: PdfItem[] = [
      item(13, 759, 'Current as of 12/11/2026'),
      item(509, 759, '2026-2028 Democratic Precinct Committeemen'),
      item(1130, 759, 'Cochise County, AZ'),
      item(376, 751, 'M'),
      item(27, 745, '#'),
      item(49, 745, 'Precinct Name'),
      item(168, 744, 'NTE'),
      item(222, 744, 'Last Name'),
      item(309, 744, 'First Name'),
      item(412, 744, 'City'),
      item(496, 744, 'ZIP'),
      item(27, 729, '1'),
      item(49, 729, 'BE BENSON'),
      item(176, 729, '7'),
      item(198, 729, 'Brooks'),
      item(307, 729, 'Ron'),
      item(390, 729, 'Benson'),
      item(459, 729, 'AZ'),
      item(483, 729, '85602'),
      item(24, 710, '34'),
      item(49, 710, 'SV HOPI'),
      item(198, 710, 'Gowan Sr.'),
      item(307, 710, 'David'),
      item(390, 710, 'Sierra Vista'),
      item(459, 710, 'AZ'),
      item(483, 710, '85635'),
      item(24, 695, '34'),
      item(49, 695, 'SV HOPI'),
      item(198, 695, 'Gowan Jr.'),
      item(307, 695, 'David'),
      item(390, 695, 'Sierra Vista'),
      item(459, 695, 'AZ'),
      item(483, 695, '85635'),
      item(595, 26, 'Page 13'),
    ];

    const res = parseCochisePrecinctCommitteemen([demPage1, lbtPage, repPage], DAY, COCHISE_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', '01: BE BENSON', 'Belinda M Hernandez'],
      ['democratic', '24: ST DAVID', 'Laura White'],
      ['libertarian', '47: WI KANSAS SETTLEMENT', 'Brice Yokem'],
      ['republican', '01: BE BENSON', 'Ron Brooks'],
      ['republican', '34: SV HOPI', 'David Gowan, Jr.'],
      ['republican', '34: SV HOPI', 'David Gowan, Sr.'],
    ]);
    // Zero City/State/ZIP leakage
    for (const row of res.rows) {
      expect(row.asOf).toBe('2026-12-11');
      expect(row.holder?.full).not.toMatch(/Benson|Willcox|Sierra Vista|856/i);
      expect(row.quote).not.toMatch(/85602|85630|85643|85635|Sierra Vista/i);
    }
  });

  it('assigns Yuma vertically centered merged precinct cells accurately using horizontal borders', () => {
    const page: PdfItem[] = [
      item(256, 773, 'ATTACHMENT A'),
      item(50, 738, 'REPUBLICAN PRECINCT COMMITTEEMEN'),
      // Right column: Precinct 25 centered at y=729 covers y=744..699; Precinct 26 at y=592 covers y=684..578
      item(410, 744, 'Chris Tennant'),
      item(334, 729, 'Precinct 25'),
      item(410, 729, 'Connie Quartuccio'),
      item(342, 714, '18 Seats'),
      item(410, 699, 'Jacob Fletcher'),
      item(410, 684, 'Joseph Corby'),
      item(334, 592, 'Precinct 26'),
      item(410, 578, 'David Hansen'),
      // Left column: multi-word quoted nickname normalized cleanly
      item(49, 651, 'Precinct 6'),
      item(122, 651, 'Maria "La Consejera" Guzman'),
    ];
    const res = parseYumaPrecinctCommitteemen([page], DAY, {
      sourceUrl: YUMA_URL,
      borders: [{ leftYs: [660, 630], rightYs: [755.5, 694.9, 482.9] }],
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['republican', '25', 'Chris Tennant'],
      ['republican', '25', 'Connie Quartuccio'],
      ['republican', '25', 'Jacob Fletcher'],
      ['republican', '26', 'David Hansen'],
      ['republican', '26', 'Joseph Corby'],
      ['republican', '6', 'Maria Guzman'],
    ]);
  });

  it('extracts Gila Order PDF link on same host only and parses Gila Attachment A rows including typo repairs', () => {
    const html = `
      <a href="/gilacdocs/2026/REGULAR/20260602_733/10110_Order%20to%20Cancel%20Precinct%20Elections%20and%20Appoint%20Precinct%20Committeemen%20%2726.pdf">Order</a>
      <a href="/gilacdocs/2026/REGULAR/20260602_733/10110_ARS%2016-410.pdf">ARS 16-410</a>
    `;
    expect(extractGilaOrderPdfUrl(html)).toBe(
      'https://public.destinyhosted.com/gilacdocs/2026/REGULAR/20260602_733/10110_Order%20to%20Cancel%20Precinct%20Elections%20and%20Appoint%20Precinct%20Committeemen%20%2726.pdf',
    );
    expect(extractGilaOrderPdfUrl('<a href="https://evil.example/Order.pdf">Order</a>')).toBeNull();

    const page2: PdfItem[] = [
      item(180, 625, 'Gila County Democratic Precinct Committeemen'),
      item(229, 612, 'Connie Cockrell, Chairperson'),
      item(72, 569, 'Globe 4'),
      item(258, 569, 'Polenz, Jeanne'),
      item(258, 550, 'TOTAL 1'),
      item(180, 500, 'Gila County Republican Precinct Committeemen'),
      item(72, 460, 'Payson #3'),
      item(258, 460, 'Dean. Richard'),
      item(72, 445, 'Payson #5'),
      item(258, 445, 'Christy,Gayle'),
    ];
    const res = parseGilaPrecinctCommitteemen([page2], DAY, GILA_ITEM_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', 'Globe 4', 'Jeanne Polenz'],
      ['republican', 'Payson 3', 'Richard Dean'],
      ['republican', 'Payson 5', 'Gayle Christy'],
    ]);
  });

  it('parses La Paz comma-separated names including wrapped continuation lines', () => {
    const page: PdfItem[] = [
      item(171, 732, 'LA PAZ COUNTY 2026-2028'),
      item(92, 671, 'LA PAZ COUNTY DEMOCRAT PRECINCT COMMITTEEMAN'),
      item(22, 590, '#51 Parker'),
      item(147, 590, '7'),
      item(223, 590, '6'),
      item(264, 590, 'Karen Sellers'),
      item(22, 498, '#58 Quartzsite 2'),
      item(147, 498, '3'),
      item(262, 498, 'Monica Timberlake, Shanana "Rain" Golden Bear'),
      item(90, 355, 'LA PAZ COUNTY REPUBLICAN PRECINCT COMMITTEEMAN'),
      item(22, 275, '#51 Parker'),
      item(144, 275, '10'),
      item(262, 275, 'Mesena Tunnell-Gilbert, Hollie Lucas,'),
      item(262, 260, 'Blake Gilbert, Samuel Davis'),
      item(15, 17, 'H:\\PRECINCT COMMITTEEMAN\\2026\\26-28 ELECT-APPOINTED PCs'),
      item(549, 17, '10/5/2026'),
    ];
    const res = parseLaPazPrecinctCommitteemen([page], DAY, LA_PAZ_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', '51: Parker', 'Karen Sellers'],
      ['democratic', '58: Quartzsite 2', 'Monica Timberlake'],
      ['democratic', '58: Quartzsite 2', 'Shanana "Rain" Golden Bear'],
      ['republican', '51: Parker', 'Blake Gilbert'],
      ['republican', '51: Parker', 'Hollie Lucas'],
      ['republican', '51: Parker', 'Mesena Tunnell-Gilbert'],
      ['republican', '51: Parker', 'Samuel Davis'],
    ]);
    expect(res.rows[0]?.asOf).toBe('2026-10-05');
  });

  it('parses Greenlee rosters while stripping Address column, Phone # overflow page, and wrapped middle names', () => {
    const demPage: PdfItem[] = [
      item(392, 581, 'Greenlee County'),
      item(344, 565, 'Democrat Precinct Committeemen'),
      item(158, 511, 'Appoint Date'),
      item(314, 511, 'Term'),
      item(601, 511, 'Address'),
      item(225, 413, 'Precinct 3 - Clifton (3 seats)'),
      item(5, 398, 'Breen, Susan - Chairman'),
      item(191, 398, '4/21/2026'),
      item(511, 398, 'P.O. Box 152, Clifton 85533'),
      item(5, 383, 'Vacant'),
    ];
    const repPage1: PdfItem[] = [
      item(318, 589, 'Greenlee County'),
      item(258, 566, 'REPUBLICAN Precinct Committemen'),
      item(172, 527, 'Appoint Date'),
      item(599, 527, 'Address'),
      item(331, 280, 'Precinct 5 - York/Sheldon (2 seats)'),
      item(5, 265, 'Martinez-McCormick, Mary'),
      item(183, 257, '4/21/2026'),
      item(519, 257, '388300 AZ 75 Duncan AZ'),
      item(5, 250, 'Alyce'),
    ];
    const repPage2PhoneOnly: PdfItem[] = [item(43, 527, 'Phone #'), item(5, 250, '602-555-0199')];

    const res = parseGreenleePrecinctCommitteemen(
      [
        { party: 'democratic', sourceUrl: GREENLEE_DEM_URL, pages: [demPage] },
        { party: 'republican', sourceUrl: GREENLEE_REP_URL, pages: [repPage1, repPage2PhoneOnly] },
      ],
      DAY,
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full, r.role])).toEqual([
      ['democratic', '3: Clifton', 'Susan Breen', 'Chairman'],
      ['republican', '5: York/Sheldon', 'Mary Alyce Martinez-McCormick', null],
    ]);
    for (const row of res.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/Box 152|388300|602-555/i);
    }
  });

  it('rejects disguised HTML error responses on PDF endpoints and reports 403 refusals cleanly', async () => {
    const htmlCtx = makeStreamContext(() => ({
      status: 200,
      bytes: new TextEncoder().encode('<html><body>Error</body></html>'),
    }));
    const maricopaRes = await readAzMaricopaPrecinctCommitteemen(htmlCtx);
    expect(maricopaRes).toEqual({
      kind: 'fetch_error',
      directory: 'az-maricopa-precinct-committeemen',
      url: MARICOPA_DEM_URL,
    });

    const refusedCtx = makeStreamContext(() => ({
      result: { kind: 'challenge', status: 403 },
    }));
    const pimaRes = await readAzPimaPrecinctCommitteemen(refusedCtx);
    expect(pimaRes).toEqual({
      kind: 'refused',
      directory: 'az-pima-precinct-committeemen',
      url: PIMA_URL,
      status: 403,
    });

    const gilaMissingLinkCtx = makeStreamContext(() => ({
      status: 200,
      bytes: new TextEncoder().encode('<html><body>No attachments</body></html>'),
    }));
    const gilaRes = await readAzGilaPrecinctCommitteemen(gilaMissingLinkCtx);
    expect(gilaRes).toEqual({
      kind: 'not_found',
      directory: 'az-gila-precinct-committeemen',
      url: GILA_ITEM_URL,
    });
  });

  it('parses Pima split Last/First/MI columns across multiple pages and reports streamed HTTP 403 Akamai refusals cleanly', async () => {
    const page1: PdfItem[] = [
      item(180, 740, 'Pima County Board of Supervisors - Matter 21233'),
      item(36, 700, 'Precinct Number'),
      item(120, 700, 'Political Party'),
      item(200, 700, 'Last Name'),
      item(280, 700, 'First Name'),
      item(350, 700, 'MI'),
      item(390, 700, 'Residential Address'),
      item(520, 700, 'Email'),
      item(36, 680, '007'),
      item(120, 680, 'Democratic'),
      item(200, 680, 'ALVAREZ'),
      item(280, 680, 'MARIA'),
      item(350, 680, 'E'),
      item(390, 680, '100 W Congress St Tucson AZ 85701'),
      item(520, 680, 'maria@example.test'),
    ];
    const page2: PdfItem[] = [
      item(36, 700, '088'),
      item(120, 700, 'Republican'),
      item(200, 700, 'WALKER'),
      item(280, 700, 'THOMAS'),
      item(350, 700, 'J'),
      item(390, 700, '200 N Stone Ave Tucson AZ 85701'),
      item(520, 700, 'tom@example.test'),
    ];
    const res = parsePimaPrecinctCommitteemen([page1, page2], DAY, PIMA_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(0);
    expect(res.rows.map((r) => [r.party, r.seat, r.holder?.full])).toEqual([
      ['democratic', '007', 'Maria E Alvarez'],
      ['republican', '088', 'Thomas J Walker'],
    ]);
    for (const row of res.rows) {
      expect(rowCarriesContact(row)).toBe(false);
      expect(row.quote).not.toMatch(/Congress|Stone|example\.test|85701/i);
    }

    const akamai403Ctx = makeStreamContext(() => ({
      status: 403,
      bytes: new TextEncoder().encode(
        "<HTML><HEAD><TITLE>Access Denied</TITLE></HEAD><BODY>You don't have permission</BODY></HTML>",
      ),
    }));
    expect(await readAzPimaPrecinctCommitteemen(akamai403Ctx)).toEqual({
      kind: 'refused',
      directory: 'az-pima-precinct-committeemen',
      url: PIMA_URL,
      status: 403,
    });
  });

  it('verifies real Maricopa DEM, REP, and LBT cancellation exhibit fixtures with zero unread or PII', async () => {
    const [demPages, repPages, lbtPages] = await Promise.all([
      loadJsonFixture<readonly (readonly PdfItem[])[]>('maricopa-dem-2026.items.json'),
      loadJsonFixture<readonly (readonly PdfItem[])[]>('maricopa-rep-2026.items.json'),
      loadJsonFixture<readonly (readonly PdfItem[])[]>('maricopa-lbt-2026.items.json'),
    ]);

    const res = parseMaricopaPrecinctCommitteemen(
      [
        { party: 'democratic', sourceUrl: MARICOPA_DEM_URL, pages: demPages },
        { party: 'republican', sourceUrl: MARICOPA_REP_URL, pages: repPages },
        { party: 'libertarian', sourceUrl: MARICOPA_LBT_URL, pages: lbtPages },
      ],
      DAY,
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.documents).toBe(3);
    expect(res.counts.unread).toBe(0);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.filter((r) => r.party === 'libertarian')).toHaveLength(11);
    expect(res.rows.some((r) => r.party === 'democratic' && r.seat === '0111: CARRIAGE LANE')).toBe(
      true,
    );
    expect(res.rows.some((r) => r.party === 'democratic' && r.seat === '0785: ST FRANCIS')).toBe(
      true,
    );
    expect(
      res.rows.some(
        (r) =>
          r.party === 'democratic' &&
          r.seat === '0658: PORTOBELLO' &&
          r.holder?.full === 'Christopher "Adams" Adam Windes, II',
      ),
    ).toBe(true);
    expect(
      res.rows.some(
        (r) =>
          r.party === 'republican' &&
          r.seat === '0717: SAHUARO RANCH' &&
          r.holder?.full === 'Nalan D. Furniss',
      ),
    ).toBe(true);
    expect(
      res.rows.some(
        (r) =>
          r.party === 'republican' &&
          r.seat === '0954: MEDLOCK' &&
          r.holder?.full === 'Shirley Leach',
      ),
    ).toBe(true);
    for (const row of res.rows) {
      expect(row.termStart).toBe(AZ_PRECINCT_TERM_START);
      expect(row.termEnd).toBe(AZ_PRECINCT_TERM_END);
      expect(rowCarriesContact(row)).toBe(false);
      expect(JSON.stringify(row)).not.toContain('tiger:vtd:');
    }
  });

  it('verifies real Pinal Resolution No. 052726-ED fixture across DEM, REP, LIB and closing columns', async () => {
    const pages = await loadJsonFixture<readonly (readonly PdfItem[])[]>(
      'pinal-052726-ed.items.json',
    );
    const res = parsePinalPrecinctCommitteemen(pages, DAY, PINAL_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.unread).toBe(0);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.some((r) => r.party === 'democratic')).toBe(true);
    expect(res.rows.some((r) => r.party === 'republican')).toBe(true);
    expect(res.rows.some((r) => r.party === 'libertarian' && r.seat === '70')).toBe(true);
    for (const row of res.rows) {
      expect(row.termStart).toBe(AZ_PRECINCT_TERM_START);
      expect(row.termEnd).toBe(AZ_PRECINCT_TERM_END);
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('verifies real Cochise party-switch fixture where every page header says Democratic while party switches on pages 8 and 10', async () => {
    const pages = await loadJsonFixture<readonly (readonly PdfItem[])[]>(
      'cochise-2026-2028.items.json',
    );
    // Confirm the real-file trap: EVERY excerpt page repeats "Democratic" in the top running header!
    for (const page of pages) {
      expect(page.some((i) => /2026-2028 Democratic Precinct Committeemen/i.test(i.str))).toBe(
        true,
      );
    }

    const res = parseCochisePrecinctCommitteemen(pages, DAY, COCHISE_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.unread).toBe(0);
    expect(res.counts.droppedContact).toBe(0);

    const dem = res.rows.filter((r) => r.party === 'democratic');
    const lbt = res.rows.filter((r) => r.party === 'libertarian');
    const rep = res.rows.filter((r) => r.party === 'republican');

    expect(
      dem.some((r) => r.seat === '01: BE BENSON' && r.holder?.full === 'Belinda M Hernandez'),
    ).toBe(true);
    expect(dem.some((r) => r.seat === '24: ST DAVID')).toBe(true);
    expect(
      dem.some((r) => r.seat === '52: THREE CANYONS' && r.holder?.full === 'Joan Lancaster'),
    ).toBe(true);
    expect(lbt.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['33: SV ESTATES', 'Eli Dalton-Webb'],
      ['47: WI KANSAS SETTLEMENT', 'Brice Yokem'],
    ]);
    expect(rep.some((r) => r.seat === '01: BE BENSON' && r.holder?.full === 'Ron Brooks')).toBe(
      true,
    );
    expect(rep.some((r) => r.seat === '53: GREENBUSH' && r.holder?.full === 'Lloyd Bias')).toBe(
      true,
    );
    expect(rep.some((r) => r.seat === '54: PARKER' && r.holder?.full === 'Dorothy Spain')).toBe(
      true,
    );
    for (const row of res.rows) {
      expect(row.asOf).toBe('2026-12-11');
      expect(row.termStart).toBe(AZ_PRECINCT_TERM_START);
      expect(row.termEnd).toBe(AZ_PRECINCT_TERM_END);
      expect(rowCarriesContact(row)).toBe(false);
    }
  });

  it('verifies full real Yuma Attachment A fixture (196 rows: 106 DEM, 4 LBT, 86 REP) with exact cell borders', async () => {
    const fixture = await loadJsonFixture<{
      readonly pages: readonly (readonly PdfItem[])[];
      readonly borders: readonly YumaPageBorders[];
    }>('yuma-attachment-a.items.json');
    const res = parseYumaPrecinctCommitteemen(fixture.pages, DAY, {
      sourceUrl: YUMA_URL,
      borders: fixture.borders,
    });
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.unread).toBe(0);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows).toHaveLength(196);
    expect(res.rows.filter((r) => r.party === 'democratic')).toHaveLength(106);
    expect(res.rows.filter((r) => r.party === 'libertarian')).toHaveLength(4);
    expect(res.rows.filter((r) => r.party === 'republican')).toHaveLength(86);
    expect(
      res.rows.some(
        (r) => r.party === 'democratic' && r.seat === '39' && r.holder?.full === 'Maria Guzman',
      ),
    ).toBe(true);
    expect(
      res.rows.some(
        (r) => r.party === 'republican' && r.seat === '25' && r.holder?.full === 'Chris Tennant',
      ),
    ).toBe(true);
    expect(
      res.rows.some(
        (r) => r.party === 'republican' && r.seat === '26' && r.holder?.full === 'Joseph Corby',
      ),
    ).toBe(true);
  });

  it('verifies real Gila agenda item 10110 HTML link extraction and full Order Attachment A fixture (113 rows: 12 DEM, 101 REP)', async () => {
    const html = await loadTextFixture('gila-item-10110.html');
    const orderUrl = extractGilaOrderPdfUrl(html);
    expect(orderUrl).toBe(
      'https://public.destinyhosted.com/gilacdocs/2026/REGULAR/20260602_733/10110_Order%20to%20Cancel%20Precinct%20Elections%20and%20Appoint%20Precinct%20Committeemen%20%2726.pdf',
    );

    const pages = await loadJsonFixture<readonly (readonly PdfItem[])[]>(
      'gila-order-2026-06-02.items.json',
    );
    const res = parseGilaPrecinctCommitteemen(pages, DAY, orderUrl ?? GILA_ITEM_URL);
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.counts.unread).toBe(0);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows).toHaveLength(113);
    expect(res.rows.filter((r) => r.party === 'democratic')).toHaveLength(12);
    expect(res.rows.filter((r) => r.party === 'republican')).toHaveLength(101);
    expect(
      res.rows.some(
        (r) =>
          r.party === 'republican' && r.seat === 'Payson 3' && r.holder?.full === 'Richard Dean',
      ),
    ).toBe(true);
    expect(
      res.rows.some(
        (r) =>
          r.party === 'republican' && r.seat === 'Payson 5' && r.holder?.full === 'Gayle Christy',
      ),
    ).toBe(true);
    // Same person listed in two separate precincts stays distinct by precinct seat
    expect(res.rows.filter((r) => r.holder?.full === 'Denise Bacon').map((r) => r.seat)).toEqual([
      'Payson 1',
      'Payson 6',
    ]);
  });

  it('verifies full real La Paz Exhibit A fixture (22 rows: 8 DEM, 14 REP) and Greenlee PII-redacted fixtures (7 rows: 3 DEM, 4 REP)', async () => {
    const lpPages = await loadJsonFixture<readonly (readonly PdfItem[])[]>(
      'la-paz-26-28-pcs.items.json',
    );
    const lpRes = parseLaPazPrecinctCommitteemen(lpPages, DAY, LA_PAZ_URL);
    expect(lpRes.kind).toBe('ok');
    if (lpRes.kind !== 'ok') return;
    expect(lpRes.counts.unread).toBe(0);
    expect(lpRes.counts.droppedContact).toBe(0);
    expect(lpRes.rows).toHaveLength(22);
    expect(lpRes.rows.filter((r) => r.party === 'democratic')).toHaveLength(8);
    expect(lpRes.rows.filter((r) => r.party === 'republican')).toHaveLength(14);
    expect(
      lpRes.rows.filter((r) => r.party === 'republican' && r.seat === '51: Parker'),
    ).toHaveLength(8);
    expect(lpRes.rows[0]?.asOf).toBe('2026-10-05');

    const [grDemPages, grRepPages] = await Promise.all([
      loadJsonFixture<readonly (readonly PdfItem[])[]>('greenlee-dem-2026.items.json'),
      loadJsonFixture<readonly (readonly PdfItem[])[]>('greenlee-rep-2026.items.json'),
    ]);
    const grRes = parseGreenleePrecinctCommitteemen(
      [
        { party: 'democratic', sourceUrl: GREENLEE_DEM_URL, pages: grDemPages },
        { party: 'republican', sourceUrl: GREENLEE_REP_URL, pages: grRepPages },
      ],
      DAY,
    );
    expect(grRes.kind).toBe('ok');
    if (grRes.kind !== 'ok') return;
    expect(grRes.counts.unread).toBe(0);
    expect(grRes.counts.droppedContact).toBe(0);
    expect(grRes.rows).toHaveLength(7);
    expect(grRes.rows.map((r) => [r.party, r.seat, r.holder?.full, r.role])).toEqual([
      ['democratic', '3: Clifton', 'B. Waddell Reyes', null],
      ['democratic', '3: Clifton', 'Cassandra Lejoly', null],
      ['democratic', '3: Clifton', 'Susan Breen', 'Chairman'],
      ['republican', '5: York/Sheldon', 'Daniel Rees', null],
      ['republican', '5: York/Sheldon', 'Mary Alyce Martinez-McCormick', null],
      ['republican', '6: Duncan', 'Dale Sloan', null],
      ['republican', '6: Duncan', 'Terri Sloan', null],
    ]);
    for (const row of [...lpRes.rows, ...grRes.rows]) {
      expect(row.termStart).toBe(AZ_PRECINCT_TERM_START);
      expect(row.termEnd).toBe(AZ_PRECINCT_TERM_END);
      expect(rowCarriesContact(row)).toBe(false);
    }
  });
});
