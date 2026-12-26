import { describe, expect, it } from 'vitest';
import {
  LA_2026_SPECIAL_PROCLAMATIONS,
  laProclamationsToSpecialEntries,
  mergeLaSpecialEntries,
  parseLaProclamationSeats,
  parseLaProclamationText,
} from './la-proclamations.ts';

describe('Louisiana gubernatorial special-election proclamations', () => {
  it('parses special election proclamations, skips holidays, and ignores prior vacancy dates', () => {
    const clintonText = `
      PROCLAMATION NUMBER 12 JML 2026
      SPECIAL ELECTION - ALDERMAN, TOWN OF CLINTON, PARISH OF EAST FELICIANA
      WHEREAS, a vacancy occurred on July 7, 2026 in the office of Alderman;
      NOW THEREFORE, candidates shall qualify from August 3, 2027 through August 5, 2027.
      A special primary election shall be held on October 9, 2027, and a special general election
      shall be held on November 20, 2027.
    `;
    const parsed = parseLaProclamationText(
      clintonText,
      'https://gov.louisiana.gov/assets/2026-Proclamations/12-JML-2026-Proclamation.pdf',
    );
    expect(parsed).toEqual({
      number: 12,
      proclamationYear: 2026,
      officeAndPlace: 'ALDERMAN, TOWN OF CLINTON, PARISH OF EAST FELICIANA',
      seats: 1,
      qualifyingOpens: '2027-08-03',
      qualifyingCloses: '2027-08-05',
      primaryDate: '2027-10-09',
      generalDate: '2027-11-20',
      sourceUrl: 'https://gov.louisiana.gov/assets/2026-Proclamations/12-JML-2026-Proclamation.pdf',
    });

    const holidayText = `
      PROCLAMATION NUMBER 5 JML 2026
      STATE HOLIDAY - INDEPENDENCE DAY
      WHEREAS, Friday July 3, 2026 is observed as a state holiday.
    `;
    expect(
      parseLaProclamationText(
        holidayText,
        'https://gov.louisiana.gov/assets/2026-Proclamations/5-JML-2026-Proclamation.pdf',
      ),
    ).toBeNull();
  });

  it('extracts multi-seat counts from proclamation titles', () => {
    expect(parseLaProclamationSeats('TWO ALDERMEN, VILLAGE OF LUCKY, PARISH OF BIENVILLE')).toBe(2);
    expect(
      parseLaProclamationSeats('2 COUNCILMEMBERS, TOWN OF ELTON, PARISH OF JEFFERSON DAVIS'),
    ).toBe(2);
    expect(
      parseLaProclamationSeats(
        'JUSTICE OF THE PEACE, JUSTICE OF THE PEACE DISTRICTS 4, 5, & 6, PARISH OF MADISON',
      ),
    ).toBe(3);
    expect(parseLaProclamationSeats('MAYOR, TOWN OF CULLEN, PARISH OF WEBSTER')).toBe(1);
  });

  it('carries all 27 verified 2026 special orders (31 seats, including Order 13) as valid SpecialElectionEntries', () => {
    expect(LA_2026_SPECIAL_PROCLAMATIONS).toHaveLength(27);
    expect(LA_2026_SPECIAL_PROCLAMATIONS.reduce((sum, o) => sum + o.seats, 0)).toBe(31);
    const aprilOrders = LA_2026_SPECIAL_PROCLAMATIONS.filter((o) => o.primaryDate === '2027-04-17');
    const octoberOrders = LA_2026_SPECIAL_PROCLAMATIONS.filter(
      (o) => o.primaryDate === '2027-10-09',
    );
    expect(aprilOrders).toHaveLength(13);
    expect(octoberOrders).toHaveLength(14);
    expect(
      aprilOrders.every(
        (o) => o.qualifyingOpens === '2027-01-13' && o.qualifyingCloses === '2027-01-15',
      ),
    ).toBe(true);
    expect(
      octoberOrders.every(
        (o) => o.qualifyingOpens === '2027-08-03' && o.qualifyingCloses === '2027-08-05',
      ),
    ).toBe(true);

    const order13 = LA_2026_SPECIAL_PROCLAMATIONS.find((o) => o.number === 13);
    expect(order13).toMatchObject({
      jurisdictionName: 'Allen Parish',
      officeTypeId: 'trial-judge',
      primaryDate: '2027-04-17',
      qualifyingOpens: '2027-01-13',
      qualifyingCloses: '2027-01-15',
    });

    const entries = laProclamationsToSpecialEntries();
    expect(entries).toHaveLength(27);
    expect(new Set(entries.map((e) => e.id)).size).toBe(27);
    // Primary comes first in Louisiana's open-primary system (17 April, not 29 May).
    const order13Entry = entries.find((e) => e.id === 'la-2027-proclamation-13-jml-2026');
    expect(order13Entry?.election_date).toBe('2027-04-17');
    expect(order13Entry?.primary_date).toBeNull();
    const order12Entry = entries.find((e) => e.id === 'la-2027-proclamation-12-jml-2026');
    expect(order12Entry?.election_date).toBe('2027-10-09');
    expect(order12Entry?.primary_date).toBeNull();

    // Joining adds all 27 orders for LA without duplicating existing ids and skips other states.
    expect(mergeLaSpecialEntries([], 'TX')).toEqual([]);
    expect(mergeLaSpecialEntries([], 'LA')).toHaveLength(27);
    expect(mergeLaSpecialEntries(order13Entry ? [order13Entry] : [], 'LA')).toHaveLength(27);
  });
});
