import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import { NC_SWCD_URL, parseNcSwcdPages } from './nc-swcd.ts';

function item(x: number, y: number, str: string): PdfItem {
  return { x, y, str, width: str.length * 6 };
}

describe('North Carolina SWCD supervisors adapter', () => {
  it('parses elected supervisors, websites, and meeting schedules while excluding appointed members and PII', () => {
    const page1: PdfItem[] = [
      item(19, 578, 'Cedar Creek'),
      item(19, 559, 'SWCD County:'),
      item(163, 558, 'Cedar'),
      item(19, 544, 'Phone Number:'),
      item(163, 543, '919.555.0100'),
      item(19, 511, 'Mailing Address:'),
      item(163, 510, '100 Main Street'),
      item(450, 559, 'Email Address:'),
      item(581, 558, 'office@cedarcreek-example.gov'),
      item(20, 463, 'Website Address:'),
      item(162, 464, 'www.cedarcreek-swcd.example.gov'),
      item(450, 478, 'Set Meeting Date:'),
      item(581, 476, '1st Monday'),
      item(582, 459, '7:00 pm'),
      item(22, 431, 'SUPERVISOR INFO'),
      // Elected supervisor 1
      item(20, 380, 'Alex M.'),
      item(20, 359, 'Mercer'),
      item(148, 381, 'Chair'),
      item(459, 379, 'Elected'),
      item(459, 364, '24-28'),
      // Elected supervisor 2
      item(20, 323, 'Jordan'),
      item(20, 302, 'Vance, Jr.'),
      item(148, 325, 'Secretary'),
      item(459, 322, 'Elected'),
      item(459, 306, '26-30'),
      // Appointed supervisor (must be excluded)
      item(20, 266, 'Morgan'),
      item(20, 245, 'Hayes'),
      item(148, 267, 'Vice Chair'),
      item(459, 264, 'Appointed'),
      item(459, 249, '26-30'),
    ];

    const parsed = parseNcSwcdPages([page1], {
      sourceUrl: NC_SWCD_URL,
      readOn: '2026-12-22',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(parsed?.rows).toHaveLength(2);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.unit.county,
        r.holder?.full,
        r.role,
        r.selection,
        r.termStart,
        r.termEnd,
        r.unitSite,
        r.meetingSchedule,
      ]),
    ).toEqual([
      [
        'Cedar Creek Soil and Water Conservation District',
        'Cedar County',
        'Alex M. Mercer',
        'Chair',
        'elected',
        '2024',
        '2028',
        'https://www.cedarcreek-swcd.example.gov',
        '1st Monday 7:00 pm',
      ],
      [
        'Cedar Creek Soil and Water Conservation District',
        'Cedar County',
        'Jordan Vance, Jr.',
        'Secretary',
        'elected',
        '2026',
        '2030',
        'https://www.cedarcreek-swcd.example.gov',
        '1st Monday 7:00 pm',
      ],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main Street');
    }
  });

  it('returns null when no supervisor pages are found', () => {
    expect(
      parseNcSwcdPages([[item(20, 500, 'Cover Page')]], {
        sourceUrl: NC_SWCD_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
