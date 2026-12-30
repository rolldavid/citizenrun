import { describe, expect, it } from 'vitest';
import {
  FRESNO_CROSS_COUNTY_DISTRICTS,
  FRESNO_ROSTER_URL,
  decodeFresnoSelectionCode,
  isFresnoPartialCrossCountyBoard,
  parseFresnoSpecialDistrictLines,
  stripFresnoContacts,
} from './ca-fresno-districts.ts';
import { rowCarriesContact } from './types.ts';

describe('ca-fresno-districts', () => {
  it('uses www2.fresnocountyca.gov (never www) and decodes E, AE, AB, and AD codes', () => {
    expect(FRESNO_ROSTER_URL).toBe('https://www2.fresnocountyca.gov/2850/post/bdmember.pdf');
    expect(decodeFresnoSelectionCode('E')).toEqual({
      code: 'E',
      selection: 'elected',
      electionMethod: 'Elected',
    });
    expect(decodeFresnoSelectionCode('AE')).toEqual({
      code: 'AE',
      selection: 'elected',
      electionMethod: 'Appointed in lieu of election',
    });
    expect(decodeFresnoSelectionCode('AB')?.selection).toBe('appointed');
    expect(decodeFresnoSelectionCode('AD')?.selection).toBe('appointed');
    expect(decodeFresnoSelectionCode('ZZ')).toBeNull();
  });

  it('strips all postal addresses, phones, and emails, emits explicit vacant seats, drops expired terms, and guards cross-county boards', () => {
    const lines = [
      'FRESNO COUNTY CLERK / REGISTRAR OF VOTERS',
      'SPECIAL DISTRICT BOARD MEMBER ROSTER - AS OF 12/22/2026',
      'CALWA RECREATION AND PARK DISTRICT',
      'A Jordan Ellis E 11/03/2026 EX 12/06/2030 123 Main St, Fresno, CA 93701 (555) 555-0101 board@example.invalid',
      'B Morgan Hale AE 11/03/2026 EX 12/06/2030 PO Box 100, Fresno, CA 93701 555-555-0102',
      'C Casey Nolan AB 03/15/2025 EX 12/01/2028 300 Oak Ave, Fresno, CA 93702',
      'D VACANT EX 12/01/2028',
      'E Taylor Finch AD 01/10/2023 EX 12/04/2025 400 Pine Rd, Fresno, CA 93703',
      'ALTA IRRIGATION DISTRICT',
      'Division 1 Avery Quinn E 11/05/2024 EX 12/01/2028 200 Cedar Ln, Reedley, CA 93654 (555) 555-0199',
      'Division 2 VACANT AE 11/03/2026 EX 12/06/2030',
    ];

    const rows = parseFresnoSpecialDistrictLines(lines, {
      readOn: '2026-12-29',
    });

    // Seat E (EX 12/04/2025) is beyond the one-year reader floor and dropped; 4 Calwa rows (3 holders + 1 vacant) + 2 Alta rows (1 holder + 1 vacant) = 6.
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => !rowCarriesContact(r))).toBe(true);
    for (const row of rows) {
      expect(row.quote).not.toMatch(/Main St|Oak Ave|PO Box|555-|example\.invalid/iu);
      expect(row.asOf).toBe('2026-12-22');
    }

    const calwaA = rows.find((r) => r.unit.name.includes('Calwa') && r.seat === 'A');
    expect(calwaA).toMatchObject({
      holder: { full: 'Jordan Ellis' },
      selection: 'elected',
      electionMethod: 'Elected',
      termEnd: '2030-12-06',
      electedFrom: null,
    });

    const calwaB = rows.find((r) => r.unit.name.includes('Calwa') && r.seat === 'B');
    expect(calwaB).toMatchObject({
      holder: { full: 'Morgan Hale' },
      selection: 'elected',
      electionMethod: 'Appointed in lieu of election',
      termEnd: '2030-12-06',
    });

    const calwaC = rows.find((r) => r.unit.name.includes('Calwa') && r.seat === 'C');
    expect(calwaC).toMatchObject({
      holder: { full: 'Casey Nolan' },
      selection: 'appointed',
      termEnd: '2028-12-01',
    });

    const calwaD = rows.find((r) => r.unit.name.includes('Calwa') && r.seat === 'D');
    expect(calwaD).toMatchObject({
      holder: null,
      vacant: true,
      termEnd: '2028-12-01',
      asOf: '2026-12-22',
    });

    // Cross-county board Alta Irrigation is explicitly tagged as a Fresno-only partial slice.
    const altaDiv1 = rows.find((r) => r.unit.name.includes('Alta') && r.seat === 'Division 1');
    expect(altaDiv1?.electedFrom).toBe('Fresno County seats only (multi-county district)');
    expect(isFresnoPartialCrossCountyBoard('Alta Irrigation District')).toBe(true);
    expect(isFresnoPartialCrossCountyBoard('Laguna Irrigation District')).toBe(true);
    expect(isFresnoPartialCrossCountyBoard('Orange Cove Irrigation District')).toBe(true);
    expect(isFresnoPartialCrossCountyBoard('Central California Irrigation District')).toBe(true);
    expect(isFresnoPartialCrossCountyBoard('Calwa Recreation and Park District')).toBe(false);
    expect(FRESNO_CROSS_COUNTY_DISTRICTS).toHaveLength(4);
    expect(
      stripFresnoContacts('123 Main St, Fresno, CA 93701 (555) 555-0100 contact@example.invalid'),
    ).toBe('');
  });
});
