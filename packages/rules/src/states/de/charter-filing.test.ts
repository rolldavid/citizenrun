import { describe, expect, it } from 'vitest';
import type { StateHolidays } from '../../compose.ts';
import { federalHolidays } from '../../dates.ts';
import {
  DE_CHARTER_FILING_RULES,
  DE_MUNI_SOLICITATION_CITATION,
  DE_MUNI_WEEKEND_ROLL_CITATION,
  deMunicipalitySlug,
  deSolicitationNoticeDay,
  lookupDeCharterRule,
  resolveDeMunicipalFiling,
} from './charter-filing.ts';

const testHolidays: StateHolidays = (year) => ({
  state: 'DE',
  year,
  holidays: federalHolidays(year),
});

describe('Delaware charter municipal filing rules', () => {
  it('covers more than 30 verified Delaware charter municipalities', () => {
    expect(DE_CHARTER_FILING_RULES.length).toBeGreaterThanOrEqual(30);
    expect(deMunicipalitySlug('Town of New Castle')).toBe('newcastle');
    expect(lookupDeCharterRule('Bethany Beach town')?.name).toBe('Bethany Beach');
  });

  it('closes Camden and Frederica on 2027-01-29 (last Friday of January) at close of business', () => {
    const camden = resolveDeMunicipalFiling({
      municipality: 'Camden',
      electionDate: '2027-02-27',
      holidays: testHolidays,
    });
    expect(camden.closesOn).toBe('2027-01-29');
    expect(camden.closesTime).toBe('close of business');
    expect(camden.solicitationOpensOn).toBe('2027-01-09');

    const frederica = resolveDeMunicipalFiling({
      municipality: 'Frederica',
      electionDate: '2027-03-06',
      holidays: testHolidays,
    });
    expect(frederica.closesOn).toBe('2027-01-29');
    expect(frederica.closesTime).toBe('close of business');
  });

  it('rolls weekend charter deadlines to Monday under 15 Del. C. § 7550(d)', () => {
    // Blades: 2027-04-05 minus 30 days = Saturday 2027-03-06 -> rolls to Monday 2027-03-08.
    const blades = resolveDeMunicipalFiling({
      municipality: 'Blades',
      electionDate: '2027-04-05',
      holidays: testHolidays,
    });
    expect(blades.closesOn).toBe('2027-03-08');
    expect(blades.movedForWeekendOrHoliday).toBe(true);
    expect(blades.citation).toEqual(DE_MUNI_WEEKEND_ROLL_CITATION);

    // Bridgeville: 2027-03-06 minus 28 days = Saturday 2027-02-06 -> rolls to Monday 2027-02-08.
    const bridgeville = resolveDeMunicipalFiling({
      municipality: 'Bridgeville',
      electionDate: '2027-03-06',
      holidays: testHolidays,
    });
    expect(bridgeville.closesOn).toBe('2027-02-08');
    expect(bridgeville.movedForWeekendOrHoliday).toBe(true);

    // Delaware City council (30 days -> 2027-03-08) vs mayor (60 days -> 2027-02-05).
    const dcCouncil = resolveDeMunicipalFiling({
      municipality: 'Delaware City',
      electionDate: '2027-04-06',
      holidays: testHolidays,
      officeRole: 'council',
    });
    const dcMayor = resolveDeMunicipalFiling({
      municipality: 'Delaware City',
      electionDate: '2027-04-06',
      holidays: testHolidays,
      officeRole: 'mayor',
    });
    expect(dcCouncil.closesOn).toBe('2027-03-08');
    expect(dcMayor.closesOn).toBe('2027-02-05');
  });

  it('computes prior-year December deadlines (Greenwood) and last-working-day deadlines (Dover)', () => {
    const greenwood = resolveDeMunicipalFiling({
      municipality: 'Greenwood',
      electionDate: '2027-01-16',
      holidays: testHolidays,
    });
    expect(greenwood.closesOn).toBe('2026-12-11');
    expect(greenwood.closesTime).toBe('17:00');

    // Dover: last working day of January 2027 (Jan 31 is Sunday -> Friday Jan 29).
    const dover = resolveDeMunicipalFiling({
      municipality: 'Dover',
      electionDate: '2027-04-20',
      holidays: testHolidays,
    });
    expect(dover.closesOn).toBe('2027-01-29');
    expect(dover.closesTime).toBe('16:30');
    expect(dover.signatures).toBe('10 to 25');
  });

  it('lets a posted Candidate Solicitation Notice override or supply the charter deadline', () => {
    // Frankford has no closing day in its charter; its posted solicitation notice sets 2027-01-15 16:30.
    const frankfordWithoutNotice = resolveDeMunicipalFiling({
      municipality: 'Frankford',
      electionDate: '2027-02-06',
      holidays: testHolidays,
    });
    expect(frankfordWithoutNotice.closesOn).toBeNull();
    expect(frankfordWithoutNotice.source).toBe('unknown');

    const frankfordWithNotice = resolveDeMunicipalFiling({
      municipality: 'Frankford',
      electionDate: '2027-02-06',
      holidays: testHolidays,
      notice: {
        municipality: 'Frankford',
        sourceUrl:
          'https://elections.delaware.gov/municipality/frankford/2027_FrankfordCandidateSolicitationNotice.pdf',
        electionDate: '2027-02-06',
        closesOn: '2027-01-15',
        closesTime: '16:30',
        seats: [{ officeTitle: 'Town Council', seatCount: 3, termYears: 2 }],
        eligibility: ['At least 21 years of age', 'Resident of the Town of Frankford for 1 year'],
        whereToFile: 'Town Hall, written notice of intention',
      },
    });
    expect(frankfordWithNotice.source).toBe('solicitation_notice');
    expect(frankfordWithNotice.closesOn).toBe('2027-01-15');
    expect(frankfordWithNotice.closesTime).toBe('16:30');
    expect(frankfordWithNotice.solicitationOpensOn).toBe(deSolicitationNoticeDay('2027-01-15'));
    expect(frankfordWithNotice.seats).toEqual([
      { officeTitle: 'Town Council', seatCount: 3, termYears: 2 },
    ]);
    expect(frankfordWithNotice.eligibility).toHaveLength(2);
    expect(frankfordWithNotice.citation).toEqual(DE_MUNI_SOLICITATION_CITATION);

    // Ellendale: posted notice closes 2026-12-10 14:00 (earlier than charter's 2026-12-23).
    const ellendale = resolveDeMunicipalFiling({
      municipality: 'Ellendale',
      electionDate: '2027-01-02',
      holidays: testHolidays,
      notice: {
        municipality: 'Ellendale',
        sourceUrl:
          'https://elections.delaware.gov/municipality/ellendale/2027_EllendaleCandidateSolicitationNotice.pdf',
        electionDate: '2027-01-02',
        closesOn: '2026-12-10',
        closesTime: '14:00',
        seats: [{ officeTitle: 'Town Council', seatCount: 2, termYears: 2 }],
        eligibility: ['Registered voter of the Town of Ellendale'],
        whereToFile: 'Secretary of the Council',
      },
    });
    expect(ellendale.source).toBe('solicitation_notice');
    expect(ellendale.closesOn).toBe('2026-12-10');
    expect(ellendale.closesTime).toBe('14:00');
  });
});
