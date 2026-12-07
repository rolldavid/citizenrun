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
        { personKey: 'bioguide:Z000001', termYears: 2, today: TODAY },
        sources({ congress: { members, checkedAt: CHECKED } }),
      ),
    ).toEqual({ consecutive: 3, lifetime: 5, sourceUrl: LEGISLATORS_YAML_URL, checkedAt: CHECKED });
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
    const found = termHistory(
      { personKey: 'legistar:zz-city:201', termYears: 2, today: TODAY },
      sources({ legistar: new Map([['zz-city', state]]) }),
    );
    expect(found).toEqual({
      consecutive: 2,
      lifetime: 2,
      sourceUrl: CITY_RECORDS,
      checkedAt: CITY_PROCESSED,
    });
  });

  it('a Legistar person with no current record, or a client never read, has none', () => {
    const state = {
      ...emptyClientState('zz-city'),
      main_body_id: '7',
      processed_at: CITY_PROCESSED,
      records: [stateRecord('201', 'Sam Ortiz', '2021-01-01', '2024-12-31')],
    };
    const holder = { personKey: 'legistar:zz-city:201', termYears: 2, today: TODAY };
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
