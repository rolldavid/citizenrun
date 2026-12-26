import { describe, expect, it } from 'vitest';
import { LEGISLATORS_YAML_URL } from '../../sources/congress-terms.ts';
import type { CongressTerm } from '../../sources/congress-terms.ts';
import { emptyClientState } from '../local/state.ts';
import { legistarClientOf, termHistory } from './histories.ts';
import type { HistorySources } from './histories.ts';
import {
  CITY_PROCESSED,
  CITY_RECORDS,
  TODAY,
  cityState,
  stateRecord,
} from './zz-derive.fixtures.ts';

const COUNCIL = { officeTypeId: 'city-council', bothChambers: false };
const SENATE = { officeTypeId: 'state-senate', bothChambers: false };
const CHECKED = '2027-01-05T00:00:00.000Z';

function rep(start: string, end: string, district = 1): CongressTerm {
  return { type: 'rep', start, end, state: 'ZZ', district, senateClass: null };
}

function sources(extra: Partial<HistorySources> = {}): HistorySources {
  return { congress: null, openStates: null, legistar: new Map(), ...extra };
}

describe('term histories', () => {
  it('each Congress term of the seat is one term; a break or another seat ends the run', () => {
    const members = new Map([
      [
        'Z000001',
        {
          bioguide: 'Z000001',
          terms: [
            rep('2015-01-06', '2017-01-03'),
            rep('2019-01-03', '2021-01-03'),
            rep('2021-01-03', '2023-01-03', 2),
            rep('2023-01-03', '2025-01-03'),
            rep('2025-01-03', '2027-01-03'),
            rep('2027-01-03', '2029-01-03'),
          ],
        },
      ],
    ]);
    expect(
      termHistory(
        { personKey: 'bioguide:Z000001', termYears: 2, today: TODAY, ...COUNCIL },
        sources({ congress: { members, checkedAt: CHECKED } }),
      ),
    ).toEqual({
      consecutive: 3,
      lifetime: 5,
      runStart: '2023-01-03',
      firstServed: '2015-01-06',
      shortRoles: 0,
      seats: [],
      sourceUrl: LEGISLATORS_YAML_URL,
      checkedAt: CHECKED,
    });
  });

  it('Legistar records of the main body count by their days; a chair record beside a member one counts once', () => {
    const state = {
      ...cityState(),
      records: [
        ...cityState().records,
        stateRecord('201', 'Sam Ortiz', '2027-01-01', '2027-12-31', 'Council President'),
        { ...stateRecord('201', 'Sam Ortiz', '2023-02-01', '2023-03-01'), memberType: 'Staff' },
      ],
    };
    const asked = { personKey: 'legistar:zz-city:201', termYears: 2, today: TODAY, ...COUNCIL };
    const legistar = sources({ legistar: new Map([['zz-city', state]]) });
    const found = termHistory(asked, legistar);
    expect(found).toEqual({
      consecutive: 2,
      lifetime: 2,
      runStart: expect.any(String) as string,
      firstServed: expect.any(String) as string,
      shortRoles: 0,
      seats: [],
      sourceUrl: CITY_RECORDS,
      checkedAt: CITY_PROCESSED,
    });
    // The present term may run on for longer than the days served.
    expect(termHistory({ ...asked, termEnd: '2030-12-31' }, legistar)?.lifetime).toBe(3);
  });

  it('counts the days in the chamber once, and a time with no first day as short', () => {
    const id = 'ocd-person/00000000-0000-4000-8000-000000000001';
    const role = (startDate: string | null, endDate: string | null) => ({
      type: 'upper',
      district: '23',
      startDate,
      endDate,
    });
    const read = (...roles: ReturnType<typeof role>[]) =>
      termHistory(
        { personKey: `openstates:${id}`, termYears: 4, today: '2026-12-26', ...SENATE },
        sources({
          openStates: {
            people: new Map([[id, { id, state: 'ZZ', roles }]]),
            checkedAt: CHECKED,
          },
        }),
      );
    expect(read(role('2025-01-06', null), role('2024-12-03', '2025-01-05'))).toMatchObject({
      consecutive: 1,
      runStart: '2024-12-03',
      shortRoles: 0,
    });
    // The same time under two district numbers.
    expect(
      read(
        { ...role('2017-01-10', '2025-01-05'), district: '24' },
        role('2017-01-10', '2025-01-04'),
        role('2025-01-06', null),
      ),
    ).toMatchObject({
      consecutive: 2,
      lifetime: 3,
      runStart: '2017-01-10',
      seats: [{ districts: ['23', '24'], from: '2017-01-10', until: null }],
    });
    expect(read(role('2025-01-06', null))).toMatchObject({ consecutive: 1, shortRoles: 0 });
    // Nothing says that a role with no first day was a whole term.
    expect(read(role('2025-01-06', null), role(null, '2025-01-05'))).toMatchObject({
      consecutive: 2,
      runStart: null,
      shortRoles: 1,
    });
    expect(read(role('2019-10-10', null))).toMatchObject({
      consecutive: 2,
      runStart: '2019-10-10',
      shortRoles: 0,
    });
  });

  it('a Legistar person with no current record, or a client never read, has none', () => {
    const state = {
      ...emptyClientState('zz-city'),
      main_body_id: '7',
      processed_at: CITY_PROCESSED,
      records: [stateRecord('201', 'Sam Ortiz', '2021-01-01', '2024-12-31')],
    };
    const holder = { personKey: 'legistar:zz-city:201', termYears: 2, today: TODAY, ...COUNCIL };
    expect(termHistory(holder, sources({ legistar: new Map([['zz-city', state]]) }))).toBeNull();
    expect(
      termHistory(
        holder,
        sources({ legistar: new Map([['zz-city', emptyClientState('zz-city')]]) }),
      ),
    ).toBeNull();
    expect(termHistory({ ...holder, personKey: 'wikidata:Q1' }, sources())).toBeNull();
  });

  it('names the client of a Legistar person key only', () => {
    expect(legistarClientOf('legistar:zz-city:201')).toBe('zz-city');
    expect(legistarClientOf('bioguide:Z000001')).toBeNull();
  });
});
