import { describe, expect, it } from 'vitest';
import {
  AR_SCHOOL_WEBSITES,
  AR_SCHOOL_XLSX_URL,
  officialArSchoolUrl,
  parseArSchoolWebsitesRows,
} from './ar-school-websites.ts';

describe('Arkansas ADE public school district websites', () => {
  it('deduplicates public school districts and drops staff contact columns, charters, and coops', () => {
    const rows = [
      [
        'Coop LEA',
        'Coop Name',
        'LEA',
        'LEA Name',
        'Contact Name',
        'Title',
        'Phone Number',
        'Email',
        'Website',
      ],
      [
        '1000',
        'RIVER COOP',
        '1001',
        'MEADOW SCHOOL DISTRICT',
        'Alex Staff',
        'Director',
        '501-555-0100',
        'staff@meadow.example',
        'http://www.meadowsd.org/home',
      ],
      [
        '1000',
        'RIVER COOP',
        '1001',
        'MEADOW SCHOOL DISTRICT',
        'Morgan Admin',
        'Coordinator',
        '501-555-0101',
        'admin@meadow.example',
        'http://www.meadowsd.org/home',
      ],
      [
        '1000',
        'RIVER COOP',
        '1002',
        'OAKRIDGE SCHOOL DISTRICT',
        'Casey Helper',
        'Lead',
        '501-555-0102',
        'lead@oakridge.example',
        'https://oakridgesd.k12.ar.us',
      ],
      [
        '1000',
        'RIVER COOP',
        '1003',
        'SUNRIDGE PUBLIC CHARTER SCHOOL',
        'Jordan Clerk',
        'Manager',
        '501-555-0103',
        'clerk@sunridge.example',
        'https://sunridge.example',
      ],
      [
        '1000',
        'RIVER COOP',
        '1004',
        'PINECREST SCHOOL DISTRICT',
        'Taylor Staff',
        'Director',
        '501-555-0104',
        'dir@pine.example',
        '--',
      ],
    ];

    const res = parseArSchoolWebsitesRows(rows, '2026-12-22');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;

    expect(res.counts.rows).toBe(2);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.counts.unread).toBe(1);
    expect(res.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Meadow School District', 'https://www.meadowsd.org/'],
      ['Oakridge School District', 'https://oakridgesd.k12.ar.us/'],
    ]);
    const serialized = JSON.stringify(res.rows);
    expect(serialized).not.toContain('Alex Staff');
    expect(serialized).not.toContain('501-555-0100');
    expect(serialized).not.toContain('staff@meadow.example');
    expect(officialArSchoolUrl('https://adedata.arkansas.gov/spd')).toBeNull();
  });

  it('returns format when required header columns are missing', () => {
    expect(parseArSchoolWebsitesRows([['Other', 'Column']], '2026-12-22')).toEqual({
      kind: 'format',
      directory: AR_SCHOOL_WEBSITES.key,
      url: AR_SCHOOL_XLSX_URL,
    });
  });
});
