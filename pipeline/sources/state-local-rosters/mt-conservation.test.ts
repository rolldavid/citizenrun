import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import { MT_CONSERVATION_URL, parseMtConservationPages } from './mt-conservation.ts';

function line(y: number, str: string): PdfItem {
  return { x: 20, y, str, width: str.length * 6 };
}

describe('Montana Conservation District supervisors adapter', () => {
  it('parses elected supervisors, strips phone numbers and emails, and excludes Urban Supervisors', () => {
    const page: PdfItem[] = [
      line(700, 'MONTANA CONSERVATION DISTRICTS'),
      line(670, 'CLEARWATER CONSERVATION DISTRICT'),
      line(650, '100 Main Street, Helena, MT 59601'),
      line(635, 'Phone: 406-555-0100'),
      line(620, 'Meeting: 2nd Thursday, 6:00 pm'),
      line(605, 'office@clearwater-example.org · www.clearwatercd.example.org'),
      line(580, 'BOARD OF SUPERVISORS'),
      line(
        560,
        'Alex Mercer, Chair · With CD Since 2018 ................................ 406-555-0101',
      ),
      line(
        540,
        'Jordan Vance, Vice Chair · With CD Since 2020 ...................... 406-555-0102',
      ),
      line(520, 'Morgan Hayes, Area 2 Supervisor · With CD Since 2022 .......... 406-555-0103'),
      line(500, 'Casey Brooks, Urban Supervisor · With CD Since 2021 ............. 406-555-0104'),
      line(480, 'ASSOCIATE SUPERVISORS'),
      line(
        460,
        'Taylor Parker · With CD Since 2023 ..................................... 406-555-0105',
      ),
    ];

    const parsed = parseMtConservationPages([page], {
      sourceUrl: MT_CONSERVATION_URL,
      readOn: '2026-12-22',
    });

    expect(parsed).not.toBeNull();
    expect(parsed?.unread).toEqual([]);
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.holder?.full,
        r.role,
        r.selection,
        r.unitSite,
        r.meetingSchedule,
      ]),
    ).toEqual([
      [
        'Clearwater Conservation District',
        'Alex Mercer',
        'Chair',
        'elected',
        'https://www.clearwatercd.example.org',
        '2nd Thursday, 6:00 pm',
      ],
      [
        'Clearwater Conservation District',
        'Jordan Vance',
        'Vice Chair',
        'elected',
        'https://www.clearwatercd.example.org',
        '2nd Thursday, 6:00 pm',
      ],
      [
        'Clearwater Conservation District',
        'Morgan Hayes',
        null,
        'elected',
        'https://www.clearwatercd.example.org',
        '2nd Thursday, 6:00 pm',
      ],
    ]);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555');
      expect(row.quote).not.toContain('@');
      expect(row.quote).not.toContain('Main Street');
    }
  });

  it('returns null when no Board of Supervisors section exists', () => {
    expect(
      parseMtConservationPages([[line(700, 'TABLE OF CONTENTS')]], {
        sourceUrl: MT_CONSERVATION_URL,
        readOn: '2026-12-22',
      }),
    ).toBeNull();
  });
});
