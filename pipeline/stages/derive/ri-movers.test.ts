import { describe, expect, it } from 'vitest';
import {
  RI_NEW_TERM_WATCH_DATE,
  detectRiCrossOfficeMovers,
  normalizeRiMoverName,
} from './ri-movers.ts';

describe('Rhode Island cross-office mover join and vacated-seat watch', () => {
  it('flags a West Warwick school committee holder who won a House seat for resignation watch from January 5 without closing the school seat', () => {
    const watches = detectRiCrossOfficeMovers({
      continuing: [
        {
          officeKey: 'ri-west-warwick-school-committee-ward-5',
          officeTypeId: 'school-board',
          seatLabel: 'Ward 5',
          municipality: 'West Warwick',
          personKey: 'results:ri-ww-1',
          personName: 'Jordan M. Rivera',
          electedOn: '2024-11-05',
          termEnd: '2028-11-30',
        },
      ],
      winners: [
        {
          officeKey: 'ri-state-house-district-27',
          officeTypeId: 'state-house',
          seatLabel: null,
          municipalities: ['West Warwick', 'Coventry'],
          personKey: null,
          personName: 'Jordan Rivera',
          electionDate: '2026-11-03',
          takesOfficeOn: RI_NEW_TERM_WATCH_DATE,
        },
      ],
    });

    expect(watches).toHaveLength(1);
    expect(watches[0]).toMatchObject({
      priorOfficeKey: 'ri-west-warwick-school-committee-ward-5',
      newOfficeKey: 'ri-state-house-district-27',
      municipality: 'West Warwick',
      watchFrom: '2027-01-05',
      status: 'watch_for_resignation',
      corroborated: false,
      closesPriorSeat: false,
    });
  });

  it('keeps both offices visible for a House winner who also holds a town council seat', () => {
    const watches = detectRiCrossOfficeMovers({
      continuing: [
        {
          officeKey: 'ri-barrington-town-council',
          officeTypeId: 'city-council',
          seatLabel: null,
          municipality: 'Barrington',
          personKey: 'results:ri-bar-1',
          personName: 'Casey L. Morgan',
          electedOn: '2024-11-05',
          termEnd: '2028-11-30',
        },
      ],
      winners: [
        {
          officeKey: 'ri-state-house-district-66',
          officeTypeId: 'state-house',
          seatLabel: null,
          municipalities: ['Barrington', 'East Providence'],
          personKey: 'results:ri-bar-1',
          personName: 'Casey Morgan',
          electionDate: '2026-11-03',
          takesOfficeOn: RI_NEW_TERM_WATCH_DATE,
        },
      ],
    });

    expect(watches).toHaveLength(1);
    expect(watches[0]).toMatchObject({
      status: 'dual_office_allowed',
      corroborated: true,
      closesPriorSeat: false,
    });
  });

  it('never joins identical names across two different Rhode Island towns', () => {
    const watches = detectRiCrossOfficeMovers({
      continuing: [
        {
          officeKey: 'ri-warwick-school-committee',
          officeTypeId: 'school-board',
          seatLabel: null,
          municipality: 'Warwick',
          personKey: 'results:ri-w-1',
          personName: 'Alex Smith',
          electedOn: '2024-11-05',
          termEnd: '2028-11-30',
        },
      ],
      winners: [
        {
          officeKey: 'ri-cranston-city-council-ward-2',
          officeTypeId: 'city-council',
          seatLabel: 'Ward 2',
          municipalities: ['Cranston'],
          personKey: null,
          personName: 'Alex Smith',
          electionDate: '2026-11-03',
          takesOfficeOn: RI_NEW_TERM_WATCH_DATE,
        },
      ],
    });

    expect(watches).toEqual([]);
  });

  it('marks municipalities with intervening special council elections so 2024 winners are not assumed current', () => {
    const watches = detectRiCrossOfficeMovers({
      continuing: [
        {
          officeKey: 'ri-coventry-town-council-district-4',
          officeTypeId: 'city-council',
          seatLabel: 'District 4',
          municipality: 'Coventry',
          personKey: 'results:ri-cov-4',
          personName: 'Taylor Brooks',
          electedOn: '2024-11-05',
          termEnd: '2028-11-30',
        },
      ],
      winners: [
        {
          officeKey: 'ri-state-house-district-26',
          officeTypeId: 'state-house',
          seatLabel: null,
          municipalities: ['Coventry', 'West Warwick'],
          personKey: null,
          personName: 'Taylor Brooks',
          electionDate: '2026-11-03',
          takesOfficeOn: RI_NEW_TERM_WATCH_DATE,
        },
      ],
      interveningSpecialPlaces: new Set([
        'coventry',
        'north providence',
        'providence',
        'charlestown',
      ]),
    });

    expect(watches).toHaveLength(1);
    expect(watches[0]?.status).toBe('intervening_special_election');
    expect(watches[0]?.closesPriorSeat).toBe(false);
    expect(normalizeRiMoverName('Taylor A. Brooks, Jr.')).toBe('taylor brooks');
  });
});
