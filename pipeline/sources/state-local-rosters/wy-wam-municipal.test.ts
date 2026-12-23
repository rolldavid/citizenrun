import { describe, expect, it } from 'vitest';
import { cleanRows } from './types.ts';
import type { PdfItem } from './va.ts';
import { parseWyWamPages, WY_WAM_MUNICIPAL } from './wy-wam-municipal.ts';

function item(x: number, y: number, str: string, width = 40): PdfItem {
  return { x, y, width, str };
}

describe('wy-wam-municipal', () => {
  it('parses elected mayors and councilmembers while skipping key personnel and contact data', () => {
    const page: PdfItem[] = [
      item(41, 580, 'TOWN'),
      item(75, 580, 'OF'),
      item(41, 554, 'PINE'),
      item(95, 554, 'CREEK'),
      item(41, 532, '100 Main Street'),
      item(190, 532, 'Incorporation'),
      item(264, 532, 'May 1, 1920'),
      item(41, 496, 'Phone: (307) 555-0100'),
      item(190, 496, 'County'),
      item(264, 496, 'Pla'),
      item(280, 496, 'R'),
      item(288, 496, 'e'),
      item(41, 472, 'clerk@example.gov'),
      item(41, 460, 'www.townofpinecreek.gov'),
      item(190, 460, "Form of Gov't"),
      item(264, 460, 'Mayor Council'),
      item(190, 424, 'Meeting Time'),
      item(264, 424, '2nd T, 6:00 PM'),
      item(41, 364, 'ELEC TED'),
      item(87, 364, 'OFFICIALS'),
      item(41, 344, 'Posi'),
      item(57, 344, 'J'),
      item(63, 344, 'on'),
      item(153, 344, 'Name'),
      item(278, 344, 'Term'),
      item(300, 344, 'End'),
      item(41, 323, 'Mayor'),
      item(153, 323, 'Morgan Avery'),
      item(286, 323, '2028'),
      item(41, 305, 'Council Member'),
      item(153, 305, 'Jordan Ellis'),
      item(286, 305, '2026'),
      item(41, 287, 'Council Member'),
      item(153, 287, 'Vacant'),
      item(286, 287, '2028'),
      item(41, 227, 'KEY'),
      item(63, 227, 'PERSONNEL'),
      item(41, 184, 'Clerk/Treasurer'),
      item(153, 184, 'Taylor Brooks'),
    ];

    const parsed = parseWyWamPages([page], {
      sourceUrl: WY_WAM_MUNICIPAL.url,
      readOn: '2026-12-23',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    const cleaned = cleanRows(parsed?.rows ?? []);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(2);

    const mayor = cleaned.rows.find((r) => r.officeTitle === 'Mayor');
    expect(mayor?.unit).toEqual({
      state: 'WY',
      name: 'Pine Creek',
      kind: 'town',
      county: 'Platte',
    });
    expect(mayor?.holder?.full).toBe('Morgan Avery');
    expect(mayor?.termEnd).toBe('2028');
    expect(mayor?.unitSite).toBe('https://www.townofpinecreek.gov/');
    expect(mayor?.meetingSchedule).toBe('2nd T, 6:00 PM');
    expect(mayor?.formOfGovernment).toBe('Mayor Council');

    const council = cleaned.rows.find((r) => r.officeTitle === 'Council Member');
    expect(council?.holder?.full).toBe('Jordan Ellis');
    expect(council?.termEnd).toBe('2026');
  });

  it('rejects invalid dates and empty page lists', () => {
    expect(
      parseWyWamPages([], { sourceUrl: WY_WAM_MUNICIPAL.url, readOn: '2026-12-23' }),
    ).toBeNull();
    expect(
      parseWyWamPages([[]], { sourceUrl: WY_WAM_MUNICIPAL.url, readOn: 'bad-date' }),
    ).toBeNull();
  });
});
