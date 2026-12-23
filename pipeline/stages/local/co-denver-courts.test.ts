import { describe, expect, it } from 'vitest';
import { office, officeRef } from '../../bundle/testing/rows.ts';
import {
  CO_DENVER_COURTS,
  parseDenverCourtJudges,
} from '../../sources/state-local-rosters/co-denver-courts.ts';
import { directoryHolderOf } from '../s09-local.ts';
import { StoredDirectoriesSchema } from './state.ts';
import { coDenverSeats } from './co-denver-courts.ts';

const DAY = '2026-12-22';
const DENVER_AREA = {
  id: 'court-county-08031',
  name: 'City and County of Denver',
  counties: ['08031'],
};

function denverModel(seats: number) {
  const o = office('denver-county-court-judge', {
    title: 'Judge of the County Court of the City and County of Denver',
    office_type_id: 'trial-judge',
    district_key: 'county_union:CO:court-county-08031',
    jurisdiction_key: 'state:CO',
    seats,
    term_years: 4,
    partisan: false,
  });
  const ref = officeRef(o.slug, {
    template_key: 'denver-county-court-judge',
    schedule: 'co_court_retention',
    track_set: 'co_court_retention',
    office_type_id: o.office_type_id,
    district_key: o.district_key,
    jurisdiction_key: o.jurisdiction_key,
    seats,
    template_seats: seats,
    term_years: 4,
    partisan: false,
  });
  return { o, ref };
}

const SAMPLE_HTML = `<main><h1>Judicial Officers</h1>
  <h3>Honorable Avery Fixture – Presiding Judge</h3>
  <h3>Honorable Morgan Sample – Magistrate</h3>
  <h3>Honorable Jordan Placeholder – Judge</h3>
</main>`;

function buildInput(seats = 2, today = DAY, blocked = new Set<string>()) {
  const rows =
    parseDenverCourtJudges(SAMPLE_HTML, today)
      ?.map(directoryHolderOf)
      .filter((v) => v !== null) ?? [];
  const at = `${today}T12:00:00.000Z`;
  const payload = StoredDirectoriesSchema.parse({
    rows,
    outcomes: { [CO_DENVER_COURTS.key]: 'ok' },
    attempted_at: { [CO_DENVER_COURTS.key]: at },
  });
  const model = denverModel(seats);
  return {
    now: new Date(at),
    read: { state: 'CO', source: 'directories' as const, read_at: at, read_on: today, payload },
    blocked,
    areas: [DENVER_AREA],
    refs: [model.ref],
    records: new Map([[model.o.slug, model.o]]),
  };
}

describe('coDenverSeats', () => {
  it('places all Denver County Court judges when the bench count matches', () => {
    const holdings = coDenverSeats(buildInput(2));
    expect(holdings).toHaveLength(2);
    expect(holdings.map((h) => h.name)).toEqual(['Avery Fixture', 'Jordan Placeholder']);
    expect(holdings.every((h) => h.officeKey === 'denver-county-court-judge')).toBe(true);
  });

  it('withholds placement when seat count does not match or office is blocked', () => {
    expect(coDenverSeats(buildInput(3))).toEqual([]);
    expect(coDenverSeats(buildInput(2, DAY, new Set(['denver-county-court-judge'])))).toEqual([]);
  });

  it('withholds placement across the retention turnover boundary', () => {
    const input = buildInput(2, '2027-01-11');
    expect(coDenverSeats({ ...input, now: new Date('2027-01-12T12:00:00.000Z') })).toEqual([]);
  });
});
