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
    expect(of('WA', 'wa_conservation_district')).toEqual(['window', '01-01', '03-31']);
    expect(of('CT', 'ct_district_meeting')).toEqual(['set_locally', null, null]);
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
    const { state, schedule, templateKeys, only } = entry;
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
        expect(rules.contests({ office, year })).toEqual([]);
      }
    }
  });

  it.each(entries)('$name: names its law, and a window its days', ({ law, reason, from, to }) => {
    expect(law.sourceUrl).toMatch(/^https:\/\/[^\s]+$/);
    expect(law.citation).not.toBe('');
    expect(law.quote.length).toBeGreaterThan(40);
    expect(from === null).toBe(reason === 'set_locally');
    for (const day of [from, to]) {
      if (day !== null) {
        expect(day).toMatch(MONTH_DAY_PATTERN);
      }
    }
  });
});
