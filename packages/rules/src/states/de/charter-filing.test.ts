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
  lookupDeCharterRuleByUnitKey,
  resolveDeMunicipalFiling,
} from './charter-filing.ts';

const testHolidays: StateHolidays = (year) => ({
  state: 'DE',
  year,
  holidays: federalHolidays(year),
});

describe('Delaware charter municipal filing rules', () => {
  it('covers 45 charter municipalities plus Frankford with unique slugs and census keys', () => {
    expect(DE_CHARTER_FILING_RULES).toHaveLength(46);
    expect(new Set(DE_CHARTER_FILING_RULES.map((r) => r.slug)).size).toBe(46);
    expect(new Set(DE_CHARTER_FILING_RULES.map((r) => r.unitKey)).size).toBe(46);
    expect(deMunicipalitySlug('Town of New Castle')).toBe('newcastle');
    expect(lookupDeCharterRule('Bethany Beach town')?.name).toBe('Bethany Beach');
    expect(lookupDeCharterRuleByUnitKey('census:124144')?.name).toBe('Camden');
    expect(lookupDeCharterRuleByUnitKey('census:101819')?.name).toBe('Frankford');
  });

  it('closes Camden and Frederica on 2027-01-29 (last Friday of January) and opens 2026-12-07', () => {
    const camden = resolveDeMunicipalFiling({
      municipality: 'Camden',
      electionDate: '2027-02-27',
      holidays: testHolidays,
    });
    expect(camden.opensOn).toBe('2026-12-07');
    expect(camden.closesOn).toBe('2027-01-29');
    expect(camden.closesTime).toBe('close of business');
    expect(camden.solicitationOpensOn).toBe('2027-01-09');

    const frederica = resolveDeMunicipalFiling({
      municipality: 'Frederica',
      electionDate: '2027-03-06',
      holidays: testHolidays,
    });
    expect(frederica.opensOn).toBe('2026-12-07');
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

  it('computes Slaughter Beach, Little Creek, Kenton, Delmar, Ardencroft, and Ocean View fee', () => {
    // Slaughter Beach: Friday before the first Saturday in June (June 5, 2027 -> June 4, 2027 17:00).
    const slaughter = resolveDeMunicipalFiling({
      municipality: 'Slaughter Beach',
      electionDate: '2027-07-03',
      holidays: testHolidays,
    });
    expect(slaughter.closesOn).toBe('2027-06-04');
    expect(slaughter.closesTime).toBe('17:00');
    expect(slaughter.whereToFile).toBe('Mayor or Secretary');

    // Little Creek: Monday before election (2027-03-01 16:30), opens 3rd Monday before (2027-02-15).
    const littleCreek = resolveDeMunicipalFiling({
      municipality: 'Little Creek',
      electionDate: '2027-03-06',
      holidays: testHolidays,
    });
    expect(littleCreek.opensOn).toBe('2027-02-15');
    expect(littleCreek.closesOn).toBe('2027-03-01');
    expect(littleCreek.closesTime).toBe('16:30');

    // Kenton (even-year election): first Monday in February at 20:00, self or 5 signers.
    const kenton = resolveDeMunicipalFiling({
      municipality: 'Kenton',
      electionDate: '2028-03-06',
      holidays: testHolidays,
    });
    expect(kenton.closesOn).toBe('2028-02-07');
    expect(kenton.closesTime).toBe('20:00');
    expect(kenton.signatures).toBe('self or 5');
    expect(kenton.signaturesRequired).toBe(0);

    // Delmar (even-year election): 30 days before first Monday in October (2028-10-02 -> Sat Sep 2 -> Tue Sep 5 after Labor Day).
    const delmar = resolveDeMunicipalFiling({
      municipality: 'Delmar',
      electionDate: '2028-10-02',
      holidays: testHolidays,
    });
    expect(delmar.closesOn).toBe('2028-09-05');
    expect(delmar.movedForWeekendOrHoliday).toBe(true);

    // Ardencroft: 30 days before election, 10 signers.
    const ardencroft = resolveDeMunicipalFiling({
      municipality: 'Ardencroft',
      electionDate: '2027-06-15',
      holidays: testHolidays,
    });
    expect(ardencroft.closesOn).toBe('2027-05-17');
    expect(ardencroft.signatures).toBe('10');
    expect(ardencroft.signaturesRequired).toBe(10);

    // Ocean View: 45 days before election, $50.00 fee (5000 cents).
    const oceanView = resolveDeMunicipalFiling({
      municipality: 'Ocean View',
      electionDate: '2027-04-10',
      holidays: testHolidays,
    });
    expect(oceanView.closesOn).toBe('2027-02-24');
    expect(oceanView.feeCents).toBe(5000);
  });

  it('computes prior-year December deadlines (Greenwood) and last-working-day deadlines (Dover)', () => {
    const greenwood = resolveDeMunicipalFiling({
      municipality: 'Greenwood',
      electionDate: '2027-01-16',
      holidays: testHolidays,
    });
    expect(greenwood.closesOn).toBe('2026-12-11');
    expect(greenwood.closesTime).toBe('17:00');

    // Dover: opens first business day of January (Jan 4, 2027), closes last working day (Jan 29, 2027).
    const dover = resolveDeMunicipalFiling({
      municipality: 'Dover',
      electionDate: '2027-04-20',
      holidays: testHolidays,
    });
    expect(dover.opensOn).toBe('2027-01-04');
    expect(dover.closesOn).toBe('2027-01-29');
    expect(dover.closesTime).toBe('16:30');
    expect(dover.signatures).toBe('10 to 25');
    expect(dover.signaturesRequired).toBe(10);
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
        seats: [{ officeTitle: 'Town Council Members', seatCount: 2, termYears: 2 }],
        eligibility: ['At least 18 years of age', 'Resident of the Town of Frankford for 1 year'],
        whereToFile: 'Frankford Town Hall',
      },
    });
    expect(frankfordWithNotice.source).toBe('solicitation_notice');
    expect(frankfordWithNotice.closesOn).toBe('2027-01-15');
    expect(frankfordWithNotice.closesTime).toBe('16:30');
    expect(frankfordWithNotice.solicitationOpensOn).toBe(deSolicitationNoticeDay('2027-01-15'));
    expect(frankfordWithNotice.seats).toEqual([
      { officeTitle: 'Town Council Members', seatCount: 2, termYears: 2 },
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
        seats: [{ officeTitle: 'Council persons', seatCount: 2, termYears: null }],
        eligibility: [
          'At least 21 years of age',
          'Resident of the Town of Ellendale for 12 months',
        ],
        whereToFile: 'Secretary of the Council',
      },
    });
    expect(ellendale.source).toBe('solicitation_notice');
    expect(ellendale.closesOn).toBe('2026-12-10');
    expect(ellendale.closesTime).toBe('14:00');
    expect(ellendale.signatures).toBe('self or 5');
    expect(ellendale.signaturesRequired).toBe(0);
  });
});
