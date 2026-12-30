import { MONTH_DAY_PATTERN } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { NO_DATE_RULES, isDatedByLaw, noDateRuleFor, rulesFor } from './index.ts';
import type { OfficeRef } from './types.ts';

const entries = [...NO_DATE_RULES].flatMap(([state, rules]) =>
  rules.map((rule) => ({ state, ...rule, name: `${state} ${rule.schedule} ${rule.law.citation}` })),
);

const of = (
  state: string,
  schedule: string,
  template_key: string | null = null,
  jurisdiction_key = 'census:000000',
) => {
  const rule = noDateRuleFor(state, { schedule, template_key, jurisdiction_key });
  return rule === null ? null : [rule.reason, rule.from, rule.to];
};

describe('noDateRuleFor', () => {
  it('gives each state its case', () => {
    expect(of('ME', 'me_muni_local_date', 'town-select-board')).toEqual([
      'set_locally',
      null,
      null,
    ]);
    expect(of('ME', 'me_muni_local_date', 'plantation-clerk')).toEqual(['set_locally', null, null]);
    expect(
      of('KS', 'ks_district_conservation_meeting', 'conservation-district-supervisors'),
    ).toEqual(['window', '01-01', '02-29']);
    expect(of('KS', 'ks_district_conservation_meeting', 'watershed-district-board')).toEqual([
      'set_locally',
      null,
      null,
    ]);
    expect(of('KS', 'ks_district_cemetery_meeting', 'cemetery-district-directors')).toEqual([
      'set_locally',
      null,
      null,
    ]);
    expect(of('WI', 'wi_district_annual_meeting', 'lake-district-commissioners')).toEqual([
      'window',
      '05-22',
      '09-08',
    ]);
    expect(of('NH', 'nh_district_village_meeting')).toEqual(['window', '01-01', '05-01']);
    expect(of('SD', 'sd_muni_township_meeting')).toEqual(['window', '03-01', '03-31']);
    expect(of('SD', 'sd_school_board')).toEqual(['set_locally', null, null]);
    expect(of('SD', 'sd_muni_municipal')).toEqual(['statutory_days', null, null]);
    expect(of('WA', 'wa_conservation_district')).toEqual(['window', '01-01', '03-31']);
    expect(of('CT', 'ct_district_meeting')).toEqual(['set_locally', null, null]);
    expect(of('TX', 'tx_muni_local_date')).toEqual(['statutory_days', null, null]);
    expect(of('TX', 'tx_school_isd')).toEqual(['statutory_days', null, null]);
    expect(of('TX', 'tx_district_board_choice', 'library-district-trustees')).toEqual([
      'statutory_days',
      null,
      null,
    ]);
    expect(of('TX', 'tx_district_board_choice', 'special-utility-district-board')).toEqual([
      'set_locally',
      null,
      null,
    ]);
    expect(of('WY', 'wy_district_director', 'fire-protection-district-directors')).toEqual([
      'statutory_days',
      null,
      null,
    ]);
    expect(of('WY', 'wy_district_director', 'watershed-improvement-district-directors')).toBeNull();
    expect(of('SC', 'sc_muni_local_date')).toEqual(['statutory_days', null, null]);
    expect(of('ND', 'nd_school_board')).toEqual(['window', '04-01', '06-30']);
    expect(of('MA', 'ma_muni_town_annual')).toEqual(['window', '02-01', '06-30']);
    expect(of('MA', 'ma_district_town_election')).toEqual(['window', '02-01', '06-30']);
    expect(of('MA', 'ma_school_unit')).toEqual(['set_locally', null, null]);
    expect(of('VT', 'vt_district_fire_meeting')).toEqual(['statutory_days', null, null]);
    expect(of('NV', 'nv_district_conservation')).toEqual(['window', '11-01', '11-10']);
    expect(of('ME', 'me_district_swcd')).toEqual(['set_locally', null, null]);
    expect(of('ME', 'me_school_unit')).toEqual(['set_locally', null, null]);
    expect(of('FL', 'fl_muni_charter')).toEqual(['set_locally', null, null]);
    expect(of('MT', 'mt_district_may', 'county-water-sewer-district-directors')).toEqual([
      'statutory_days',
      null,
      null,
    ]);
    expect(of('OK', 'ok_muni_cycle')).toEqual(['statutory_days', null, null]);
  });

  it('computes statutory uniform election days and filing windows for Texas, Wyoming, South Dakota, South Carolina, Montana, Vermont, and Oklahoma', () => {
    const tx = noDateRuleFor(
      'TX',
      {
        schedule: 'tx_muni_local_date',
        template_key: 'city-council',
        jurisdiction_key: 'census:480001',
      },
      '2027-01-01',
    );
    expect(tx?.reason).toBe('statutory_days');
    expect(tx?.dates).toEqual(['2027-05-01', '2027-11-02']);
    expect(tx?.filingWindows).toEqual([
      { electionDate: '2027-05-01', opensOn: '2027-01-13', closesOn: '2027-02-12' },
      { electionDate: '2027-11-02', opensOn: '2027-07-17', closesOn: '2027-08-16' },
    ]);

    const wy = noDateRuleFor(
      'WY',
      {
        schedule: 'wy_district_director',
        template_key: 'fire-protection-district-directors',
        jurisdiction_key: 'census:560001',
      },
      '2027-01-01',
    );
    expect(wy?.dates).toEqual(['2027-03-16', '2027-05-04', '2027-11-02']);
    expect(wy?.filingWindows?.[0]).toEqual({
      electionDate: '2027-03-16',
      opensOn: '2026-12-16',
      closesOn: '2027-01-05',
    });

    const sd = noDateRuleFor(
      'SD',
      { schedule: 'sd_muni_municipal', template_key: null, jurisdiction_key: 'census:460001' },
      '2027-01-01',
    );
    expect(sd?.dates).toEqual(['2027-06-08', '2027-11-02']);

    const sc = noDateRuleFor(
      'SC',
      { schedule: 'sc_muni_local_date', template_key: null, jurisdiction_key: 'census:450001' },
      '2027-01-01',
    );
    expect(sc?.dates).toEqual(['2027-04-06', '2027-11-02']);

    const mt = noDateRuleFor(
      'MT',
      {
        schedule: 'mt_district_may',
        template_key: 'county-water-sewer-district-directors',
        jurisdiction_key: 'census:300001',
      },
      '2027-01-01',
    );
    expect(mt?.dates).toEqual(['2027-05-04', '2028-05-02']);

    const vt = noDateRuleFor(
      'VT',
      {
        schedule: 'vt_district_fire_meeting',
        template_key: null,
        jurisdiction_key: 'census:500001',
      },
      '2027-01-01',
    );
    expect(vt?.dates).toEqual(['2027-01-11']);

    const ok = noDateRuleFor(
      'OK',
      { schedule: 'ok_muni_cycle', template_key: null, jurisdiction_key: 'census:400001' },
      '2027-01-01',
    );
    expect(ok?.dates).toEqual(['2027-04-06', '2029-04-03']);
  });

  it('gives nothing where the law on file is about other offices of the schedule', () => {
    // A city's council has the years of its charter, not a yearly meeting.
    expect(of('ME', 'me_muni_local_date', 'city-council')).toBeNull();
    // Drainage and improvement districts vote in November.
    expect(of('KS', 'ks_district_conservation_meeting', 'drainage-district-board')).toBeNull();
    expect(of('KS', 'ks_district_conservation_meeting', 'improvement-district-board')).toBeNull();
    expect(of('KS', 'ks_county_partisan')).toBeNull();
    expect(of('ZZ', 'me_muni_local_date', 'town-select-board')).toBeNull();
    expect(
      noDateRuleFor('ME', {
        schedule: null,
        template_key: null,
        jurisdiction_key: 'census:000000',
      }),
    ).toBeNull();
  });
});

describe('the places a law is not about', () => {
  const LOCAL = ['set_locally', null, null];

  it('gives the reason to the one village of Vermont whose trustees set the day', () => {
    const offices = ['trustees', 'presiding-officer', 'clerk', 'treasurer'];
    for (const office of offices) {
      expect(of('VT', 'vt_muni_village', `village-${office}`, 'census:135932')).toEqual(LOCAL);
      // Alburgh's charter names a day the village may change; Albany's law is not on file.
      expect(of('VT', 'vt_muni_village', `village-${office}`, 'census:176551')).toBeNull();
      expect(of('VT', 'vt_muni_village', `village-${office}`, 'census:114401')).toBeNull();
    }
    // Its charter elects no collector.
    expect(of('VT', 'vt_muni_village', 'village-collector-of-taxes', 'census:135932')).toBeNull();
  });

  it('gives none to the towns of Maine that vote in November', () => {
    for (const office of ['town-select-board', 'town-meeting-moderator']) {
      expect(of('ME', 'me_muni_local_date', office, 'census:166199')).toBeNull();
      expect(of('ME', 'me_muni_local_date', office, 'census:208210')).toBeNull();
      expect(of('ME', 'me_muni_local_date', office, 'census:100001')).toEqual(LOCAL);
    }
  });

  it('gives none to a district of Connecticut whose members are appointed', () => {
    expect(of('CT', 'ct_district_meeting', null, 'census:101772')).toBeNull();
  });

  it('knows that a league directory is no law', () => {
    expect(isDatedByLaw('co_muni_unanchored')).toBe(false);
    expect(isDatedByLaw('co_county_partisan')).toBe(true);
  });
});

describe('the laws of the votes without a day', () => {
  it.each(entries)('$name: is a schedule of the state that gives no day', (entry) => {
    const { state, schedule, templateKeys, only, parityUnknownBySchedule } = entry;
    const rules = rulesFor(state);
    if (rules === null) {
      throw new Error(`no rules for ${state}`);
    }
    for (const templateKey of templateKeys ?? ['any-office']) {
      const office: OfficeRef = {
        state,
        templateKey,
        officeTypeId: 'special-district-other',
        jurisdictionKind: 'special_district',
        ...(only?.[0] === undefined ? {} : { jurisdictionKey: only[0] }),
        countyGeoid: null,
        partisan: null,
        schedule,
        trackSet: 'none',
        staggerGroup: null,
        termYears: null,
        payAnnualCents: null,
        population: null,
        derivedCycle: null,
      };
      for (const year of [2026, 2027, 2028]) {
        if (parityUnknownBySchedule) {
          expect(rules.contests({ office, year }).length).toBeGreaterThan(0);
        } else {
          expect(rules.contests({ office, year })).toEqual([]);
        }
      }
    }
  });

  it.each(entries)(
    '$name: names its law, and a window its days',
    ({ law, reason, from, to, statutory }) => {
      expect(law.sourceUrl).toMatch(/^https:\/\/[^\s]+$/);
      expect(law.citation).not.toBe('');
      expect(law.quote.length).toBeGreaterThan(40);
      expect(from === null).toBe(reason !== 'window');
      if (reason === 'statutory_days') {
        expect(statutory).toBeDefined();
        const computed = statutory?.compute('2027-01-01');
        expect(computed?.dates.length).toBeGreaterThanOrEqual(1);
      }
      for (const day of [from, to]) {
        if (day !== null) {
          expect(day).toMatch(MONTH_DAY_PATTERN);
        }
      }
    },
  );
});
