import { describe, expect, it } from 'vitest';
import { holder, office, officeRef, person } from '../../bundle/testing/rows.ts';
import { loadVerifiedHolderChanges } from '../../lib/data-files.ts';
import { mergeVerifiedHolderPlacements, prepareVerifiedHolderChanges } from './holder-changes.ts';
import { deriveHolders } from './holders.ts';

describe('verified post-election holder changes', () => {
  it('seats the three Nevada post-election appointees and marks District Court Department 6 vacant on January 5, 2027', async () => {
    const changes = await loadVerifiedHolderChanges();
    const assembly3 = office('nv-assembly-district-3', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:NV',
      district_key: 'tiger:sldl:32003',
      title: 'Nevada State Assembly, District 3',
      seats: 1,
      term_years: 2,
    });
    const assembly37 = office('nv-assembly-district-37', {
      office_type_id: 'state-house',
      jurisdiction_key: 'state:NV',
      district_key: 'tiger:sldl:32037',
      title: 'Nevada State Assembly, District 37',
      seats: 1,
      term_years: 2,
    });
    const senate6 = office('nv-senate-district-6', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:NV',
      district_key: 'tiger:sldu:32006',
      title: 'Nevada State Senate, District 6',
      seats: 1,
      term_years: 4,
    });
    const dept6 = office('nv-district-court-judge-8-department-6', {
      office_type_id: 'trial-judge',
      jurisdiction_key: 'state:NV',
      district_key: 'county_union:NV:court-district-8',
      title: 'Nevada District Court Judge, Eighth Judicial District, Department 6',
      seats: 1,
      term_years: 6,
    });
    const offices = [assembly3, assembly37, senate6, dept6];
    const outgoingCannizzaro = person('openstates:nv-cannizzaro', { name: 'Nicole Cannizzaro' });
    const staleSenate6 = holder(senate6.slug, outgoingCannizzaro.source_key, {
      since: '2024-11-06',
      term_end: '2028-11-08',
    });

    const prepared = prepareVerifiedHolderChanges({
      state: 'NV',
      today: '2027-01-05',
      offices,
      officeRefs: [],
      sourced: [staleSenate6],
      changes,
    });
    expect(prepared.sourced).toEqual([]);
    expect([...prepared.vacantOffices]).toEqual([dept6.slug]);
    expect(prepared.activePlacements).toHaveLength(3);

    const derived = deriveHolders({
      today: '2027-01-05',
      state: 'NV',
      offices,
      results: [],
      resultsCheckedAt: '2027-01-05T00:00:00.000Z',
      datasetOf: () => 'nv-results',
      holders: prepared.sourced,
      people: new Map([[outgoingCannizzaro.source_key, outgoingCannizzaro]]),
      vacantOffices: prepared.vacantOffices,
    });
    const merged = mergeVerifiedHolderPlacements({
      today: '2027-01-05',
      placements: prepared.activePlacements,
      sourced: prepared.sourced,
      sourcedPeople: new Map([[outgoingCannizzaro.source_key, outgoingCannizzaro]]),
      derivedPeople: derived.people,
      derivedAliases: derived.aliases,
      derivedHolders: derived.officeholders,
    });

    expect(merged.appliedCount).toBe(3);
    expect(
      merged.officeholders.map((h) => [
        h.office_key,
        merged.people.find((p) => p.source_key === h.person_key)?.name,
        h.field_meta['person']?.quote?.startsWith('Appointed: '),
      ]),
    ).toEqual([
      [assembly37.slug, 'Richmond Warnke', true],
      [assembly3.slug, 'Natalia Jordan', true],
      [senate6.slug, 'Shea M. Backus', true],
    ]);
  });

  it('seats all 11 Mississippi December 2026 winners and marks Senate District 45 vacant on January 5, 2027', async () => {
    const changes = await loadVerifiedHolderChanges();
    const offices = [
      office('ms-house-70', {
        office_type_id: 'state-house',
        jurisdiction_key: 'state:MS',
        district_key: 'tiger:sldl:28070',
        title: 'Mississippi House of Representatives, District 70',
        seats: 1,
        term_years: 4,
      }),
      office('ms-house-77', {
        office_type_id: 'state-house',
        jurisdiction_key: 'state:MS',
        district_key: 'tiger:sldl:28077',
        title: 'Mississippi House of Representatives, District 77',
        seats: 1,
        term_years: 4,
      }),
      office('ms-senate-34', {
        office_type_id: 'state-senate',
        jurisdiction_key: 'state:MS',
        district_key: 'tiger:sldu:28034',
        title: 'Mississippi State Senate, District 34',
        seats: 1,
        term_years: 4,
      }),
      office('ms-senate-45', {
        office_type_id: 'state-senate',
        jurisdiction_key: 'state:MS',
        district_key: 'tiger:sldu:28045',
        title: 'Mississippi State Senate, District 45',
        seats: 1,
        term_years: 4,
      }),
      office('ms-district-attorney-district-7', {
        office_type_id: 'district-attorney',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-circuit-district-7',
        title: 'District Attorney, Seventh Circuit Court District',
        seats: 1,
        term_years: 4,
      }),
      office('ms-chancellor-district-11', {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-chancery-district-11',
        title: 'Chancellor, Eleventh Chancery Court District',
        seats: 3,
        term_years: 4,
      }),
      office('ms-chancellor-district-13', {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-chancery-district-13',
        title: 'Chancellor, Thirteenth Chancery Court District',
        seats: 2,
        term_years: 4,
      }),
      office('ms-chancellor-district-16', {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-chancery-district-16',
        title: 'Chancellor, Sixteenth Chancery Court District',
        seats: 3,
        term_years: 4,
      }),
      office('ms-chancellor-district-18', {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-chancery-district-18',
        title: 'Chancellor, Eighteenth Chancery Court District',
        seats: 2,
        term_years: 4,
      }),
      office('ms-chancellor-district-20', {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-chancery-district-20',
        title: 'Chancellor, Twentieth Chancery Court District',
        seats: 2,
        term_years: 4,
      }),
      office('ms-circuit-judge-district-3', {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-circuit-district-3',
        title: 'Circuit Judge, Third Circuit Court District',
        seats: 3,
        term_years: 4,
      }),
      office('ms-circuit-judge-district-20', {
        office_type_id: 'trial-judge',
        jurisdiction_key: 'state:MS',
        district_key: 'county_union:MS:court-circuit-district-20',
        title: 'Circuit Judge, Twentieth Circuit Court District',
        seats: 2,
        term_years: 4,
      }),
    ];
    const refs = [
      officeRef('ms-chancellor-district-11', {
        office_type_id: 'trial-judge',
        template_key: 'chancellor-district-11',
      }),
      officeRef('ms-chancellor-district-13', {
        office_type_id: 'trial-judge',
        template_key: 'chancellor-district-13',
      }),
      officeRef('ms-chancellor-district-16', {
        office_type_id: 'trial-judge',
        template_key: 'chancellor-district-16',
      }),
      officeRef('ms-chancellor-district-18', {
        office_type_id: 'trial-judge',
        template_key: 'chancellor-district-18',
      }),
      officeRef('ms-chancellor-district-20', {
        office_type_id: 'trial-judge',
        template_key: 'chancellor-district-20',
      }),
      officeRef('ms-circuit-judge-district-3', {
        office_type_id: 'trial-judge',
        template_key: 'circuit-judge-district-3',
      }),
      officeRef('ms-circuit-judge-district-20', {
        office_type_id: 'trial-judge',
        template_key: 'circuit-judge-district-20',
      }),
    ];
    // Simulate lagging legislative XML still naming deceased Bo Brown and former Sen. DuPree in SD 45.
    const boBrown = person('openstates:ms-bo-brown', { name: 'Bo Brown' });
    const oldDuPree45 = person('openstates:ms-dupree', { name: 'Johnny DuPree' });
    const staleSourced = [
      holder('ms-house-70', boBrown.source_key, { since: '2024-01-02' }),
      holder('ms-senate-45', oldDuPree45.source_key, { since: '2026-01-06' }),
    ];

    const prepared = prepareVerifiedHolderChanges({
      state: 'MS',
      today: '2027-01-05',
      offices,
      officeRefs: refs,
      sourced: staleSourced,
      changes,
    });
    expect(prepared.sourced).toEqual([]);
    expect([...prepared.vacantOffices]).toEqual(['ms-senate-45']);
    expect(prepared.activePlacements).toHaveLength(11);

    const merged = mergeVerifiedHolderPlacements({
      today: '2027-01-05',
      placements: prepared.activePlacements,
      sourced: prepared.sourced,
      sourcedPeople: new Map(),
      derivedPeople: [],
      derivedAliases: [],
      derivedHolders: [],
    });
    expect(merged.appliedCount).toBe(11);
    expect(merged.officeholders.map((h) => h.office_key)).not.toContain('ms-senate-45');
    expect(merged.people.map((p) => p.name)).toEqual(
      expect.arrayContaining([
        'Marcus Cheatham',
        'Melissa C. Sullivan',
        'Johnny DuPree',
        'Gwen Agho',
        'Gene D. Berry',
        'George Schmidt',
        'Jennifer Sekul Harris',
        'Michael Watts',
        'Bo Agnew',
        'Bart M. Adams',
        'Sarah Butler',
      ]),
    );
  });

  it('marks DC Council Ward 4 vacant from January 2 until May 4, 2027 without blocking certification afterward', async () => {
    const changes = await loadVerifiedHolderChanges();
    const ward4 = office('dc-council-ward-4', {
      office_type_id: 'state-senate',
      jurisdiction_key: 'state:DC',
      district_key: 'tiger:sldu:11004',
      title: 'Council member, Ward 4',
      seats: 1,
      term_years: 4,
    });
    const outgoing = person('roster:dc-ward-4', { name: 'Janeese Lewis George' });
    const staleWard4 = holder(ward4.slug, outgoing.source_key, { since: '2025-01-02' });

    const onJan1 = prepareVerifiedHolderChanges({
      state: 'DC',
      today: '2027-01-01',
      offices: [ward4],
      officeRefs: [],
      sourced: [staleWard4],
      changes,
    });
    expect(onJan1.vacantOffices.size).toBe(0);
    expect(onJan1.sourced).toHaveLength(1);

    const onJan2 = prepareVerifiedHolderChanges({
      state: 'DC',
      today: '2027-01-02',
      offices: [ward4],
      officeRefs: [],
      sourced: [staleWard4],
      changes,
    });
    expect([...onJan2.vacantOffices]).toEqual([ward4.slug]);
    expect(onJan2.sourced).toEqual([]);

    const onMay4 = prepareVerifiedHolderChanges({
      state: 'DC',
      today: '2027-05-04',
      offices: [ward4],
      officeRefs: [],
      sourced: [],
      changes,
    });
    expect(onMay4.vacantOffices.size).toBe(0);
  });

  it('seats regular_winner rows for Los Angeles, Austin (only on Jan 6), Corpus Christi, and Grand Rapids and marks LA District 4 vacant', async () => {
    const changes = await loadVerifiedHolderChanges();

    // Los Angeles: Mayor, Attorney, Controller, Districts 3 & 9 seated Dec 14, 2026; District 4 vacant.
    const laOffices = [
      office('ca-los-angeles-city-mayor-of-los-angeles', {
        office_type_id: 'mayor',
        jurisdiction_key: 'census:160991',
        district_key: 'tiger:place:0644000',
        title: 'Mayor of Los Angeles',
        seats: 1,
        term_years: 4,
      }),
      office('ca-los-angeles-city-attorney', {
        office_type_id: 'city-officer',
        jurisdiction_key: 'census:160991',
        district_key: 'tiger:place:0644000',
        title: 'Los Angeles City Attorney',
        seats: 1,
        term_years: 4,
      }),
      office('ca-los-angeles-city-controller', {
        office_type_id: 'city-officer',
        jurisdiction_key: 'census:160991',
        district_key: 'tiger:place:0644000',
        title: 'Los Angeles City Controller',
        seats: 1,
        term_years: 4,
      }),
      office('ca-los-angeles-city-council-member-district-3', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:160991',
        district_key: 'local:ca-la-cd3',
        title: 'Los Angeles City Council Member, District 3',
        seats: 1,
        term_years: 4,
      }),
      office('ca-los-angeles-city-council-member-district-4', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:160991',
        district_key: 'local:ca-la-cd4',
        title: 'Los Angeles City Council Member, District 4',
        seats: 1,
        term_years: 4,
      }),
      office('ca-los-angeles-city-council-member-district-9', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:160991',
        district_key: 'local:ca-la-cd9',
        title: 'Los Angeles City Council Member, District 9',
        seats: 1,
        term_years: 4,
      }),
    ];
    const priorMayor = person('roster:la-prior-mayor', { name: 'Jordan Sample' });
    const priorCd4 = person('roster:la-prior-cd4', { name: 'Morgan Sample' });
    const laPrepared = prepareVerifiedHolderChanges({
      state: 'CA',
      today: '2026-12-28',
      offices: laOffices,
      officeRefs: [],
      sourced: [
        holder('ca-los-angeles-city-mayor-of-los-angeles', priorMayor.source_key, {
          since: '2022-12-12',
        }),
        holder('ca-los-angeles-city-council-member-district-4', priorCd4.source_key, {
          since: '2022-12-12',
        }),
      ],
      changes,
    });
    expect(laPrepared.sourced).toEqual([]);
    expect([...laPrepared.vacantOffices]).toEqual([
      'ca-los-angeles-city-council-member-district-4',
    ]);
    expect(laPrepared.activePlacements).toHaveLength(5);
    expect(laPrepared.activePlacements.every((p) => p.entry.kind === 'regular_winner')).toBe(true);
    const laCd4Entry = changes.find((c) => c.id === 'ca-2026-los-angeles-council-4-vacancy');
    expect(laCd4Entry?.next_look).toBe('2027-01-08');

    // Austin: 5 council seats stay unchanged on January 5 and activate on January 6, 2027.
    const austinOffices = [1, 3, 5, 8, 9].map((d) =>
      office(`tx-austin-city-council-member-district-${String(d)}`, {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:176394',
        district_key: `local:tx-austin-d${String(d)}`,
        title: `Austin City Council Member, District ${String(d)}`,
        seats: 1,
        term_years: 4,
      }),
    );
    const austinJan5 = prepareVerifiedHolderChanges({
      state: 'TX',
      today: '2027-01-05',
      offices: austinOffices,
      officeRefs: [],
      sourced: [],
      changes,
    });
    expect(austinJan5.activePlacements).toHaveLength(0);
    const austinJan6 = prepareVerifiedHolderChanges({
      state: 'TX',
      today: '2027-01-06',
      offices: austinOffices,
      officeRefs: [],
      sourced: [],
      changes,
    });
    expect(austinJan6.activePlacements).toHaveLength(5);

    // Corpus Christi: Mayor + 8 multi-seat Governing Body winners activate on January 11, 2027.
    const ccOffices = [
      office('tx-corpus-christi-city-mayor', {
        office_type_id: 'mayor',
        jurisdiction_key: 'census:176325',
        district_key: 'tiger:place:4817000',
        title: 'Corpus Christi city Mayor',
        seats: 1,
        term_years: 2,
      }),
      office('tx-corpus-christi-city-governing-body', {
        office_type_id: 'city-council',
        jurisdiction_key: 'census:176325',
        district_key: 'tiger:place:4817000',
        title: 'Corpus Christi city Governing Body',
        seats: 8,
        term_years: 2,
      }),
    ];
    const ccJan11 = prepareVerifiedHolderChanges({
      state: 'TX',
      today: '2027-01-11',
      offices: ccOffices,
      officeRefs: [],
      sourced: [],
      changes,
    });
    expect(ccJan11.activePlacements).toHaveLength(9);
    const ccMerged = mergeVerifiedHolderPlacements({
      today: '2027-01-11',
      placements: ccJan11.activePlacements,
      sourced: ccJan11.sourced,
      sourcedPeople: new Map(),
      derivedPeople: [],
      derivedAliases: [],
      derivedHolders: [],
    });
    expect(ccMerged.appliedCount).toBe(9);
    expect(
      ccMerged.officeholders.filter(
        (h) => h.office_key === 'tx-corpus-christi-city-governing-body',
      ),
    ).toHaveLength(8);

    // Grand Rapids: Comptroller, 3 Ward Commissioners, and 3 Public Library Commissioners on Jan 1, 2027.
    const grOffices = [
      office('mi-grand-rapids-city-comptroller', {
        office_type_id: 'city-officer',
        jurisdiction_key: 'census:185901',
        district_key: 'tiger:place:2634000',
        title: 'Grand Rapids city Comptroller',
        seats: 1,
        term_years: 4,
      }),
      ...[1, 2, 3].map((w) =>
        office(`mi-grand-rapids-city-city-commissioner-ward-${String(w)}-gubernatorial-year-seat`, {
          office_type_id: 'city-council',
          jurisdiction_key: 'census:185901',
          district_key: `local:mi-gr-w${String(w)}`,
          title: `Grand Rapids city City Commissioner, Ward ${String(w)}`,
          seats: 1,
          term_years: 4,
        }),
      ),
      office('mi-grand-rapids-city-public-library-commissioner', {
        office_type_id: 'city-officer',
        jurisdiction_key: 'census:185901',
        district_key: 'tiger:place:2634000',
        title: 'Grand Rapids city Public Library Commissioner',
        seats: 7,
        term_years: 6,
      }),
    ];
    const grJan1 = prepareVerifiedHolderChanges({
      state: 'MI',
      today: '2027-01-01',
      offices: grOffices,
      officeRefs: [],
      sourced: [],
      changes,
    });
    expect(grJan1.activePlacements).toHaveLength(7);
    const grMerged = mergeVerifiedHolderPlacements({
      today: '2027-01-01',
      placements: grJan1.activePlacements,
      sourced: grJan1.sourced,
      sourcedPeople: new Map(),
      derivedPeople: [],
      derivedAliases: [],
      derivedHolders: [],
    });
    expect(grMerged.appliedCount).toBe(7);
  });

  it('marks Fate TX Mayor and Council Places 4, 5, and 6 vacant since November 17, 2026 while keeping Places 1-3', async () => {
    const changes = await loadVerifiedHolderChanges();
    const fateMayor = office('tx-fate-city-mayor', {
      office_type_id: 'mayor',
      jurisdiction_key: 'census:991001',
      district_key: 'tiger:place:4825548',
      title: 'Fate city Mayor',
      seats: 1,
      term_years: 3,
    });
    const fateCouncil = office('tx-fate-city-governing-body', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:991001',
      district_key: 'tiger:place:4825548',
      title: 'Fate city Governing Body',
      seats: 6,
      term_years: 3,
    });
    const recalledMayor = holder(fateMayor.slug, 'person:sample-mayor', {
      since: '2025-05-15',
    });
    const sittingPlace1 = holder(fateCouncil.slug, 'person:sample-place-1', {
      seat_label: 'Place 1',
      since: '2025-05-15',
    });
    const recalledPlace4 = holder(fateCouncil.slug, 'person:sample-place-4', {
      seat_label: 'Place 4',
      since: '2025-05-15',
    });
    const recalledPlace5 = holder(fateCouncil.slug, 'person:sample-place-5', {
      seat_label: 'Place 5',
      since: '2024-05-15',
    });
    const recalledPlace6 = holder(fateCouncil.slug, 'person:sample-place-6', {
      seat_label: 'Place 6',
      since: '2025-05-15',
    });

    const prepared = prepareVerifiedHolderChanges({
      state: 'TX',
      today: '2026-12-28',
      offices: [fateMayor, fateCouncil],
      officeRefs: [],
      sourced: [recalledMayor, sittingPlace1, recalledPlace4, recalledPlace5, recalledPlace6],
      changes,
    });
    expect([...prepared.vacantOffices]).toEqual([fateMayor.slug]);
    expect([...(prepared.vacantSeats.get(fateCouncil.slug) ?? [])].sort()).toEqual([
      'place-4',
      'place-5',
      'place-6',
    ]);
    expect(prepared.vacancyCount).toBe(4);
    expect(prepared.sourced.map((h) => h.person_key)).toEqual(['person:sample-place-1']);
  });

  it('marks St. Louis Ward 3 vacant from January 1, 2027 and seats Eagles Nest Township Seats A and D from the November 6 canvass', async () => {
    const changes = await loadVerifiedHolderChanges();

    // St. Louis Ward 3: occupied on 2026-12-31, vacant starting 2027-01-01.
    const ward3 = office('mo-st-louis-city-st-louis-alderperson-ward-3', {
      office_type_id: 'city-council',
      jurisdiction_key: 'census:169159',
      district_key: 'parent_fallback:census:169159:ward-3',
      title: 'St. Louis Alderperson, Ward 3',
      seats: 1,
      term_years: 4,
    });
    const outgoing = person('fixture:stl-w3-outgoing', { name: 'Fixture Incumbent' });
    const staleWard3 = holder(ward3.slug, outgoing.source_key, {
      since: '2025-04-15',
      term_end: '2029-04-16',
    });

    const beforeJan1 = prepareVerifiedHolderChanges({
      state: 'MO',
      today: '2026-12-31',
      offices: [ward3],
      officeRefs: [],
      sourced: [staleWard3],
      changes,
    });
    expect(beforeJan1.vacantOffices.has(ward3.slug)).toBe(false);
    expect(beforeJan1.sourced).toHaveLength(1);

    const onJan2 = prepareVerifiedHolderChanges({
      state: 'MO',
      today: '2027-01-02',
      offices: [ward3],
      officeRefs: [],
      sourced: [staleWard3],
      changes,
    });
    expect(onJan2.vacantOffices.has(ward3.slug)).toBe(true);
    expect(onJan2.sourced).toEqual([]);

    // Eagles Nest Township Board of Supervisors: Seats A and D from canvass minutes.
    const eaglesNest = office('mn-eagles-nest-township-board-of-supervisors', {
      office_type_id: 'township-board',
      jurisdiction_key: 'census:208567',
      district_key: 'tiger:cousub:2713717440',
      title: 'Eagles Nest township Board of Supervisors',
      seats: 5,
      term_years: 4,
    });
    const mnJan4 = prepareVerifiedHolderChanges({
      state: 'MN',
      today: '2027-01-04',
      offices: [eaglesNest],
      officeRefs: [],
      sourced: [],
      changes,
    });
    expect(mnJan4.activePlacements).toHaveLength(2);
    const mnMerged = mergeVerifiedHolderPlacements({
      today: '2027-01-04',
      placements: mnJan4.activePlacements,
      sourced: mnJan4.sourced,
      sourcedPeople: new Map(),
      derivedPeople: [],
      derivedAliases: [],
      derivedHolders: [],
    });
    expect(mnMerged.appliedCount).toBe(2);
    expect(
      mnMerged.officeholders.map((h) => [
        h.seat_label,
        mnMerged.people.find((p) => p.source_key === h.person_key)?.name,
        h.term_end,
      ]),
    ).toEqual([
      ['Seat D', 'Keely Drange', '2031-01-06'],
      ['Seat A', 'Ren Graham', '2031-01-06'],
    ]);
  });
});
