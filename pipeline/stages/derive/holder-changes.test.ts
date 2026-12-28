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
});
