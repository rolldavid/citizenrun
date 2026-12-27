import { describe, expect, it } from 'vitest';
import {
  ND_BARNES_URL,
  NY_MONROE_URL,
  SD_BROOKINGS_URL,
  SOURCE_IDS,
  WI_VILAS_URL,
  parseNdBarnesTownshipsPdf,
  parseNyMonroeTownsPdf,
  parseSdBrookingsTownshipsPdf,
  parseWiVilasTownsPdf,
} from './plains-greatlakes-townships.ts';
import type { PdfItem } from './va.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 5 };
}

describe('plains-greatlakes-townships', () => {
  it('declares all four regional SOURCE_IDS', () => {
    expect(SOURCE_IDS).toEqual([
      'sd-brookings-townships',
      'nd-barnes-townships',
      'ny-monroe-towns',
      'wi-vilas-towns',
    ]);
  });

  it('parses Brookings County SD two-column township roster without retaining bank or contact info', () => {
    const page: PdfItem[] = [
      item(21, 700, 'Oakridge Township'),
      item(364, 700, 'Pinecrest Township'),
      item(33, 680, 'Chairman'),
      item(88, 680, 'Jordan Mercer'),
      item(156, 680, '100 Main Ave'),
      item(376, 680, 'Chairman'),
      item(420, 680, 'Elena Brooks'),
      item(33, 660, 'Clerk'),
      item(88, 660, 'Nora Patel'),
      item(376, 660, 'Treasurer'),
      item(420, 660, 'Marcus Chen'),
      item(33, 640, 'Bank'),
      item(88, 640, 'First National Bank'),
    ];
    const read = parseSdBrookingsTownshipsPdf([page], {
      sourceUrl: SD_BROOKINGS_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(4);
  });

  it('parses Barnes County ND township officers and deduplicates repeated Chair/Supervisor rows', () => {
    const page: PdfItem[] = [
      item(19, 700, 'Text37:'),
      item(324, 700, 'Cedar Township'),
      item(19, 680, 'Assessor'),
      item(76, 680, 'Barnes County Equalization'),
      item(19, 660, 'Chairman'),
      item(76, 660, 'Samuel Reed'),
      item(208, 660, '100 Rural Rd'),
      item(19, 640, 'Supervisor'),
      item(76, 640, 'Samuel Reed'),
      item(19, 620, 'Supervisor'),
      item(76, 620, 'Claire Brooks'),
      item(19, 600, 'Clerk'),
      item(76, 600, 'David Morales'),
    ];
    const read = parseNdBarnesTownshipsPdf([page], {
      sourceUrl: ND_BARNES_URL,
      readOn: '2026-12-23',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows).toHaveLength(3);
    expect(read.rows.map((r) => [r.officeTitle, r.holder?.full, r.role])).toEqual([
      ['Clerk', 'David Morales', null],
      ['Supervisor', 'Claire Brooks', null],
      ['Supervisor', 'Samuel Reed', 'Chair'],
    ]);
  });

  it('expands truncated Barnes County ND city titles (Alderperso and Commissio) to full office titles', () => {
    const page: PdfItem[] = [
      item(19, 720, 'Text37: City Of Valley City'),
      item(19, 700, 'President'),
      item(76, 700, 'Morgan Hale'),
      item(208, 700, '254 2nd Ave NE'),
      item(19, 680, 'Commissio'),
      item(76, 680, 'Elena Brooks'),
      item(19, 660, 'Commissio'),
      item(76, 660, 'Marcus Chen'),
      item(19, 620, 'Text37: City Of Litchville'),
      item(19, 600, 'Mayor'),
      item(76, 600, 'Nora Patel'),
      item(19, 580, 'Alderperso'),
      item(76, 580, 'David Morales'),
      item(19, 560, 'Alderperso'),
      item(76, 560, 'Hannah Diaz'),
      item(19, 540, 'Council'),
      item(76, 540, 'Victor Alvarez'),
    ];
    const read = parseNdBarnesTownshipsPdf([page], {
      sourceUrl: ND_BARNES_URL,
      readOn: '2026-12-26',
    });
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.unit.name, r.unit.kind, r.officeTitle, r.holder?.full])).toEqual(
      [
        ['Litchville', 'city', 'Alderperson', 'David Morales'],
        ['Litchville', 'city', 'Alderperson', 'Hannah Diaz'],
        ['Litchville', 'city', 'Councilmember', 'Victor Alvarez'],
        ['Litchville', 'city', 'Mayor', 'Nora Patel'],
        ['Valley City', 'city', 'Commissioner', 'Elena Brooks'],
        ['Valley City', 'city', 'Commissioner', 'Marcus Chen'],
        ['Valley City', 'city', 'President', 'Morgan Hale'],
      ],
    );
    expect(JSON.stringify(read.rows)).not.toMatch(/Alderperso\b|Commissio\b|2nd Ave/u);
  });

  it('parses Monroe County NY towns and Vilas County WI towns cleanly', () => {
    const monroe = parseNyMonroeTownsPdf(
      [
        [
          item(143, 740, 'TOWN OFFICIALS'),
          item(160, 710, 'MAPLEWOOD'),
          item(63, 680, 'Supervisor'),
          item(216, 680, 'Hannah Diaz'),
          item(63, 660, 'Councilmember'),
          item(216, 660, 'Victor Alvarez'),
          item(63, 640, 'Town Clerk/Receiver of Taxes'),
          item(216, 640, 'Riley Park'),
          item(63, 620, 'Police Chief'),
          item(216, 620, 'Ignored Staff'),
        ],
      ],
      { sourceUrl: NY_MONROE_URL, readOn: '2026-12-23' },
    );
    expect(monroe.kind).toBe('ok');
    if (monroe.kind === 'ok') {
      expect(monroe.counts.droppedContact).toBe(0);
      expect(monroe.rows).toHaveLength(3);
    }

    const vilas = parseWiVilasTownsPdf(
      [
        [
          item(109, 740, 'LOCAL MUNICIPAL GOVERNMENT CONTACT INFORMATION'),
          item(251, 710, 'Town of Silver Lake'),
          item(109, 680, 'Town Chairperson'),
          item(276, 680, 'Morgan Hale'),
          item(430, 680, '715-555-0100'),
          item(126, 660, 'Supervisor I'),
          item(264, 660, 'Jordan Mercer'),
          item(102, 640, 'Town Clerk/Treasurer'),
          item(285, 640, 'Nora Patel'),
          item(117, 620, 'Town Assessor'),
          item(262, 620, 'River Appraisals, Inc.'),
        ],
      ],
      { sourceUrl: WI_VILAS_URL, readOn: '2026-12-23' },
    );
    expect(vilas.kind).toBe('ok');
    if (vilas.kind === 'ok') {
      expect(vilas.counts.droppedContact).toBe(0);
      expect(vilas.rows).toHaveLength(3);
    }
  });
});
