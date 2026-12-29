import { FieldMetaRowSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { holder, office, person } from '../../bundle/testing/rows.ts';
import type { Fact } from '../../lib/facts.ts';
import { OPENSTATES_SETTINGS_URL } from '../../sources/openstates-executive.ts';
import type { KnownSeatVacancyRow } from '../s02-known.ts';
import {
  evaluateSeatStates,
  evaluateSeatVacancies,
  normalizeSeatLabel,
  vacancies,
  vacancyQuote,
} from './vacancies.ts';
import type { SeatStateInput, StatedVacancy } from './vacancies.ts';
import {
  CITY_PROCESSED,
  CITY_RECORDS,
  COUNCIL_4,
  TODAY,
  cityState,
  vacancyRow,
} from './zz-derive.fixtures.ts';

const QUOTE = 'Vacant, Council Member District 4, 2027-02-01 to ';
const AT_LARGE = 'zz-a-city-council-at-large';

function stated(
  extra: Partial<StatedVacancy['row']> = {},
  quote: string | null = QUOTE,
): StatedVacancy {
  return { row: { ...vacancyRow, ...extra }, quote };
}

const NOTICE: Fact = {
  table: 'offices',
  key: COUNCIL_4,
  field: 'vacant_seats_up_next',
  value: 1,
  evidence: {
    kind: 'page',
    value: 1,
    source_url: 'https://example.test/zz/council-notice',
    quote: 'The District 4 seat is vacant.',
    rule_citation: null,
    checked_at: '2027-03-10T00:00:00.000Z',
  },
  origin: 's06-extract',
};

describe('stated vacancies', () => {
  it('a Legistar vacant record on a single-seat office gives 1', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [stated()],
      stage6: [],
    });
    expect(out.facts).toHaveLength(1);
    const [fact] = out.facts;
    expect(fact).toMatchObject({
      table: 'offices',
      key: COUNCIL_4,
      field: 'vacant_seats_up_next',
      value: 1,
      origin: 's10-derive',
      evidence: { kind: 'dataset', source_url: CITY_RECORDS, quote: QUOTE },
    });
    // A stated vacancy is not derived: medium, with no derived mark.
    expect(FieldMetaRowSchema.parse(fact?.meta)).toEqual({
      source_url: CITY_RECORDS,
      quote: QUOTE,
      confidence: 'medium',
      checked_at: CITY_PROCESSED,
    });
    expect(out.counts).toEqual({ vacancies: 1 });
  });

  it('the quote is the line of the stored vacant record or the explicit directory quote', () => {
    const states = new Map([['zz-city', cityState()]]);
    expect(vacancyQuote(vacancyRow, states, TODAY)).toBe(QUOTE);
    expect(vacancyQuote({ ...vacancyRow, start: '2027-02-02' }, states, TODAY)).toBeNull();
    expect(vacancyQuote(vacancyRow, new Map(), TODAY)).toBeNull();
    expect(
      vacancyQuote(
        {
          ...vacancyRow,
          source_url: 'https://example.test/municipal-directory',
          quote: 'Town Council Seat 2 — Vacant',
        },
        new Map(),
        TODAY,
      ),
    ).toBe('Town Council Seat 2 — Vacant');
  });

  it('an at-large office with every seat up counts each stated vacancy', () => {
    const out = vacancies({
      offices: [office(AT_LARGE, { seats: 5, body_size: 5, seats_up_next: 5 })],
      legistar: [
        stated({ office_key: AT_LARGE, seat_label: 'Position 1' }),
        stated({ office_key: AT_LARGE, seat_label: 'Position 4' }),
      ],
      stage6: [],
    });
    expect(out.facts.map((fact) => fact.value)).toEqual([2]);
    // Capped by the seats up next.
    const capped = vacancies({
      offices: [office(AT_LARGE, { seats: 1, seats_up_next: 0 })],
      legistar: [stated({ office_key: AT_LARGE })],
      stage6: [],
    });
    expect(capped.facts.map((fact) => fact.value)).toEqual([0]);
  });

  it('an at-large office with a stagger is vacancy_seat_unknown', () => {
    const out = vacancies({
      offices: [office(AT_LARGE, { seats: 5, body_size: 5, seats_up_next: 3 })],
      legistar: [stated({ office_key: AT_LARGE })],
      stage6: [],
    });
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ vacancy_seat_unknown: 1 });
    // So is any office whose seats up next are not known.
    expect(
      vacancies({ offices: [office(COUNCIL_4)], legistar: [stated()], stage6: [] }).counts,
    ).toEqual({ vacancy_seat_unknown: 1 });
  });

  it('a stage 6 fact passes through', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [],
      stage6: [NOTICE],
    });
    expect(out.facts).toEqual([
      {
        ...NOTICE,
        origin: 's10-derive',
        meta: {
          source_url: NOTICE.evidence.source_url,
          quote: NOTICE.evidence.quote,
          confidence: 'medium',
          checked_at: NOTICE.evidence.checked_at,
        },
      },
    ]);
  });

  it('a record line that is not kept gives no Legistar proof, and is counted', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [stated({}, null)],
      stage6: [],
    });
    expect(out.facts).toEqual([]);
    expect(out.counts).toEqual({ vacancy_unquoted: 1 });
  });

  it('no statement, no value', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [],
      stage6: [],
    });
    expect(out).toEqual({ facts: [], counts: {} });
  });

  it('emits stated vacancies from verified special-election and public-notice records', () => {
    const out = vacancies({
      offices: [office(COUNCIL_4, { seats_up_next: 1 })],
      legistar: [],
      stage6: [],
      specialVacancies: [
        {
          office_key: COUNCIL_4,
          source_url: 'https://townofdundee.com/departments/town-clerk/election/',
          quote:
            'Town of Dundee 2027 Municipal Special Election for Commission Seat 3 on March 9, 2027.',
          verified_on: '2026-12-27',
          seats: 1,
        },
      ],
    });
    expect(out.facts).toHaveLength(1);
    expect(out.facts[0]).toMatchObject({
      table: 'offices',
      key: COUNCIL_4,
      field: 'vacant_seats_up_next',
      value: 1,
      meta: {
        source_url: 'https://townofdundee.com/departments/town-clerk/election/',
        confidence: 'medium',
      },
    });
    expect(out.counts).toEqual({ vacancies: 1 });
  });
});

describe('evaluateSeatVacancies', () => {
  const HOUSE_4 = 'co-us-representative-congressional-district-4';
  const SENATE_18 = 'ar-state-senate-district-18';
  const CHECKED = '2026-12-27T12:00:00.000Z';

  function seatRow(overrides: Partial<KnownSeatVacancyRow> = {}): KnownSeatVacancyRow {
    return {
      office_key: HOUSE_4,
      source: 'openstates-settings',
      status: 'vacant',
      vacated_on: '2026-12-21',
      vacant_until: '2027-01-03',
      source_url: OPENSTATES_SETTINGS_URL,
      checked_at: CHECKED,
      ...overrides,
    };
  }

  it('keeps active vacant seats empty without producing vacant_seats_up_next facts', () => {
    const out = evaluateSeatVacancies({
      today: '2026-12-27',
      offices: [
        office(HOUSE_4, { office_type_id: 'us-house', seats: 1, seats_up_next: 1 }),
        office(SENATE_18, { office_type_id: 'state-senate', seats: 1, seats_up_next: 1 }),
      ],
      seatVacancies: [
        seatRow({ office_key: HOUSE_4, vacant_until: '2027-01-03' }),
        seatRow({ office_key: SENATE_18, vacated_on: null, vacant_until: '2027-01-05' }),
      ],
      currentHolders: [],
    });
    expect([...out.vacantOfficeSlugs].sort()).toEqual([SENATE_18, HOUSE_4]);
    expect(out.reviewQuestions).toEqual([]);
    expect(out.counts).toEqual({ seat_vacant_active: 2 });
  });

  it('opens a review question when vacant_until passes without auto-filling the seat', () => {
    const out = evaluateSeatVacancies({
      today: '2027-01-04',
      offices: [office(HOUSE_4, { office_type_id: 'us-house', seats: 1, seats_up_next: 1 })],
      seatVacancies: [
        seatRow({ office_key: HOUSE_4, status: 'review_due', vacant_until: '2027-01-03' }),
      ],
      currentHolders: [],
    });
    expect(out.vacantOfficeSlugs.has(HOUSE_4)).toBe(true);
    expect(out.reviewQuestions).toEqual([
      {
        office_key: HOUSE_4,
        source: 'openstates-settings',
        vacant_until: '2027-01-03',
        reason: 'vacant_until_passed',
        source_url: OPENSTATES_SETTINGS_URL,
        checked_at: CHECKED,
      },
    ]);
    expect(out.counts).toEqual({ seat_vacancy_review_due: 1 });
  });

  it('clears both vacancy and review question once a current holder is seated', () => {
    const out = evaluateSeatVacancies({
      today: '2027-01-04',
      offices: [office(HOUSE_4, { office_type_id: 'us-house', seats: 1, seats_up_next: 1 })],
      seatVacancies: [
        seatRow({ office_key: HOUSE_4, status: 'review_due', vacant_until: '2027-01-03' }),
      ],
      currentHolders: [holder(HOUSE_4, 'bioguide:Z000899', { since: '2027-01-03', until: null })],
    });
    expect(out.vacantOfficeSlugs.size).toBe(0);
    expect(out.reviewQuestions).toEqual([]);
    expect(out.counts).toEqual({});
  });
});

describe('evaluateSeatStates', () => {
  const MAYOR = 'zz-metro-mayor';
  const ATTORNEY = 'zz-metro-state-attorney';
  const BOARD = 'zz-metro-school-board-at-large';
  const CHECKED = '2026-12-27T12:00:00.000Z';
  const ORDER_URL = 'https://example.gov/executive-orders/2026-42';

  function event(overrides: Partial<SeatStateInput> = {}): SeatStateInput {
    return {
      office_key: MAYOR,
      seat_label: null,
      state: 'empty_since',
      effective_on: '2026-12-21',
      vacant_until: null,
      vacant_seats_count: null,
      person_key: null,
      person_name: null,
      source: 'official-act',
      basis: 'resignation_order',
      source_url: ORDER_URL,
      quote: 'Resigned effective December 21, 2026.',
      checked_at: CHECKED,
      ...overrides,
    };
  }

  it('stores empty_since with vacant_as_of and blocks prior-winner auto-fill for single-seat offices', () => {
    const out = evaluateSeatStates({
      today: '2026-12-27',
      offices: [office(MAYOR, { seats: 1, seats_up_next: 1 })],
      seatEvents: [event({ state: 'empty_since', effective_on: '2026-12-21' })],
      currentHolders: [],
    });
    expect(out.vacantOfficeSlugs.has(MAYOR)).toBe(true);
    expect(out.emptySeatByOffice.get(MAYOR)).toMatchObject({
      office_key: MAYOR,
      effective_on: '2026-12-21',
      source_url: ORDER_URL,
    });
    expect(out.seatStates).toEqual([
      expect.objectContaining({
        office_key: MAYOR,
        state: 'empty_since',
        effective_on: '2026-12-21',
        vacant_as_of: '2026-12-21',
        source_url: ORDER_URL,
        basis: 'resignation_order',
      }),
    ]);
    expect(out.counts).toEqual({ seat_vacant_active: 1 });
  });

  it('keeps leaves_on seated before the effective day and transitions to empty_since on and after it', () => {
    const departingPerson = person('roster:zz:bill', {
      name: 'Bill Rivera',
      first_name: 'Bill',
      last_name: 'Rivera',
    });
    const departingHolder = holder(MAYOR, departingPerson.source_key, {
      since: '2023-01-02',
      field_meta: {
        person: {
          source_url: 'https://example.gov/roster',
          quote: 'Mayor Bill Rivera',
          confidence: 'medium',
          checked_at: '2026-12-20T00:00:00.000Z',
        },
      },
    });
    const leaveEvent = event({
      state: 'leaves_on',
      effective_on: '2027-01-10',
      person_name: 'William Rivera',
      basis: 'scheduled_departure',
      quote: 'William Rivera leaves office on January 10, 2027.',
    });

    // Before effective_on: stays seated, NOT in vacantOfficeSlugs, vacant_as_of is null.
    const before = evaluateSeatStates({
      today: '2027-01-05',
      offices: [office(MAYOR, { seats: 1 })],
      seatEvents: [leaveEvent],
      currentHolders: [departingHolder],
      people: new Map([[departingPerson.source_key, departingPerson]]),
    });
    expect(before.vacantOfficeSlugs.has(MAYOR)).toBe(false);
    expect(before.seatStates).toEqual([
      expect.objectContaining({
        office_key: MAYOR,
        state: 'leaves_on',
        effective_on: '2027-01-10',
        vacant_as_of: null,
        person_name: 'William Rivera',
      }),
    ]);
    expect(before.counts).toEqual({ seat_leaves_on: 1 });

    // On effective_on: transitions to empty_since even when the stale roster still names Bill Rivera.
    const onDay = evaluateSeatStates({
      today: '2027-01-10',
      offices: [office(MAYOR, { seats: 1 })],
      seatEvents: [leaveEvent],
      currentHolders: [departingHolder],
      people: new Map([[departingPerson.source_key, departingPerson]]),
    });
    expect(onDay.vacantOfficeSlugs.has(MAYOR)).toBe(true);
    expect(onDay.seatStates).toEqual([
      expect.objectContaining({
        office_key: MAYOR,
        state: 'empty_since',
        effective_on: '2027-01-10',
        vacant_as_of: '2027-01-10',
      }),
    ]);

    // Once a genuinely new successor is seated on/after effective_on, the vacancy clears.
    const successor = person('roster:zz:dana', {
      name: 'Dana Fox',
      first_name: 'Dana',
      last_name: 'Fox',
    });
    const successorHolder = holder(MAYOR, successor.source_key, { since: '2027-01-10' });
    const cleared = evaluateSeatStates({
      today: '2027-01-12',
      offices: [office(MAYOR, { seats: 1 })],
      seatEvents: [leaveEvent],
      currentHolders: [successorHolder],
      people: new Map([[successor.source_key, successor]]),
    });
    expect(cleared.vacantOfficeSlugs.size).toBe(0);
    expect(cleared.seatStates).toEqual([]);
  });

  it('stores suspended distinctly with effective day and proof without marking the seat empty', () => {
    const suspendEvent = event({
      office_key: ATTORNEY,
      state: 'suspended',
      effective_on: '2026-12-21',
      person_name: 'Morgan Ellis',
      basis: 'executive_suspension_order',
      quote: 'Suspends Morgan Ellis as State Attorney effective December 21, 2026.',
    });

    // Before effective_on: suspension is pending and not active yet.
    const before = evaluateSeatStates({
      today: '2026-12-20',
      offices: [office(ATTORNEY, { seats: 1 })],
      seatEvents: [suspendEvent],
      currentHolders: [],
    });
    expect(before.seatStates).toEqual([]);
    expect(before.vacantOfficeSlugs.size).toBe(0);
    expect(before.counts).toEqual({ seat_suspension_pending: 1 });

    // On/after effective_on: stored as suspended with vacant_as_of === null and NOT in vacantOfficeSlugs.
    const active = evaluateSeatStates({
      today: '2026-12-21',
      offices: [office(ATTORNEY, { seats: 1 })],
      seatEvents: [suspendEvent],
      currentHolders: [],
    });
    expect(active.vacantOfficeSlugs.has(ATTORNEY)).toBe(false);
    expect(active.seatStates).toEqual([
      expect.objectContaining({
        office_key: ATTORNEY,
        state: 'suspended',
        effective_on: '2026-12-21',
        vacant_as_of: null,
        person_name: 'Morgan Ellis',
        source_url: ORDER_URL,
        basis: 'executive_suspension_order',
      }),
    ]);
    expect(active.counts).toEqual({ seat_suspended: 1 });
  });

  it('tracks multi-seat board vacancies by seat_label and only counts unlabeled vacancies', () => {
    const out = evaluateSeatStates({
      today: '2027-03-20',
      offices: [office(BOARD, { seats: 5, body_size: 5, seats_up_next: 5 })],
      legistarVacancies: [
        stated({ office_key: BOARD, seat_label: 'Position 2', start: '2027-02-01' }),
        stated({ office_key: BOARD, seat_label: null, start: '2027-02-15' }),
      ],
      currentHolders: [],
    });
    // Multi-seat board is never added to single-seat vacantOfficeSlugs.
    expect(out.vacantOfficeSlugs.has(BOARD)).toBe(false);
    // Labeled seat is tracked by normalized seat_label.
    expect(out.vacantSeatsByBoard.get(BOARD)?.get(normalizeSeatLabel('Position 2'))).toMatchObject({
      office_key: BOARD,
      seat_label: 'Position 2',
      effective_on: '2027-02-01',
    });
    // Both labeled seat and unlabeled count row are stored with vacant_as_of.
    expect(out.seatStates).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          office_key: BOARD,
          seat_label: 'Position 2',
          state: 'empty_since',
          vacant_as_of: '2027-02-01',
          vacant_seats_count: 1,
        }),
        expect.objectContaining({
          office_key: BOARD,
          seat_label: null,
          state: 'empty_since',
          vacant_as_of: '2027-02-15',
          vacant_seats_count: 1,
        }),
      ]),
    );
  });

  it('treats a future-dated Legistar or empty_since record as leaves_on rather than empty today', () => {
    const out = evaluateSeatStates({
      today: '2027-01-15',
      offices: [office(COUNCIL_4, { seats: 1 }), office(MAYOR, { seats: 1 })],
      legistarVacancies: [stated({ office_key: COUNCIL_4, start: '2027-02-01' })],
      seatEvents: [event({ office_key: MAYOR, state: 'empty_since', effective_on: '2027-02-10' })],
      currentHolders: [],
    });
    expect(out.vacantOfficeSlugs.size).toBe(0);
    expect(
      out.seatStates.map((r) => [r.office_key, r.state, r.effective_on, r.vacant_as_of]),
    ).toEqual([
      [COUNCIL_4, 'leaves_on', '2027-02-01', null],
      [MAYOR, 'leaves_on', '2027-02-10', null],
    ]);
  });
});
