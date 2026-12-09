import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PDFDocument, StandardFonts, degrees } from '@cantoo/pdf-lib';
import { AllowedFilingRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { expectNoPersonalData } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { RawPart } from '../../types.ts';
import {
  NH_LIST_STATUS,
  mergeCandidacy,
  nhHeading,
  nhListOfLabel,
  nhOfficeText,
  nhSos,
  parseNhLists,
} from './adapter.ts';
import { combineNhParts, headerColumns, inDropped, nhBodyParts, nhTextLayer } from './layout.ts';

const FIXTURES = join(import.meta.dirname, '__fixtures__');
const LIST = readFileSync(join(FIXTURES, 'nh-sos-2026-12-09.txt'));
const DOCS = 'https://mm.nh.gov/files/uploads/sos/docs/';
const GENERAL = 'General Election November 3, 2026: candidate list';

/** A text-layer part of the general list with these rows under the fixture's columns. */
function layerPart(rows: readonly string[], label: string = GENERAL): RawPart {
  return {
    url: `${DOCS}2026-ge-candidate-list.pdf`,
    label,
    fetchedAt: '2026-12-09T17:21:51.000Z',
    body: new TextEncoder().encode(['#PAGE\t1', '#COLUMNS\t24\t184\t304\t693', ...rows].join('\n')),
  };
}

/** A one-page PDF with these text items; `rotate` prints it in landscape, as the lists are. */
async function pdfOf(
  items: readonly { x: number; y: number; text: string }[],
  rotate = false,
): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  // Landscape either way: a wide page, or a tall one turned a quarter.
  const page = doc.addPage(rotate ? [612, 792] : [792, 612]);
  if (rotate) {
    page.setRotation(degrees(90));
  }
  for (const item of items) {
    // On a page turned a quarter clockwise, a displayed point (x, y from the top) is the page's
    // own point (y, x).
    page.drawText(item.text, {
      x: rotate ? item.y : item.x,
      y: rotate ? item.x : 612 - item.y,
      size: 6,
      font,
      ...(rotate ? { rotate: degrees(90) } : {}),
    });
  }
  return doc.save();
}

/** The lists' header and two candidates, as displayed: left edge and distance from the top. */
const TABLE = [
  { x: 24, y: 60, text: 'Candidate Name' },
  { x: 184, y: 60, text: 'Domicile' },
  { x: 304, y: 60, text: 'Candidate Address' },
  { x: 501, y: 60, text: 'City/State/Zip' },
  { x: 693, y: 60, text: 'Party' },
  { x: 24, y: 40, text: 'CANDIDATE LIST W/ ADDRESS - 09/17/2026' },
  { x: 24, y: 80, text: 'Governor' },
  { x: 24, y: 100, text: 'Fixture Person' },
  { x: 188, y: 100, text: 'TESTVILLE' },
  { x: 308, y: 100, text: '123 FIXTURE ST' },
  { x: 501, y: 100, text: 'TESTVILLE, ZZ 00000' },
  { x: 693, y: 100, text: 'DEM' },
  { x: 308, y: 110, text: 'PO BOX 1' },
];

describe('the New Hampshire candidate lists', () => {
  it('reads every candidate of the saved lists, with allow-listed fields only', () => {
    const result = parseNhLists(LIST);
    expect(result.errors).toBe(0);
    expect(result.statusLabels).toEqual([]);
    expect(result.rows).toHaveLength(16);
    for (const filing of result.rows) {
      expect(AllowedFilingRowSchema.parse(filing.row)).toEqual(filing.row);
      expect(filing.officeHint).toBeNull();
      expect(filing.row.filed_on).toBeNull();
    }
    expectNoPersonalData(result.rows);
    expect(JSON.stringify(result.rows)).not.toContain('TESTVILLE');
    const general = result.rows.filter((filing) => filing.row.election_date === '2026-11-03');
    expect(general).toHaveLength(10);
    expect(new Set(general.map((filing) => filing.row.status))).toEqual(new Set(['on_ballot']));
    expect(new Set(general.map((filing) => filing.electionKind))).toEqual(new Set(['general']));
  });

  it('names the office with its county and district', () => {
    const rows = parseNhLists(LIST).rows.map((filing) => filing.row);
    const villee = rows.find((row) => row.name === 'Stephen Villee');
    expect(villee).toMatchObject({
      office_text: 'Governor',
      district_text: null,
      jurisdiction_text: null,
      party: 'libertarian',
    });
    const brooks = rows.find((row) => row.name === 'Matthew Brooks');
    expect(brooks).toMatchObject({
      office_text: 'State Representative, Rockingham County District 9',
      district_text: 'Rockingham County District 9',
      jurisdiction_text: null,
    });
    const cormier = rows.find((row) => row.name === 'Keith Gerard Cormier');
    expect(cormier).toMatchObject({
      office_text: 'County Attorney, Belknap County',
      district_text: null,
      jurisdiction_text: 'Belknap County',
    });
  });

  it('gives a candidate two parties nominated one row with both labels', () => {
    const result = parseNhLists(LIST);
    const major = result.rows.filter((filing) => filing.row.name === 'Kevin M. Major');
    expect(major).toHaveLength(1);
    expect(major[0]?.row.party).toBe('dem_rep');
    expect(result.partyLabels).toContain('DEM/REP');
  });

  it('keeps one primary candidacy: the winner keeps the filing name and takes the winners status', () => {
    const rows = parseNhLists(LIST).rows.filter((f) => f.row.election_date === '2026-09-08');
    expect(rows.map((filing) => filing.row.name).sort()).toEqual([
      'Aboul B. Khan',
      'BILL WRIGHT',
      'Bob Wayne McClory',
      'Kelly Ayotte',
      'Matthew R. Sabourin dit Choiniere',
      'Shaun Fife',
    ]);
    const ayotte = rows.find((filing) => filing.row.name === 'Kelly Ayotte');
    expect(ayotte?.row.status).toBe('advanced');
    expect(ayotte?.row.source_url).toBe(`${DOCS}2026-sp-winners-republican.pdf`);
    expect(ayotte?.electionKind).toBe('primary');
    expect(rows.find((filing) => filing.row.name === 'Shaun Fife')?.row.status).toBe('filed');
    const wright = rows.find((filing) => filing.row.name === 'BILL WRIGHT');
    expect(wright?.row).toMatchObject({ status: 'advanced', party: 'dem_rep' });
  });

  it('counts a candidate under no office, an unknown heading or a list it cannot name', () => {
    const noOffice = parseNhLists(combineNhParts([layerPart(['24 Fixture Person\t693 DEM'])]));
    expect(noOffice.errors).toBe(1);
    expect(noOffice.rows).toHaveLength(0);
    const unknown = parseNhLists(
      combineNhParts([
        layerPart([
          '24 Governor',
          '24 Fixture Person\t693 DEM',
          '24 Fence Viewer 2',
          '24 Other\t693 REP',
        ]),
      ]),
    );
    expect(unknown.errors).toBe(2);
    expect(unknown.rows.map((filing) => filing.row.name)).toEqual(['Fixture Person']);
    const winners = parseNhLists(
      combineNhParts([
        layerPart(
          ['24 Governor', '24 Fixture Person\t693 DEM'],
          'General Election November 3, 2026: winners',
        ),
      ]),
    );
    expect(winners.errors).toBe(1);
    const noParty = parseNhLists(
      combineNhParts([layerPart(['24 Governor', '24 Fixture Person\t188 TESTVILLE'])]),
    );
    expect(noParty.errors).toBe(1);
  });

  it('no personal data in any row', () => {
    const planted = combineNhParts([
      layerPart([
        '24 Governor',
        '24 Fixture Person\t188 123 Fixture St, Testville, ZZ 00000 919-555-0100\t693 DEM',
      ]),
    ]);
    const result = parseNhLists(planted);
    expect(result.rows).toHaveLength(1);
    expectNoPersonalData(result.rows);
    const text = JSON.stringify(result.rows);
    for (const value of ['123 Fixture St', '919-555-0100', 'Testville']) {
      expect(text).not.toContain(value);
    }
  });

  it('reads the headings and labels the lists use', () => {
    expect(nhHeading('HILLSBOROUGH')).toEqual({ kind: 'county', county: 'Hillsborough' });
    expect(nhHeading('COOS County')).toEqual({ kind: 'county', county: 'Coos' });
    expect(nhHeading('District 1ST HILLSBRGH')).toEqual({
      kind: 'district',
      district: 'District 1',
    });
    expect(nhHeading('County Commissioner, 2nd District')).toMatchObject({
      kind: 'office',
      district: 'District 2',
    });
    expect(nhHeading('COUNTY COMMISSIONER')).toMatchObject({ kind: 'office', district: null });
    expect(nhHeading('Fence Viewer')).toBeNull();
    expect(nhListOfLabel('State Primary September 8, 2026: winners')).toEqual({
      list: 'winners',
      date: '2026-09-08',
      kind: 'primary',
    });
    expect(nhListOfLabel(GENERAL)).toEqual({
      list: 'candidate list',
      date: '2026-11-03',
      kind: 'general',
    });
    expect(nhListOfLabel('General Election November 3, 2026')).toBeNull();
    expect(NH_LIST_STATUS['cumulative filings']).toBe('filed');
    const office = { text: 'State Representative', scope: 'county_district' } as const;
    expect(nhOfficeText(office, null, 'District 1')).toBeNull();
    expect(nhOfficeText(office, 'Coos', null)).toBeNull();
  });

  it('merges only rows of one candidacy', () => {
    const [first] = parseNhLists(LIST).rows;
    if (first === undefined) {
      throw new Error('the fixture has no rows');
    }
    const elsewhere = { ...first, row: { ...first.row, office_text: 'Sheriff, Coos County' } };
    expect(mergeCandidacy(first, 'DEM', elsewhere, 'DEM')).toBeNull();
    const advanced = {
      ...first,
      row: { ...first.row, status: 'advanced' as const, party: 'republican' },
    };
    expect(mergeCandidacy(first, 'DEM', advanced, 'REP')).toBeNull();
  });

  it('refuses a page, a body with no part header, or a part with an address cell', () => {
    expect(() => parseNhLists(new TextEncoder().encode('<html>Access Denied</html>'))).toThrow(
      FilingFormatError,
    );
    expect(() => parseNhLists(new TextEncoder().encode('#PAGE\t1\n'))).toThrow(FilingFormatError);
    expect(() =>
      combineNhParts([layerPart(['24 Governor', '24 Fixture Person\t308 PO BOX 1\t693 DEM'])]),
    ).toThrow(FilingFormatError);
    expect(() => combineNhParts([layerPart(['24 Governor\tnot a cell'])])).toThrow(
      FilingFormatError,
    );
    expect(() => combineNhParts([])).toThrow(FilingFormatError);
    const planted = `${new TextDecoder().decode(LIST)}24 Fixture Person\t400 PO BOX 1\t693 DEM\n`;
    expect(() => nhBodyParts(new TextEncoder().encode(planted))).toThrow(FilingFormatError);
  });

  it('is registered as a fragmented list that covers the county offices and makes no request', async () => {
    expect(nhSos.id).toBe('nh-sos');
    expect(nhSos.class).toBe('fragmented');
    expect(nhSos.coversLocalOffices).toBe(true);
    await expect(nhSos.fetch({} as never)).rejects.toThrow();
  });
});

describe('the text layer', () => {
  it('drops the address columns and the running titles, on a page printed upright or in landscape', async () => {
    for (const rotate of [false, true]) {
      const text = await nhTextLayer(await pdfOf(TABLE, rotate));
      const lines = text.split('\n');
      expect(lines[0]).toBe('#PAGE\t1');
      expect(lines[1]).toBe('#COLUMNS\t24\t184\t304\t693');
      expect(lines.slice(2).map((line) => line.replace(/\d+ /gu, ''))).toEqual([
        'Governor',
        'Fixture Person\tTESTVILLE\tDEM',
      ]);
      expect(text).not.toContain('FIXTURE ST');
      expect(text).not.toContain('PO BOX');
      expect(text).not.toContain('W/ ADDRESS');
      const body = combineNhParts([{ ...layerPart([]), body: new TextEncoder().encode(text) }]);
      expect(parseNhLists(body).rows.map((filing) => filing.row.name)).toEqual(['Fixture Person']);
    }
  });

  it('refuses a PDF with no list header, a page that is no PDF, and a PDF as a part', async () => {
    await expect(nhTextLayer(await pdfOf([{ x: 24, y: 80, text: 'Governor' }]))).rejects.toThrow(
      FilingFormatError,
    );
    await expect(nhTextLayer(new TextEncoder().encode('<html></html>'))).rejects.toThrow(
      FilingFormatError,
    );
    const pdf = await pdfOf(TABLE);
    expect(() => combineNhParts([{ ...layerPart([]), body: pdf }])).toThrow(FilingFormatError);
  });

  it('places columns by the header', () => {
    expect(headerColumns([{ x: 24, text: 'Candidate Name' }])).toBeNull();
    const columns = { name: 24, domicile: 184, dropped: 304, party: 693 };
    expect(inDropped(300, columns)).toBe(true);
    expect(inDropped(690, columns)).toBe(false);
    expect(inDropped(188, columns)).toBe(false);
  });
});
