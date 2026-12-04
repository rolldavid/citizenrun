import type { ContestOut, StateRules } from '@citizenrun/rules';
import { describe, expect, it } from 'vitest';
import { ZZ_RULES } from '../../templates/__fixtures__/zz-rules.ts';
import { HOUSE_ELECTION_DAY, SENATE_ELECTION_DAY } from '../federal.ts';
import { tracksFor } from '../deadlines/tracks.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { buildElections } from './elections.ts';

const TODAY = '2026-12-01';
const NOW = new Date('2026-12-01T15:00:00.000Z');

function general(date: string, officeTypeId: string): ContestOut {
  return {
    date,
    kind: 'general',
    party: null,
    dateCitation: officeTypeId === 'us-house' ? HOUSE_ELECTION_DAY : SENATE_ELECTION_DAY,
    electsOutright: false,
  };
}

/** A stub module: the Senate and county offices are elected on 2026-11-03, the House on 2028-11-07. */
const STUB_RULES: StateRules = {
  ...ZZ_RULES,
  contests({ office, year }) {
    if (office.officeTypeId === 'us-house') {
      return year === 2028 ? [general('2028-11-07', office.officeTypeId)] : [];
    }
    return year === 2026 ? [general('2026-11-03', office.officeTypeId)] : [];
  },
};

function ref(slug: string, extra: Partial<OfficeRefRow>): OfficeRefRow {
  return {
    slug,
    identity: `state:ZZ|${slug}`,
    origin: 's02-known',
    template_key: null,
    office_type_id: 'us-house',
    jurisdiction_key: 'state:ZZ',
    jurisdiction_kind: 'state',
    district_key: 'tiger:state:99',
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: true,
    schedule: 'zz_state_general',
    track_set: 'zz_partisan',
    stagger: [],
    stagger_group: null,
    seats: 1,
    body_size: null,
    term_years: 2,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: null,
    ...extra,
  };
}

const SENATE = ref('zz-fixture-state-u-s-senator-class-2', {
  office_type_id: 'us-senate',
  term_years: 6,
  stagger: [{ group: 'A', seats: 1, every: 6, first: 2026 }],
  stagger_group: 'A',
});
const HOUSE = ref('zz-fixture-state-u-s-representative-district-1', {
  district_key: 'tiger:cd:9901',
});
const COUNTY = ref('zz-fixture-county-board-of-commissioners', {
  origin: 's04-expand',
  template_key: 'county-commission',
  office_type_id: 'county-commission',
  jurisdiction_key: 'county:99001',
  jurisdiction_kind: 'county',
  district_key: 'tiger:county:99001',
  county_geoid: '99001',
  schedule: 'zz_county_general',
  term_years: 4,
});

function build(refs: readonly OfficeRefRow[]) {
  return buildElections({
    refs: refs.map((r) => ({ ref: r, statewide: r.office_type_id === 'us-senate' })),
    rules: STUB_RULES,
    state: 'ZZ',
    today: TODAY,
    now: NOW,
    newestRetrievedOn: null,
  });
}

describe('buildElections beyond the window', () => {
  it('a stage 2 Senate office with no general after today gets its next regular general', () => {
    const out = build([SENATE]);
    expect(out.elections.map((e) => [e.election_date, e.kind, e.party])).toEqual([
      ['2026-11-03', 'general', null],
      ['2032-11-02', 'general', null],
    ]);
    const next = out.elections[1];
    expect(next?.source_key).toBe(`${SENATE.slug}|2032-11-02|general|`);
    expect(next?.field_meta['election_date']?.rule_citation).toBe('2 U.S.C. 1');
    expect(next?.turnout_class).not.toBeNull();
    expect(out.contestsBySlug.get(SENATE.slug)?.map((c) => c.date)).toEqual([
      '2026-11-03',
      '2032-11-02',
    ]);
  });

  it('a House office whose rules give a later general gets nothing more', () => {
    const out = build([HOUSE]);
    expect(out.elections.map((e) => e.election_date)).toEqual(['2028-11-07']);
  });

  it('a county office gets nothing more', () => {
    const out = build([COUNTY]);
    expect(out.elections.map((e) => e.election_date)).toEqual(['2026-11-03']);
  });

  it('a Senate office of stage 4 gets nothing more', () => {
    const out = build([{ ...SENATE, origin: 's04-expand' }]);
    expect(out.elections.map((e) => e.election_date)).toEqual(['2026-11-03']);
  });
});

describe('buildElections for a retention office', () => {
  /** The ZZ template's associate judge, who stands for retention (zz-template.yaml). */
  const JUDGE = ref('zz-fixture-state-associate-trial-judge-fixture-east-counties', {
    origin: 's04-expand',
    template_key: 'associate-judge-east',
    office_type_id: 'trial-judge',
    district_key: 'county_union:ZZ:east',
    partisan: false,
    schedule: 'zz_retention',
    track_set: 'zz_nonpartisan',
    term_years: 2,
  });

  function judgeElections() {
    return buildElections({
      refs: [{ ref: JUDGE, statewide: true }],
      rules: ZZ_RULES,
      state: 'ZZ',
      today: TODAY,
      now: NOW,
      newestRetrievedOn: null,
    });
  }

  it("the ZZ retention contests are elections of kind retention on the state general's dates", () => {
    const out = judgeElections();
    expect(out.elections.map((e) => [e.source_key, e.kind, e.party, e.turnout_class])).toEqual([
      [`${JUDGE.slug}|2026-11-03|retention|`, 'retention', null, 'midterm_general'],
      [`${JUDGE.slug}|2028-11-07|retention|`, 'retention', null, 'presidential_general'],
    ]);
    expect(out.elections[1]?.field_meta['election_date']?.rule_citation).toBe(
      'ZZ Fixture Code 119',
    );
    expect(out.yearsUnknown).toBe(0);
  });

  it('a retention election has no filing track', () => {
    for (const election of judgeElections().elections) {
      expect(
        tracksFor({
          election,
          ref: JUDGE,
          state: 'ZZ',
          rules: ZZ_RULES,
          now: NOW,
          newestRetrievedOn: null,
        }),
      ).toEqual({ kept: [], implausible: [] });
    }
  });
});
