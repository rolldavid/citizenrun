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
        expect(x.fee?.value).toEqual({ kind: 'none' });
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
    ).toMatchObject({
      value: 'the office of the village clerk',
      citation: { citation: 'N.Y. Election Law § 15-108(10)' },
    });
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

describe('New York local petition evidence after 2026', () => {
  it('keeps the ordinary date while documenting both required conditions for the extra week', () => {
    for (const office of [town, sheriff, buffalo, { ...town, countyGeoid: '36119' }]) {
      const [ordinary, opportunity] = tracks(office);
      expect(ordinary?.closesOn.value).toBe('2028-04-06');
      expect(opportunity?.closesOn.value).toBe('2028-04-13');
      expect(opportunity?.petitionDue).toEqual(opportunity?.closesOn);
      expect(opportunity?.closesOn.citation.sourceUrl).toBe(
        'https://www.nysenate.gov/legislation/laws/ELN/6-158',
      );
      expect(opportunity?.closesOn.citation.quote).toContain(
        'declined such designation and another person has been designated',
      );
      expect(opportunity?.closesOn.citation.quote).toContain('tenth Thursday');
      expect(opportunity?.petitionOpens?.value).toBe('2028-03-21');
      expect(opportunity?.petitionOpens?.citation.citation).toContain(
        'signers required for designation',
      );
      expect(opportunity?.petitionOpens?.citation.quote).toContain('sixteen days');
      expect(opportunity?.whereToFile).toEqual(ordinary?.whereToFile);
      expect(opportunity).toMatchObject({
        signatures: null,
        opensOn: null,
        closesTime: { value: '17:00' },
      });
      expect(
        nyRules
          .runPlan(office.officeTypeId, 'write_in', '2028-03-20')
          ?.steps.find((s) => s.id === 'file_paperwork')?.note?.quote,
      ).toBe(opportunity?.closesOn.citation.quote);
    }
    expect(tracks({ ...town, countyGeoid: null })[1]?.whereToFile).toBeNull();
    expect(tracks({ ...town, countyGeoid: null })[1]?.closesOn.citation).not.toEqual(
      tracks(town)[1]?.closesOn.citation,
    );
  });

  it('uses the statute for current county plans and dates without changing the earlier calendar evidence', () => {
    for (const t of [...tracks(sheriff), ...tracks(sheriff, general)]) {
      for (const d of [
        t.opensOn,
        t.closesOn,
        t.petitionOpens,
        t.petitionDue,
        t.withdrawalDeadline,
      ]) {
        if (!d) continue;
        expect(d.citation.sourceUrl).toContain('www.nysenate.gov/legislation/laws/ELN/');
        expect(d.citation.validFrom).toBe('2027-01-01');
      }
      expect(t.closesTime?.value).toBe('17:00');
      expect(t.closesTime?.citation.citation).toBe('N.Y. Election Law § 1-106(1)');
    }
    const prior = tracks(sheriff, { ...primary, date: '2026-06-23' });
    expect(prior[0]?.closesOn.value).toBe('2026-04-06');
    expect(prior[1]?.closesOn.citation.sourceUrl).toContain('elections.erie.gov');
    for (const kind of ['party_primary', 'independent'] as const) {
      const note = (day: string) =>
        nyRules.runPlan('sheriff', kind, day)?.steps.find((s) => s.id === 'file_paperwork')?.note;
      expect(note('2026-05-03')?.sourceUrl).toContain('elections.erie.gov');
      expect(note('2027-02-03')?.sourceUrl).toContain('ELN/6-158');
    }
  });
});

describe('New York local opportunity to ballot plans', () => {
  const on = '2026-12-20';
  it.each([
    'township-officer',
    'township-board',
    'city-council',
    'city-officer',
    'mayor',
    'county-clerk',
    'county-executive',
    'county-commission',
    'sheriff',
    'county-treasurer',
    'county-row-other',
    'district-attorney',
  ])('makes the primary petition by party voters explicit for %s', (type) => {
    const plan = nyRules.runPlan(type, 'write_in', on);
    if (!plan) throw new Error('missing local petition plan');
    assertRunPlanTemplate(plan, 'NY');
    const visible = new Map(
      plan.steps.filter((s) => s.when === 'always').map((s) => [s.id, s.note]),
    );
    const petition = visible.get('check_eligibility');
    expect(petition?.quote).toContain('Enrolled members of a party entitled to vote');
    expect(petition?.quote).toContain('who need not be specified');
    expect(petition?.quote).toContain('number of signers required to designate');
    expect(petition?.ruleCitation).toContain('Confirm the party and its nomination method');
    expect(visible.get('prepare_declaration')?.quote).toContain('signed in ink');
    expect(visible.get('prepare_declaration')?.ruleCitation).toContain(
      'committee to receive notices',
    );
    expect(visible.get('file_paperwork')?.quote).toContain(
      'declined such designation and another person has been designated',
    );
    expect(plan.steps.find((s) => s.id === 'collect_signatures')?.note?.quote).toContain(
      'sixteen days',
    );
    const method = plan.steps.find((s) => s.id === 'choose_ballot_line')?.note;
    if (type.startsWith('township-')) expect(method?.quote).toContain('caucus or primary election');
    else expect(method).toBeNull();
    expect(nyRules.runPlan(type, 'write_in', '2026-12-19')).toBeNull();
  });
  it('does not project a primary petition onto caucuses, other tracks, or unrelated offices', () => {
    for (const type of ['governor', 'party-precinct-committee', 'trial-judge', 'school-board']) {
      expect(nyRules.runPlan(type, 'write_in', on), type).toBeNull();
    }
    for (const track of [null, 'nonpartisan', 'independent', 'party_primary'] as const) {
      for (const type of ['mayor', 'township-officer', 'sheriff']) {
        expect(
          nyRules
            .runPlan(type, track, on)
            ?.steps.some((s) => s.note?.sourceUrl.includes('6-166')) ?? false,
        ).toBe(false);
      }
    }
    expect(
      nyRules.runPlan('mayor', null, on)?.steps.find((s) => s.id === 'choose_ballot_line')?.note
        ?.quote,
    ).toContain('party caucus');
    const village = {
      ...buffalo,
      templateKey: 'village-mayor',
      officeTypeId: 'mayor',
      schedule: 'ny_muni_village',
      trackSet: 'ny_muni_village',
    };
    expect(tracks(village)).toEqual([]);
    expect(tracks(village, { ...general, date: '2027-03-16' }).map((t) => t.track)).not.toContain(
      'write_in',
    );
  });
});
