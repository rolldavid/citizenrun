import { describe, expect, it } from 'vitest';
import { FL_CHANGED_NAME_FROM, ballotNameRuleFor } from '../ballot-name.ts';
import { rulesFor } from '../rules-for.ts';
import { runPlanTemplate } from '../run-plan.ts';
import type { ContestRef, OfficeRef } from '../types.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';

function makeOffice(
  overrides: Partial<OfficeRef> &
    Pick<
      OfficeRef,
      'state' | 'templateKey' | 'officeTypeId' | 'jurisdictionKind' | 'schedule' | 'trackSet'
    >,
): OfficeRef {
  return {
    countyGeoid: null,
    partisan: false,
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

function declarationNote(
  state: string,
  officeTypeId: string,
  track: Parameters<typeof runPlanTemplate>[2],
  on = '2026-12-27',
) {
  const plan = runPlanTemplate(state, officeTypeId, track, on);
  if (plan === null) {
    throw new Error(`expected run plan for ${state} ${officeTypeId} ${String(track)} on ${on}`);
  }
  assertRunPlanTemplate(plan, state);
  return plan.steps.find((step) => step.id === 'prepare_declaration')?.note ?? null;
}

describe('ballot-name rules on prepare_declaration', () => {
  it('shows Tex. Elec. Code § 52.031 with statutory link and quote on Texas city offices', () => {
    const note = declarationNote('TX', 'city-council', 'nonpartisan');
    expect(note).not.toBeNull();
    expect(note?.ruleCitation).toContain('Tex. Elec. Code § 52.031');
    expect(note?.ruleCitation).toContain('Tex. Elec. Code § 143.005(a)');
    expect(note?.sourceUrl).toBe('https://tcss.legis.texas.gov/resources/EL/htm/EL.52.htm');
    expect(note?.quote).toContain('nickname of one unhyphenated word of not more than 10 letters');
    expect(note?.quote).toContain('home-rule city');
  });

  it('shows 10 ILCS 5/10-5.1 on Illinois city offices and 10 ILCS 5/7-10.2 on primary tracks', () => {
    const cityNote = declarationNote('IL', 'city-council', 'nonpartisan');
    expect(cityNote?.ruleCitation).toContain('10 ILCS 5/10-5.1');
    expect(cityNote?.sourceUrl).toBe(
      'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K10-5.1.htm',
    );
    expect(cityNote?.quote).toContain('within 3 years before the last day for filing');
    expect(cityNote?.quote).toContain('political slogan');

    const primaryNote = declarationNote('IL', 'state-house', 'party_primary');
    expect(primaryNote?.ruleCitation).toContain('10 ILCS 5/7-10.2');
    expect(primaryNote?.sourceUrl).toBe(
      'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-10.2.htm',
    );

    // Write-in declarations do not appear on the printed ballot.
    const writeIn = declarationNote('IL', 'city-council', 'write_in', '2026-12-27');
    expect(writeIn?.ruleCitation).not.toContain('10-5.1');
    expect(writeIn?.ruleCitation).not.toContain('7-10.2');
  });

  it('states Ohio R.C. 3513.06 requires former name on declaration and petition, not on the ballot', () => {
    const note = declarationNote('OH', 'city-council', 'nonpartisan');
    expect(note?.ruleCitation).toContain(
      'R.C. 3513.06 (former name on declaration and petition, not on ballot)',
    );
    expect(note?.sourceUrl).toBe('https://codes.ohio.gov/ohio-revised-code/section-3513.06');
    expect(note?.quote).toContain('declaration of candidacy and petition shall both contain');
    expect(note?.quote).toContain('does not apply to a change of name by reason of marriage');
    expect(note?.quote).toContain('immediately suspended from the office');
  });

  it('applies Florida 2026 changed-name oath to partisan and NPA races, never nonpartisan races', () => {
    for (const [officeType, track] of [
      ['governor', 'party_primary'],
      ['governor', 'independent'],
      ['sheriff', 'party_primary'],
      ['sheriff', 'independent'],
      ['school-superintendent', 'party_primary'],
      ['party-committee', 'party_primary'],
    ] as const) {
      const after = declarationNote('FL', officeType, track, FL_CHANGED_NAME_FROM);
      expect(after?.ruleCitation, `${officeType} ${track}`).toContain('(1)(b)4.');
      expect(after?.ruleCitation, `${officeType} ${track}`).toContain('(1)(c)2.');
      expect(after?.sourceUrl).toBe('https://www.flsenate.gov/Laws/Statutes/2026/99.021');
      expect(after?.quote).toContain('petition pursuant to s. 68.07');
      expect(after?.quote).toContain('dissolution of marriage or adoption');

      const before = declarationNote('FL', officeType, track, '2026-04-21');
      expect(before?.ruleCitation, `${officeType} ${track} before directive`).toContain(
        's. 99.021(1)(a)1., F.S.',
      );
      expect(before?.ruleCitation).not.toContain('(1)(b)4.');
    }

    // Nonpartisan races are NOT bound by s. 99.021(1)(b)4. or (1)(c)2.
    for (const [officeType, track] of [
      ['school-board', 'nonpartisan'],
      ['trial-judge', 'nonpartisan'],
      ['mayor', 'nonpartisan'],
      ['city-council', 'nonpartisan'],
      ['county-executive', 'nonpartisan'],
    ] as const) {
      expect(ballotNameRuleFor('FL', officeType, track, '2026-12-27')).toBeNull();
      const plan = runPlanTemplate('FL', officeType, track, '2026-12-27');
      if (plan !== null) {
        const note = plan.steps.find((s) => s.id === 'prepare_declaration')?.note;
        expect(note?.ruleCitation ?? '').not.toContain('99.021(1)(b)4.');
        expect(note?.quote ?? '').not.toContain('68.07');
      }
    }
  });

  it('covers New Hampshire state/federal offices only and excludes NH local offices and Wisconsin', () => {
    for (const officeType of ['governor', 'state-senate', 'state-house']) {
      const note = declarationNote('NH', officeType, 'party_primary');
      expect(note?.ruleCitation).toContain('RSA 655:14-b');
      expect(note?.sourceUrl).toBe('https://gc.nh.gov/rsa/html/LXIII/655/655-14-b.htm');
      expect(note?.quote).toContain('state or federal office');
    }
    for (const localType of [
      'mayor',
      'city-council',
      'township-board',
      'school-board',
      'county-commission',
      'sheriff',
    ]) {
      expect(ballotNameRuleFor('NH', localType, 'nonpartisan', '2026-12-27')).toBeNull();
      expect(ballotNameRuleFor('NH', localType, 'party_primary', '2026-12-27')).toBeNull();
      const plan =
        runPlanTemplate('NH', localType, 'nonpartisan', '2026-12-27') ??
        runPlanTemplate('NH', localType, 'party_primary', '2026-12-27');
      if (plan !== null) {
        const note = plan.steps.find((s) => s.id === 'prepare_declaration')?.note;
        expect(note?.ruleCitation ?? '').not.toContain('655:14-b');
      }
    }

    // Wisconsin is completely excluded until nomination-paper and caucus statutes are read.
    for (const wiType of ['governor', 'city-council', 'school-board', 'county-commission']) {
      expect(ballotNameRuleFor('WI', wiType, 'nonpartisan', '2026-12-27')).toBeNull();
      expect(ballotNameRuleFor('WI', wiType, 'party_primary', '2026-12-27')).toBeNull();
      const plan =
        runPlanTemplate('WI', wiType, 'nonpartisan', '2026-12-27') ??
        runPlanTemplate('WI', wiType, 'party_primary', '2026-12-27');
      if (plan !== null) {
        const note = plan.steps.find((s) => s.id === 'prepare_declaration')?.note;
        expect(note?.sourceUrl ?? '').not.toContain('wisconsin.gov/document/statutes/8.10');
      }
    }
  });

  it('applies Arizona A.R.S. § 16-311(G) to state/county/city offices and excludes school and district offices', () => {
    const cityNote = declarationNote('AZ', 'city-council', 'nonpartisan');
    expect(cityNote?.ruleCitation).toContain('A.R.S. § 16-311(G)');
    expect(cityNote?.sourceUrl).toBe('https://www.azleg.gov/ars/16/00311.htm');
    expect(cityNote?.quote).toContain('Nicknames are permissible');

    for (const excluded of ['school-board', 'community-college-board', 'fire-district-board']) {
      expect(ballotNameRuleFor('AZ', excluded, 'nonpartisan', '2026-12-27')).toBeNull();
    }
  });

  it('covers the remaining verified ballot-name states (CA, GA, IN, KY, MD, MI, MN, NV, WA)', () => {
    const cases: readonly (readonly [
      string,
      string,
      Parameters<typeof runPlanTemplate>[2],
      string,
      string,
    ])[] = [
      [
        'CA',
        'city-council',
        'nonpartisan',
        'Cal. Elections Code § 13106',
        'leginfo.legislature.ca.gov',
      ],
      ['GA', 'city-council', 'nonpartisan', 'O.C.G.A. § 21-2-132(f)(1)', 'legis.ga.gov'],
      ['IN', 'mayor', 'party_primary', 'IC 3-5-7-5', 'www.in.gov'],
      ['KY', 'mayor', 'nonpartisan', 'KRS 118.129', 'apps.legislature.ky.gov'],
      [
        'MD',
        'county-commission',
        'party_primary',
        'Md. Code, Election Law § 5-301(c)',
        'mgaleg.maryland.gov',
      ],
      ['MI', 'city-council', 'nonpartisan', 'MCL 168.560b', 'legislature.mi.gov'],
      ['MN', 'city-council', 'nonpartisan', 'Minn. Stat. § 204B.06, subd. 1(b)', 'revisor.mn.gov'],
      ['NV', 'city-council', 'nonpartisan', 'NRS 293.2565(1)', 'leg.state.nv.us'],
      ['WA', 'city-council', 'nonpartisan', 'RCW 29A.24.060', 'app.leg.wa.gov'],
    ];
    for (const [state, officeType, track, citation, host] of cases) {
      const note = declarationNote(state, officeType, track);
      expect(note?.ruleCitation, state).toContain(citation);
      expect(note?.sourceUrl, state).toContain(host);
      expect(note?.quote.trim().length ?? 0, state).toBeGreaterThan(20);
    }
  });
});

describe('computed statutory objection deadlines (IL, OH, MO, NV cities)', () => {
  it('computes Illinois objection deadline as 5 business days after filing closes (10 ILCS 5/10-8)', () => {
    const il = rulesFor('IL');
    expect(il).not.toBeNull();

    // 2027 consolidated municipal election (April 6, 2027), nonpartisan city council:
    const cityOffice = makeOffice({
      state: 'IL',
      templateKey: 'city-council',
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      schedule: 'il_consolidated',
      trackSet: 'il_consolidated_nonpartisan',
    });
    const consolidatedContest: ContestRef = { date: '2027-04-06', kind: 'general', party: null };
    const cityTracks = il?.filingTracks({ office: cityOffice, contest: consolidatedContest }) ?? [];
    const nonpartisan = cityTracks.find((t) => t.track === 'nonpartisan');
    expect(nonpartisan).toBeDefined();
    // 2027 consolidated nonpartisan closes Monday 2026-11-23.
    // Business days after: Tue 24 (1), Wed 25 (2), Thu 26 (Thanksgiving, skipped),
    // Fri 27 (3), Mon 30 (4), Tue Dec 1 (5) -> 2026-12-01.
    expect(nonpartisan?.closesOn.value).toBe('2026-11-23');
    expect(nonpartisan?.objectionDeadline?.value).toBe('2026-12-01');
    expect(nonpartisan?.objectionDeadline?.citation.citation).toBe('10 ILCS 5/10-8');
    expect(nonpartisan?.objectionDeadline?.citation.sourceUrl).toBe(
      'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K10-8.htm',
    );
    expect(nonpartisan?.objectionDeadline?.citation.quote).toContain('within 5 business days');

    // Write-in declarations have no 10 ILCS 5/10-8 objection window.
    const writeIn = cityTracks.find((t) => t.track === 'write_in');
    expect(writeIn?.objectionDeadline).toBeUndefined();

    // 2026 primary: closes Monday 2025-11-03 -> 5 business days after = Monday 2025-11-10.
    const stateHouse = makeOffice({
      state: 'IL',
      templateKey: 'state-house',
      officeTypeId: 'state-house',
      jurisdictionKind: 'state',
      partisan: true,
      schedule: 'il_general_primary',
      trackSet: 'il_established_party',
    });
    const primaryTracks =
      il?.filingTracks({
        office: stateHouse,
        contest: { date: '2026-03-17', kind: 'primary', party: 'democratic' },
      }) ?? [];
    const primary = primaryTracks.find((t) => t.track === 'party_primary');
    expect(primary?.closesOn.value).toBe('2025-11-03');
    expect(primary?.objectionDeadline?.value).toBe('2025-11-10');
  });

  it('computes Ohio protest deadlines for primary, nonpartisan, independent, and write-in tracks', () => {
    const oh = rulesFor('OH');
    expect(oh).not.toBeNull();

    // 2026 partisan primary (May 5, 2026): 74th day before primary -> Friday 2026-02-20, 4 p.m.
    const county = makeOffice({
      state: 'OH',
      templateKey: 'county-commissioner',
      officeTypeId: 'county-commission',
      jurisdictionKind: 'county',
      partisan: true,
      schedule: 'oh_primary',
      trackSet: 'oh_partisan',
    });
    const primaryTracks =
      oh?.filingTracks({
        office: county,
        contest: { date: '2026-05-05', kind: 'primary', party: 'democratic' },
      }) ?? [];
    const partyTrack = primaryTracks.find((t) => t.track === 'party_primary');
    expect(partyTrack?.objectionDeadline?.value).toBe('2026-02-20');
    expect(partyTrack?.objectionDeadline?.citation.citation).toBe('R.C. 3513.05');
    expect(partyTrack?.objectionDeadline?.citation.quote).toContain(
      'four p.m. of the seventy-fourth day',
    );

    // 2026 general independent: R.C. 3513.262 -> July 30, 2026 (non-presidential year).
    const generalTracks =
      oh?.filingTracks({
        office: county,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }) ?? [];
    const indTrack = generalTracks.find((t) => t.track === 'independent');
    expect(indTrack?.objectionDeadline?.value).toBe('2026-07-30');
    expect(indTrack?.objectionDeadline?.citation.citation).toBe('R.C. 3513.262');

    const writeInTrack = generalTracks.find((t) => t.track === 'write_in');
    // 67th day before 2026-11-03 = Friday 2026-08-28.
    expect(writeInTrack?.objectionDeadline?.value).toBe('2026-08-28');
    expect(writeInTrack?.objectionDeadline?.citation.citation).toBe('R.C. 3513.041');

    // 2027 odd-year nonpartisan township general (Nov 2, 2027): 74th day before -> Friday 2027-08-20.
    const township = makeOffice({
      state: 'OH',
      templateKey: 'township-trustee',
      officeTypeId: 'township-board',
      jurisdictionKind: 'township',
      schedule: 'oh_township',
      trackSet: 'oh_nonpartisan',
    });
    const townshipTracks =
      oh?.filingTracks({
        office: township,
        contest: { date: '2027-11-02', kind: 'general', party: null },
      }) ?? [];
    const nonpartisan = townshipTracks.find((t) => t.track === 'nonpartisan');
    expect(nonpartisan?.objectionDeadline?.value).toBe('2027-08-20');
    expect(nonpartisan?.objectionDeadline?.citation.citation).toBe('R.C. 3513.263');
  });

  it('computes Missouri challenge deadlines for August primaries (30 days after close) and April races (5 days after certification)', () => {
    const mo = rulesFor('MO');
    expect(mo).not.toBeNull();

    // 2026 Missouri primary (Aug 4, 2026): closes 2026-03-31 -> +30 days = 2026-04-30 (RSMo 115.526.2).
    const house = makeOffice({
      state: 'MO',
      templateKey: 'state-house',
      officeTypeId: 'state-house',
      jurisdictionKind: 'state',
      partisan: true,
      schedule: 'mo_primary',
      trackSet: 'mo_partisan',
    });
    const primaryTracks =
      mo?.filingTracks({
        office: house,
        contest: { date: '2026-08-04', kind: 'primary', party: 'democratic' },
      }) ?? [];
    const partyTrack = primaryTracks.find((t) => t.track === 'party_primary');
    expect(partyTrack?.closesOn.value).toBe('2026-03-31');
    expect(partyTrack?.objectionDeadline?.value).toBe('2026-04-30');
    expect(partyTrack?.objectionDeadline?.citation.citation).toBe('RSMo 115.526.2');
    expect(partyTrack?.objectionDeadline?.citation.quote).toContain(
      'thirty days after the final date',
    );

    // 2027 April municipal election (April 6, 2027): 10th Tuesday before = 2027-01-26;
    // +5 days = Sunday 2027-01-31 -> RSMo 1.040 excludes Sunday -> Monday 2027-02-01.
    const city = makeOffice({
      state: 'MO',
      templateKey: 'city-council-1',
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      schedule: 'mo_muni_april',
      trackSet: 'mo_muni_nonpartisan',
    });
    const aprilTracks =
      mo?.filingTracks({
        office: city,
        contest: { date: '2027-04-06', kind: 'general', party: null },
      }) ?? [];
    const nonpartisan = aprilTracks.find((t) => t.track === 'nonpartisan');
    expect(nonpartisan?.objectionDeadline?.value).toBe('2027-02-01');
    expect(nonpartisan?.objectionDeadline?.citation.citation).toContain('RSMo 115.526.2');
    expect(nonpartisan?.objectionDeadline?.citation.quote).toContain(
      'five days after the latest date for certification',
    );
  });

  it('computes Nevada challenge deadlines for cities only (5 days after withdrawal under NRS 293C.186)', () => {
    const nv = rulesFor('NV');
    expect(nv).not.toBeNull();

    // 2026 Nevada city office: closes Friday 2026-03-13, withdraw Tuesday 2026-03-17 (2 business days),
    // challenge 5 days later = Sunday 2026-03-22 -> rolled under NRS 293.1275(2) to Monday 2026-03-23.
    const city = makeOffice({
      state: 'NV',
      templateKey: 'city-council',
      officeTypeId: 'city-council',
      jurisdictionKind: 'city',
      schedule: 'nv_muni_general_law',
      trackSet: 'nv_muni_nonpartisan',
    });
    const cityTracks =
      nv?.filingTracks({
        office: city,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }) ?? [];
    const nonpartisan = cityTracks.find((t) => t.track === 'nonpartisan');
    expect(nonpartisan?.closesOn.value).toBe('2026-03-13');
    expect(nonpartisan?.withdrawalDeadline?.value).toBe('2026-03-17');
    expect(nonpartisan?.objectionDeadline?.value).toBe('2026-03-23');
    expect(nonpartisan?.objectionDeadline?.citation.citation).toBe('NRS 293C.186(1)');
    expect(nonpartisan?.objectionDeadline?.citation.sourceUrl).toBe(
      'https://www.leg.state.nv.us/NRS/NRS-293C.html',
    );

    // Non-city NV offices (e.g., county offices) must NOT get NRS 293C.186.
    const county = makeOffice({
      state: 'NV',
      templateKey: 'county-commission',
      officeTypeId: 'county-commission',
      jurisdictionKind: 'county',
      partisan: true,
      schedule: 'nv_county_even',
      trackSet: 'nv_county_partisan',
    });
    const countyTracks =
      nv?.filingTracks({
        office: county,
        contest: { date: '2026-06-09', kind: 'primary', party: 'democratic' },
      }) ?? [];
    expect(countyTracks.length).toBeGreaterThan(0);
    for (const track of countyTracks) {
      expect(track.objectionDeadline).toBeUndefined();
    }
  });
});
