import { describe, expect, it } from 'vitest';
import type { CandidacyStatus } from '../schemas/civic.ts';
import { currentRace, personStanding } from './person-standing.ts';

const BEFORE = new Date('2026-10-01T12:00:00.000Z');
const AFTER = new Date('2026-11-05T12:00:00.000Z');

const race = (status: CandidacyStatus, office = 'run for', electionDate = '2026-11-03') => ({
  status,
  electionDate,
  office,
});
const seat = (office = 'held', termEndedOn: string | null = null) => ({
  current: true,
  termEndedOn,
  office,
});

describe('currentRace', () => {
  it('is the race that was filed, not left, and whose election is not over', () => {
    for (const status of ['filed', 'qualified', 'on_ballot', 'advanced'] as const) {
      const run = race(status);
      expect(currentRace({ candidacies: [run] }, BEFORE), status).toBe(run);
      expect(currentRace({ candidacies: [run] }, AFTER), status).toBeNull();
    }
    for (const status of [
      'committee_registered',
      'withdrawn',
      'disqualified',
      'won',
      'lost',
    ] as const) {
      expect(currentRace({ candidacies: [race(status)] }, BEFORE), status).toBeNull();
    }
    expect(currentRace({ candidacies: [] }, BEFORE)).toBeNull();
  });

  it('is not hidden by a race the person left or a committee for a later year', () => {
    const senate = race('on_ballot', 'Senate');
    const left = race('withdrawn', 'House');
    expect(currentRace({ candidacies: [left, senate] }, BEFORE)).toBe(senate);
    const later = race('committee_registered', 'Governor', '2030-11-05');
    expect(currentRace({ candidacies: [later, senate] }, BEFORE)).toBe(senate);
    expect(personStanding({ candidacies: [later, left, senate], seats: [seat()] }, BEFORE)).toEqual(
      {
        status: 'filed',
        office: 'Senate',
        race: senate,
      },
    );
    expect(personStanding({ candidacies: [later, senate], seats: [seat()] }, AFTER).status).toBe(
      'holds',
    );
  });

  it('is the next election of two, and the first given of one day', () => {
    const next = race('filed', 'this year');
    const later = race('filed', 'later', '2028-11-07');
    expect(currentRace({ candidacies: [later, next] }, BEFORE)).toBe(next);
    expect(currentRace({ candidacies: [later, next] }, AFTER)).toBe(later);
    const sameDay = race('on_ballot', 'same day');
    expect(currentRace({ candidacies: [sameDay, next] }, BEFORE)).toBe(sameDay);
  });

  it('lasts to the end of election day in the last place that votes', () => {
    const run = race('on_ballot');
    expect(currentRace({ candidacies: [run] }, new Date('2026-11-04T11:59:59.000Z'))).toBe(run);
    expect(currentRace({ candidacies: [run] }, new Date('2026-11-04T12:00:00.000Z'))).toBeNull();
  });
});

describe('personStanding', () => {
  it('names the race of now, then the seat held, then the last race', () => {
    const run = race('filed');
    const both = { candidacies: [run], seats: [seat()] };
    expect(personStanding(both, BEFORE)).toEqual({ status: 'filed', office: 'run for', race: run });
    expect(personStanding(both, AFTER)).toEqual({ status: 'holds', office: 'held', race: null });
    expect(personStanding({ ...both, seats: [] }, AFTER)).toEqual({
      status: 'filed',
      office: 'run for',
      race: run,
    });
    expect(personStanding({ candidacies: [], seats: [] }, AFTER)).toEqual({
      status: 'none',
      office: null,
      race: null,
    });
  });

  it('a holder with a committee, a race won or a race left is named by the seat', () => {
    for (const status of ['committee_registered', 'won', 'withdrawn', 'lost'] as const) {
      const person = { candidacies: [race(status)], seats: [seat()] };
      expect(personStanding(person, BEFORE), status).toMatchObject({ status: 'holds', race: null });
    }
  });

  it('says how the last race stands, and nothing of one lost or left', () => {
    const cases = {
      committee_registered: 'committee',
      won: 'won',
      withdrawn: 'none',
      disqualified: 'none',
      lost: 'none',
    } as const;
    for (const [status, said] of Object.entries(cases)) {
      const person = { candidacies: [race(status as CandidacyStatus)], seats: [] };
      expect(personStanding(person, AFTER), status).toMatchObject({
        status: said,
        office: 'run for',
      });
    }
  });

  it('a seat past its last day without the mark has run out, and is not said to be held', () => {
    const standing = (over: object, now = AFTER) =>
      personStanding(
        { candidacies: [], seats: [{ ...seat(), termEnd: '2026-10-31', ...over }] },
        now,
      );
    const ran = { status: 'term_ran', office: 'held', race: null, ranTo: '2026-10-31' };
    expect(standing({})).toEqual(ran);
    expect(standing({}, BEFORE).status).toBe('holds');
    expect(standing({ termEndedOn: '2026-10-31' }).status).toBe('term_ended');
    // The day is the office's own: 02:00 UTC on November 1 is October 31 in New York.
    const night = new Date('2026-11-01T02:00:00.000Z');
    expect(standing({ timezone: 'America/New_York' }, night).status).toBe('holds');
  });

  it('a seat whose term ended is not said to be held, and a former seat is not read', () => {
    const ended = { candidacies: [], seats: [seat('held', '2026-01-04')] };
    expect(personStanding(ended, AFTER).status).toBe('term_ended');
    const former = { candidacies: [], seats: [{ ...seat(), current: false }] };
    expect(personStanding(former, AFTER).status).toBe('none');
  });
});
