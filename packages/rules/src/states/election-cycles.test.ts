import { describe, expect, it } from 'vitest';
import { rulesFor } from '../index.ts';
import type { OfficeRef } from '../types.ts';
import {
  MN_APPOINTED_MARCH_TOWN_OFFICERS,
  MN_LIKELY_SIX_YEAR_SUPERVISOR_TOWNS,
  MN_NOVEMBER_TOWNS,
  MN_SIX_YEAR_SUPERVISOR_TOWNS,
  MN_UNCONFIRMED_DATE_TOWNS,
  mnNovemberTownOfficeSchedule,
} from './mn/november-towns.ts';

function baseOffice(overrides: Partial<OfficeRef>): OfficeRef {
  return {
    state: 'IN',
    templateKey: 'town-clerk-treasurer',
    officeTypeId: 'city-officer',
    jurisdictionKind: 'city',
    jurisdictionKey: null,
    countyGeoid: null,
    partisan: true,
    schedule: 'in_muni_town',
    trackSet: 'in_muni_town_partisan',
    staggerGroup: null,
    termYears: 4,
    payAnnualCents: null,
    population: 2000,
    derivedCycle: null,
    ...overrides,
  };
}

describe('verified local election-year schedules', () => {
  it('moves proven Minnesota November towns off March and uses the November filing window', () => {
    const mn = rulesFor('MN');
    expect(mn).not.toBeNull();
    const novTown = baseOffice({
      state: 'MN',
      templateKey: 'town-supervisors',
      officeTypeId: 'township-board',
      jurisdictionKind: 'township',
      jurisdictionKey: 'census:128974',
      partisan: false,
      schedule: 'mn_muni_town_march',
      trackSet: 'mn_muni_town',
      termYears: 4,
    });
    expect(mn?.contests({ office: novTown, year: 2027 })).toEqual([]);
    const contests2028 = mn?.contests({ office: novTown, year: 2028 }) ?? [];
    expect(contests2028.map((c) => c.date)).toEqual(['2028-11-07']);
    const tracks = mn?.filingTracks({
      office: novTown,
      contest: { date: '2028-11-07', kind: 'general', party: null },
    });
    // 112 to 98 days before 2028-11-07 -> July/August window, not January.
    expect(tracks?.[0]?.closesOn.value.slice(0, 7)).toBe('2028-08');
    // Expanded verified set of Minnesota November-even towns (Aitkin, Teien, Morristown, Nereson, Gentilly, etc.).
    expect(MN_NOVEMBER_TOWNS.size).toBe(721);
    expect(MN_SIX_YEAR_SUPERVISOR_TOWNS.size).toBe(52);
    expect(MN_LIKELY_SIX_YEAR_SUPERVISOR_TOWNS.size).toBe(23);
    // Proven six-year boards (Arveson, Bird Island, and Bruce townships) get 6-year staggered terms
    // and first-Monday-in-January term start (Minn. Stat. 367.03, subd. 4a); likely six-year boards
    // keep null term length so sitting 2022 supervisors are not ended early.
    const firstMondayInJanuary = {
      month: 1,
      day: null,
      nth_weekday: { n: 1, weekday: 'mon' },
      year_offset: 1,
    };
    expect(mnNovemberTownOfficeSchedule('census:128927', 'town-supervisors')).toMatchObject({
      termYears: 6,
      seats: 3,
      termStart: firstMondayInJanuary,
    });
    // Bird Island (2024 vote) and Bruce (2026 vote) adopted six-year supervisor terms.
    for (const key of ['census:168334', 'census:138686']) {
      expect(MN_SIX_YEAR_SUPERVISOR_TOWNS.has(key), key).toBe(true);
      expect(mnNovemberTownOfficeSchedule(key, 'town-supervisors'), key).toMatchObject({
        termYears: 6,
        seats: 3,
        stagger: [
          { group: 'A', seats: 1, every: 6, first: 2022 },
          { group: 'B', seats: 1, every: 6, first: 2024 },
          { group: 'C', seats: 1, every: 6, first: 2026 },
        ],
        termStart: firstMondayInJanuary,
      });
    }
    // Windemere voters adopted a five-member supervisor board in November 2026 (Minn. Stat. 367.33):
    // full schedule has 5 seats and 4-year terms (no sitting supervisor ended early), while before
    // the two added seats take office on 2029-01-01 `asOf` holds `seats` at 3 so two empty seats
    // are not shown before they exist.
    expect(mnNovemberTownOfficeSchedule('census:168275', 'town-supervisors')).toMatchObject({
      termYears: 4,
      seats: 5,
      stagger: [
        { group: 'A', seats: 3, every: 4, first: 2024 },
        { group: 'B', seats: 2, every: 4, first: 2026 },
      ],
      termStart: firstMondayInJanuary,
    });
    expect(
      mnNovemberTownOfficeSchedule('census:168275', 'town-supervisors', '2026-12-26'),
    ).toMatchObject({
      termYears: 4,
      seats: 3,
      stagger: [
        { group: 'A', seats: 3, every: 4, first: 2024 },
        { group: 'B', seats: 2, every: 4, first: 2026 },
      ],
      termStart: firstMondayInJanuary,
    });
    expect(
      mnNovemberTownOfficeSchedule('census:168275', 'town-supervisors', '2029-01-01'),
    ).toMatchObject({
      termYears: 4,
      seats: 5,
      termStart: firstMondayInJanuary,
    });
    for (const likelyKey of MN_LIKELY_SIX_YEAR_SUPERVISOR_TOWNS) {
      expect(mnNovemberTownOfficeSchedule(likelyKey, 'town-supervisors')?.termYears).toBeNull();
    }
    // Teien township clerk votes 2028 (4-year term), treasurer votes 2030 (4-year term).
    expect(mnNovemberTownOfficeSchedule('census:168047', 'town-clerk')).toMatchObject({
      termYears: 4,
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2024 }],
      termStart: firstMondayInJanuary,
    });
    expect(mnNovemberTownOfficeSchedule('census:168047', 'town-treasurer')).toMatchObject({
      termYears: 4,
      stagger: [{ group: 'A', seats: 1, every: 4, first: 2026 }],
      termStart: firstMondayInJanuary,
    });
    // Town clerk and treasurer offices made appointed by voters (e.g., Adrian, Hayward, Windemere)
    // have null firstYear / empty stagger and emit no 2028 or 2030 contests.
    for (const key of ['census:168518', 'census:128887', 'census:168275']) {
      for (const templateKey of ['town-clerk', 'town-treasurer'] as const) {
        expect(
          mnNovemberTownOfficeSchedule(key, templateKey)?.stagger,
          `${key} ${templateKey}`,
        ).toEqual([]);
        const appointedOfficer = baseOffice({
          state: 'MN',
          templateKey,
          officeTypeId: 'township-officer',
          jurisdictionKind: 'township',
          jurisdictionKey: key,
          schedule: 'mn_muni_town_march',
          trackSet: 'mn_muni_town',
        });
        expect(
          mn?.contests({ office: appointedOfficer, year: 2028 }),
          `${key} ${templateKey} 2028`,
        ).toEqual([]);
        expect(
          mn?.contests({ office: appointedOfficer, year: 2030 }),
          `${key} ${templateKey} 2030`,
        ).toEqual([]);
      }
    }
    // Towns that combined clerk and treasurer under Option D (Minn. Stat. 367.36) emit no separate
    // treasurer election while keeping the clerk cycle (Higdem, Tegner, Belgrade, Beulah, Svea, Washington).
    for (const [key, clerkYear] of [
      ['census:107130', 2028],
      ['census:168046', 2028],
      ['census:107094', 2028],
      ['census:128835', 2030],
      ['census:128933', 2028],
      ['census:107053', 2028],
    ] as const) {
      expect(mnNovemberTownOfficeSchedule(key, 'town-treasurer')?.stagger, key).toEqual([]);
      const combinedTreasurer = baseOffice({
        state: 'MN',
        templateKey: 'town-treasurer',
        officeTypeId: 'township-officer',
        jurisdictionKind: 'township',
        jurisdictionKey: key,
        schedule: 'mn_muni_town_march',
        trackSet: 'mn_muni_town',
      });
      expect(mn?.contests({ office: combinedTreasurer, year: 2028 }), `${key} treas 2028`).toEqual(
        [],
      );
      expect(mn?.contests({ office: combinedTreasurer, year: 2030 }), `${key} treas 2030`).toEqual(
        [],
      );
      const combinedClerk = { ...combinedTreasurer, templateKey: 'town-clerk' };
      expect(
        mn?.contests({ office: combinedClerk, year: clerkYear }).length,
        `${key} clerk ${String(clerkYear)}`,
      ).toBe(1);
    }
    // Livonia and Blue Hill (Sherburne County) have unconfirmed election months and return no
    // contest so an unconfirmed March 2027 election and December 2026 filing window are not shown.
    expect(MN_UNCONFIRMED_DATE_TOWNS.has('census:168417')).toBe(true);
    expect(MN_UNCONFIRMED_DATE_TOWNS.has('census:168419')).toBe(true);
    for (const key of ['census:168417', 'census:168419']) {
      const unconfirmed = { ...novTown, jurisdictionKey: key };
      expect(mn?.contests({ office: unconfirmed, year: 2027 }), key).toEqual([]);
      expect(mn?.contests({ office: unconfirmed, year: 2028 }), key).toEqual([]);
    }
    // Burleene township (March town) adopted Option B for clerk and treasurer on 2026-11-03:
    // clerk and treasurer emit no March 2027 or 2028 contests while supervisors keep March 2027.
    expect(MN_APPOINTED_MARCH_TOWN_OFFICERS.has('census:168470:town-clerk')).toBe(true);
    expect(MN_APPOINTED_MARCH_TOWN_OFFICERS.has('census:168470:town-treasurer')).toBe(true);
    for (const templateKey of ['town-clerk', 'town-treasurer'] as const) {
      const burleeneOfficer = baseOffice({
        state: 'MN',
        templateKey,
        officeTypeId: 'township-officer',
        jurisdictionKind: 'township',
        jurisdictionKey: 'census:168470',
        schedule: 'mn_muni_town_march',
        trackSet: 'mn_muni_town',
      });
      expect(mn?.contests({ office: burleeneOfficer, year: 2027 }), templateKey).toEqual([]);
      expect(mn?.contests({ office: burleeneOfficer, year: 2028 }), templateKey).toEqual([]);
    }
    const burleeneBoard = { ...novTown, jurisdictionKey: 'census:168470' };
    expect(mn?.contests({ office: burleeneBoard, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-03-09',
    ]);
    const march2027Tracks = mn?.filingTracks({
      office: burleeneBoard,
      contest: { date: '2027-03-09', kind: 'general', party: null },
    });
    expect(march2027Tracks?.[0]?.opensOn?.value).toBe('2026-12-29');
    expect(march2027Tracks?.[0]?.closesOn.value).toBe('2027-01-12');
    const teienClerk = baseOffice({
      state: 'MN',
      templateKey: 'town-clerk',
      officeTypeId: 'township-officer',
      jurisdictionKind: 'township',
      jurisdictionKey: 'census:168047',
      schedule: 'mn_muni_town_march',
      trackSet: 'mn_muni_town',
    });
    expect(mn?.contests({ office: teienClerk, year: 2026 })).toEqual([]);
    expect(mn?.contests({ office: teienClerk, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    const teienTreasurer = { ...teienClerk, templateKey: 'town-treasurer' };
    expect(mn?.contests({ office: teienTreasurer, year: 2028 })).toEqual([]);
    expect(mn?.contests({ office: teienTreasurer, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-11-05',
    ]);
    for (const key of [
      'census:128796',
      'census:168047',
      'census:168348',
      'census:168368',
      'census:208558',
    ]) {
      expect(MN_NOVEMBER_TOWNS.has(key), key).toBe(true);
      const town = { ...novTown, jurisdictionKey: key };
      expect(mn?.contests({ office: town, year: 2027 }), key).toEqual([]);
      expect(
        mn?.contests({ office: town, year: 2028 }).map((c) => c.date),
        key,
      ).toEqual(['2028-11-07']);
    }
  });

  it('fixes Indiana town clerk-treasurer even-year general cycles and dates prosecutors and county officers', () => {
    const indiana = rulesFor('IN');
    expect(indiana).not.toBeNull();
    // Zanesville town votes for clerk-treasurer on the 2026/2030 cycle, not 2027.
    const zanesville = baseOffice({
      state: 'IN',
      templateKey: 'town-clerk-treasurer',
      jurisdictionKey: 'census:125993',
      schedule: 'in_muni_town',
      trackSet: 'in_muni_town_partisan',
    });
    expect(indiana?.contests({ office: zanesville, year: 2027 })).toEqual([]);
    expect(indiana?.contests({ office: zanesville, year: 2030 }).map((c) => c.date)).toEqual([
      '2030-11-05',
    ]);

    const prosecutor = baseOffice({
      state: 'IN',
      templateKey: 'prosecuting-attorney',
      officeTypeId: 'district-attorney',
      jurisdictionKind: 'county',
      schedule: 'in_county_cycle',
      trackSet: 'in_county_partisan',
    });
    expect(indiana?.contests({ office: prosecutor, year: 2028 })).toEqual([]);
    expect(indiana?.contests({ office: prosecutor, year: 2030 }).map((c) => c.date)).toContain(
      '2030-11-05',
    );
  });

  it('dates Illinois ward alderpersons and verified municipal executive cycles', () => {
    const il = rulesFor('IL');
    expect(il).not.toBeNull();
    const alderpersonEntry = 'city-alderpersons-to-3000-a';
    const aldA = baseOffice({
      state: 'IL',
      templateKey: alderpersonEntry,
      officeTypeId: 'city-council',
      schedule: 'il_consolidated',
      trackSet: 'il_nonpartisan',
    });
    expect(il?.contests({ office: aldA, year: 2027 })).toEqual([]);
    expect(il?.contests({ office: aldA, year: 2029 }).map((c) => c.date)).toEqual(['2029-04-03']);

    const cairoMayor = baseOffice({
      state: 'IL',
      templateKey: 'mayor',
      officeTypeId: 'mayor',
      jurisdictionKey: 'census:162175',
      schedule: 'il_consolidated',
      trackSet: 'il_nonpartisan',
    });
    expect(il?.contests({ office: cairoMayor, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-04-06',
    ]);
    expect(il?.contests({ office: cairoMayor, year: 2029 })).toEqual([]);
  });

  it('dates Pennsylvania county row offices and borough mayors with exceptions together', () => {
    const pa = rulesFor('PA');
    expect(pa).not.toBeNull();
    const adamsSheriff = baseOffice({
      state: 'PA',
      templateKey: 'sheriff',
      officeTypeId: 'sheriff',
      jurisdictionKind: 'county',
      jurisdictionKey: 'census:173713',
      schedule: 'pa_county_municipal',
      trackSet: 'pa_county_partisan',
    });
    expect(pa?.contests({ office: adamsSheriff, year: 2027 })).toEqual([]);
    expect(pa?.contests({ office: adamsSheriff, year: 2029 }).map((c) => c.date)).toContain(
      '2029-11-06',
    );
  });

  it('dates Ohio village mayors on 2027 outside Cuyahoga while honoring 2025/2029 exceptions', () => {
    const oh = rulesFor('OH');
    expect(oh).not.toBeNull();
    const defaultVillage = baseOffice({
      state: 'OH',
      templateKey: 'village-mayor',
      officeTypeId: 'mayor',
      jurisdictionKey: 'census:999999',
      countyGeoid: '39001',
      schedule: 'oh_municipal_general',
      trackSet: 'oh_nonpartisan',
    });
    expect(oh?.contests({ office: defaultVillage, year: 2027 }).map((c) => c.date)).toEqual([
      '2027-11-02',
    ]);
    expect(oh?.contests({ office: defaultVillage, year: 2029 })).toEqual([]);
  });
});
