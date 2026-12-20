import { describe, expect, it } from 'vitest';
import type { ContestRef, OfficeRef } from '../../types.ts';
import { nyRules } from '../ny.ts';
import { assertRunPlanTemplate } from '../run-plan-table.ts';

const town: OfficeRef = {
  state: 'NY',
  templateKey: 'town-clerk',
  officeTypeId: 'township-officer',
  jurisdictionKind: 'township',
  countyGeoid: '36109',
  partisan: true,
  schedule: 'ny_muni_town',
  trackSet: 'ny_muni_partisan',
  staggerGroup: null,
  termYears: 2,
  payAnnualCents: null,
  population: null,
  derivedCycle: null,
};
const primary: ContestRef = { date: '2028-06-27', party: 'democratic', kind: 'primary' };
const general: ContestRef = { date: '2028-11-07', party: null, kind: 'general' };
const sheriff: OfficeRef = {
  ...town,
  templateKey: 'sheriff',
  officeTypeId: 'sheriff',
  jurisdictionKind: 'county',
  schedule: 'ny_county_constitutional',
  trackSet: 'ny_county_partisan',
};
const buffalo: OfficeRef = {
  ...town,
  templateKey: 'buffalo-comptroller',
  officeTypeId: 'city-officer',
  jurisdictionKind: 'city',
  schedule: 'ny_muni_charter',
  countyGeoid: '36029',
};
function tracks(office: OfficeRef, contest: ContestRef = primary) {
  return nyRules.filingTracks({ office, contest });
}

describe('New York local Article 6 petitions', () => {
  it('only describes town primary petitions conditionally and leaves the independent line separate', () => {
    for (const [templateKey, officeTypeId] of [
      ['town-supervisor', 'township-board'],
      ['town-clerk', 'township-officer'],
      ['town-highway-superintendent', 'township-officer'],
      ['town-council', 'city-council'],
    ] as const) {
      const office = { ...town, templateKey, officeTypeId };
      const t = tracks(office);
      expect(t.map((x) => x.track)).toEqual(['party_primary', 'write_in']);
      for (const x of t) {
        expect(x.whereToFile?.value).toContain(
          'county board of elections if the party nominates by town primary',
        );
        expect(x.whereToFile?.citation.sourceUrl).toBe(
          'https://legislation.nysenate.gov/pdf/laws/ELN6-144/',
        );
        expect(x.signatures).toBeNull();
        expect(x.fee).toBeNull();
      }
      expect(tracks(office, general)[0]?.whereToFile?.value).toBe('the county board of elections');
    }
  });
  it('distinguishes the city board from the county board on the actual petition routes', () => {
    const nyc = {
      ...buffalo,
      templateKey: 'nyc-comptroller',
      countyGeoid: '36061',
      schedule: 'ny_muni_nyc',
    };
    const da = {
      ...sheriff,
      templateKey: 'nyc-district-attorney-bronx',
      officeTypeId: 'district-attorney',
      jurisdictionKind: 'city' as const,
      countyGeoid: '36061',
      schedule: 'ny_county_nyc',
    };
    for (const office of [sheriff, buffalo, nyc, da]) {
      const place =
        office === nyc || office === da
          ? 'the Board of Elections in the City of New York'
          : 'the county board of elections';
      const contest =
        office === nyc ? '2029-06-26' : office === sheriff ? '2028-06-27' : '2027-06-22';
      const election =
        office === nyc ? '2029-11-06' : office === sheriff ? '2028-11-07' : '2027-11-02';
      expect(
        tracks(office, { ...primary, date: contest }).map((t) => t.whereToFile?.value),
      ).toEqual([place, place]);
      expect(tracks(office, { ...general, date: election })[0]?.whereToFile?.value).toBe(place);
    }
  });
  it('does not infer jurisdiction from a county code alone or turn a village election into an Article 6 filing', () => {
    for (const office of [
      { ...town, countyGeoid: null },
      { ...town, countyGeoid: '36061' },
      { ...town, countyGeoid: '36125' },
      { ...town, countyGeoid: '36030' },
      { ...town, countyGeoid: '39049' },
      { ...town, state: 'OH' },
      { ...town, partisan: null },
      { ...town, templateKey: 'unknown' },
      { ...town, officeTypeId: 'county-clerk' },
      { ...sheriff, countyGeoid: '36047' },
      { ...buffalo, countyGeoid: '36067' },
      { ...buffalo, templateKey: 'other-mayor' },
      { ...buffalo, templateKey: 'nyc-mayor', schedule: 'ny_muni_nyc' },
    ]) {
      expect(tracks(office).map((t) => t.whereToFile)).toEqual([null, null]);
    }
    expect(
      tracks(
        {
          ...buffalo,
          templateKey: 'village-mayor',
          officeTypeId: 'mayor',
          schedule: 'ny_muni_village',
          trackSet: 'ny_muni_village',
        },
        { ...general, date: '2027-03-16' },
      )[0]?.whereToFile,
    ).toBeNull();
    expect(tracks(town, { ...primary, party: 'other' })[0]?.whereToFile).toBeNull();
    expect(tracks(town, { ...primary, party: null })[0]?.whereToFile).toBeNull();
    expect(tracks(town, { ...primary, date: '2028-06-20' })[0]?.whereToFile).toBeNull();
    expect(tracks(town, { ...general, party: 'democratic' })[0]?.whereToFile).toBeNull();
  });
  it('quotes both statutory methods only for town plans where the office type identifies the scope', () => {
    for (const type of ['township-board', 'township-officer']) {
      for (const line of ['party_primary', null] as const) {
        const plan = nyRules.runPlan(type, line, '2026-12-20');
        if (!plan) throw new Error('missing town plan');
        assertRunPlanTemplate(plan, 'NY');
        const note = plan.steps.find((x) => x.id === 'choose_ballot_line')?.note;
        expect(note?.sourceUrl).toBe('https://legislation.nysenate.gov/pdf/laws/ELN6-108/');
        expect(note?.quote).toContain('caucus or primary election');
        expect(note?.quote).toContain('over seven hundred fifty thousand');
      }
    }
    for (const plan of [
      nyRules.runPlan('city-council', 'party_primary', '2026-12-20'),
      nyRules.runPlan('township-board', 'independent', '2026-12-20'),
      nyRules.runPlan('township-officer', 'party_primary', '2026-12-19'),
    ]) {
      expect(plan?.steps.some((x) => x.note?.sourceUrl.includes('6-108'))).toBe(false);
    }
  });
});
