import { describe, expect, it } from 'vitest';
import {
  FL_SPECIAL_DISTRICT_NOTICES,
  buildFlSpecialDistrictSeatPlan,
  flNotice2024Url,
  parseFlNoticeIndexHtml,
  parseFlNoticeText,
} from './fl-special-district-notices.ts';
import { rowCarriesContact } from './types.ts';

const SAMPLE_2024_HIL_TEXT = `
=== page 1 ===
NOTICE OF GENERAL ELECTION
I, Cord Byrd, Secretary of State of the State of Florida, do hereby give notice that a GENERAL
ELECTION will be held in Hillsborough County on the 5th day of November, 2024.
School Board Member: District 2, District 4
County Commissioner: District 2
Arbor Greene Community Development District: Seats 3, 4,
and 5
Arlington Special Dependent District: 3 Members
Alva Fire Protection and Rescue Service District: Seats 1, 3, and 5
GIVEN under my hand and the Great Seal of the State of Florida at Tallahassee, this 20th day of May, 2024.
`;

const SAMPLE_2026_HIL_TEXT = `
=== page 1 ===
NOTICE OF GENERAL ELECTION
I, Cord Byrd, Secretary of State of the State of Florida
Arbor Greene Community Development District: Seats 1 and 2
Arlington Special Dependent District: 4 Members
Alva Fire Protection and Rescue Service District: Seats 2, 3 (2-year term), 4, and 5
GIVEN under my hand and the Great Seal of the State of Florida.
`;

describe('Florida special district Notices of General Election parser', () => {
  it('builds canonical 2024 county URLs and prefers Amended PDFs on the DOS index page', () => {
    expect(flNotice2024Url('hil')).toBe(
      'https://electionfiles.floridados.gov/noticeofgeneralelection/2024_NGE_HIL_English.pdf',
    );
    expect(() => flNotice2024Url('xyz')).toThrow();

    const indexHtml = `
      <ul>
        <li><a href="https://files.floridados.gov/media/710701/2026_nge_hil_english.pdf">Hillsborough English</a></li>
        <li><a href="https://files.floridados.gov/media/710702/2026_nge_hil_english_amended.pdf">Hillsborough Amended English</a></li>
        <li><a href="https://files.floridados.gov/media/710703/2026_nge_hil_spanish.pdf">Hillsborough Spanish</a></li>
        <li><a href="https://electionfiles.floridados.gov/noticeofgeneralelection/2024_NGE_DAD_English.pdf">Miami-Dade 2024</a></li>
      </ul>
    `;
    const links = parseFlNoticeIndexHtml(indexHtml);
    expect(links).toHaveLength(2);
    expect(links[0]).toMatchObject({
      year: 2024,
      countyCode: 'DAD',
      countyName: 'Miami-Dade',
      amended: false,
    });
    expect(links[1]).toMatchObject({
      year: 2026,
      countyCode: 'HIL',
      countyName: 'Hillsborough',
      amended: true,
      url: 'https://files.floridados.gov/media/710702/2026_nge_hil_english_amended.pdf',
    });
  });

  it('joins 2024 and 2026 notices, unwraps wrapped lines, deduplicates unfinished-term seats, and emits PII-free seat-plan rows', () => {
    const e2024 = parseFlNoticeText(SAMPLE_2024_HIL_TEXT, {
      countyCode: 'HIL',
      electionYear: 2024,
      sourceUrl: flNotice2024Url('HIL'),
    });
    const e2026 = parseFlNoticeText(SAMPLE_2026_HIL_TEXT, {
      countyCode: 'HIL',
      electionYear: 2026,
      sourceUrl: 'https://files.floridados.gov/media/710702/2026_nge_hil_english.pdf',
    });

    // School Board and County Commissioner lines must be excluded.
    expect(e2024.map((e) => e.districtName)).toEqual([
      'Arbor Greene Community Development District',
      'Arlington Special Dependent District',
      'Alva Fire Protection and Rescue Service District',
    ]);

    const built = buildFlSpecialDistrictSeatPlan([...e2024, ...e2026], { readOn: '2026-12-24' });
    expect(built).not.toBeNull();
    expect(built?.plans).toHaveLength(3);

    // Arbor Greene CDD: Seats 3,4,5 (2024) + Seats 1,2 (2026) = 5 distinct voter seats!
    const arbor = built?.plans.find((p) => p.districtName.startsWith('Arbor Greene'));
    expect(arbor).toMatchObject({
      family: 'cdd',
      totalDistinctVoterSeats: 5,
      seatElectionYear: { '1': 2026, '2': 2026, '3': 2024, '4': 2024, '5': 2024 },
    });

    // Alva Fire: Seat 3 and 5 appeared in both 2024 and 2026 (unfinished term) -> deduplicated to 5 seats total, NOT 7!
    const alva = built?.plans.find((p) => p.districtName.startsWith('Alva Fire'));
    expect(alva).toMatchObject({
      family: 'fire',
      totalDistinctVoterSeats: 5,
      seatElectionYear: { '1': 2024, '2': 2026, '3': 2026, '4': 2026, '5': 2026 },
    });

    // Arlington Special Dependent: count-only (3 Members in 2024 + 4 Members in 2026 = 7 seats)
    const arlington = built?.plans.find((p) => p.districtName.startsWith('Arlington'));
    expect(arlington).toMatchObject({
      family: 'special_dependent',
      countByYear: { '2024': 3, '2026': 4 },
      totalDistinctVoterSeats: 7,
    });

    expect(built?.totalVoterSeats).toBe(17);

    // Verify DirectoryRow shape: 5 (Arbor) + 5 (Alva) + 1 (Arlington aggregate) = 11 rows
    expect(built?.rows).toHaveLength(11);
    const arborSeat1 = built?.rows.find(
      (r) => r.unit.name.startsWith('Arbor Greene') && r.seat === 'Seat 1',
    );
    expect(arborSeat1).toMatchObject({
      directory: FL_SPECIAL_DISTRICT_NOTICES.key,
      unit: {
        state: 'FL',
        name: 'Arbor Greene Community Development District',
        kind: 'special_district',
        county: 'Hillsborough County',
      },
      holder: null,
      selection: 'elected',
      electionMonth: 11,
      electionYears: [2026, 2030],
      bodySize: 5,
    });

    expect(built?.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('leaves bodySize null when only a single election year was read for a district', () => {
    const only2026 = parseFlNoticeText(SAMPLE_2026_HIL_TEXT, {
      countyCode: 'HIL',
      electionYear: 2026,
      sourceUrl: 'https://files.floridados.gov/media/710702/2026_nge_hil_english.pdf',
    });
    const built = buildFlSpecialDistrictSeatPlan(only2026, { readOn: '2026-12-24' });
    expect(built).not.toBeNull();
    expect(built?.rows.length).toBeGreaterThan(0);
    // Alva Fire has 4 seats in 2026 and Arlington has 4 members in 2026, but without 2024
    // neither has both staggered cycles, so bodySize must stay null.
    for (const row of built?.rows ?? []) {
      expect(row.bodySize, `${row.unit.name} ${row.seat ?? ''}`).toBeNull();
    }
  });
});
