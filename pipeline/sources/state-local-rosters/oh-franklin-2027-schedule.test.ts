import { describe, expect, it } from 'vitest';
import {
  OH_FRANKLIN_2027_ELECTION_DATE,
  OH_FRANKLIN_2027_SCHEDULE_URL,
  confirmOh2023WinnerAgainstFranklinSchedule,
  extractWinnerSurname,
  parseFranklin2027ScheduleLines,
} from './oh-franklin-2027-schedule.ts';

describe('Franklin County 2027 General Election Schedule surname confirmation parser', () => {
  const SAMPLE_LINES = [
    'FRANKLIN COUNTY BOARD OF ELECTIONS',
    '2027 General Election Schedule',
    'November 2, 2027',
    'CITY OF HILLIARD',
    'Member of Council (3 to be elected) .......... [Carter, Vance, Brooks]',
    'VILLAGE OF RIVERLEA',
    'Mayor .................... [Miller]',
    'Member of Council (2) ........... [Lane, ]',
    'BLENDON TOWNSHIP',
    'Township Trustee (1) ........ [Quinn]',
    'Township Fiscal Officer ........ []',
    'BEXLEY CITY SCHOOL DISTRICT',
    'Member of Board of Education (2) ...... [Ellis, Mercer]',
  ];

  it('parses places, offices, seats up, surnames in brackets, and blank brackets without emitting full holders', () => {
    const parsed = parseFranklin2027ScheduleLines(SAMPLE_LINES);
    expect(parsed).toHaveLength(6);

    const hilliard = parsed[0];
    expect(hilliard).toMatchObject({
      place: 'CITY OF HILLIARD',
      officeKind: 'city-council',
      seatsUp: 3,
      holderSurnames: ['Carter', 'Vance', 'Brooks'],
      hasBlankBracket: false,
      electionDate: OH_FRANKLIN_2027_ELECTION_DATE,
      sourceUrl: OH_FRANKLIN_2027_SCHEDULE_URL,
    });

    const blendonFo = parsed.find(
      (e) => e.place === 'BLENDON TOWNSHIP' && e.officeKind === 'township-officer',
    );
    expect(blendonFo?.holderSurnames).toEqual([]);
    expect(blendonFo?.hasBlankBracket).toBe(true);
  });

  it('confirms matching 2023 winners, flags mismatches, and flags blank brackets cleanly', () => {
    const schedule = parseFranklin2027ScheduleLines(SAMPLE_LINES);

    expect(extractWinnerSurname('Alex Carter Jr.')).toBe('carter');

    const confirmed = confirmOh2023WinnerAgainstFranklinSchedule(
      'Jordan Vance',
      'Hilliard city',
      'city-council',
      schedule,
    );
    expect(confirmed.confirmed).toBe(true);
    expect(confirmed.status).toBe('confirmed');

    const mismatch = confirmOh2023WinnerAgainstFranklinSchedule(
      'Morgan Hayes',
      'Village of Riverlea',
      'mayor',
      schedule,
    );
    expect(mismatch.confirmed).toBe(false);
    expect(mismatch.status).toBe('surname_mismatch');
    expect(mismatch.expectedSurnames).toEqual(['Miller']);

    const blank = confirmOh2023WinnerAgainstFranklinSchedule(
      'Casey Mercer',
      'Blendon township',
      'township-officer',
      schedule,
    );
    expect(blank.confirmed).toBe(false);
    expect(blank.status).toBe('blank_bracket_possible_vacancy_or_appointment');

    const absent = confirmOh2023WinnerAgainstFranklinSchedule(
      'Devon Park',
      'City of Dublin',
      'mayor',
      schedule,
    );
    expect(absent.confirmed).toBe(false);
    expect(absent.status).toBe('not_in_schedule');
  });
});
