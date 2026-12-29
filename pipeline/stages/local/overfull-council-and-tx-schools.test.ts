import { describe, expect, it } from 'vitest';
import { BJurisdictionSchema } from '@citizenrun/shared';
import type { BJurisdiction, BOffice } from '@citizenrun/shared';
import type { BodyOffice } from './bodies.ts';
import { directoryHolderOf, mergeRosterHolders, placeDirectoryRows } from '../s09-local.ts';
import { directoryRow, holderName } from '../../sources/state-local-rosters/types.ts';

function unitFixture(
  sourceKey: string,
  state: string,
  kind: BJurisdiction['kind'],
  name: string,
): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: sourceKey,
    state,
    kind,
    name,
    parent_key: null,
    census_id: sourceKey.startsWith('census:') ? sourceKey.slice(7) : null,
    census_active: true,
    timezone: 'America/Chicago',
    website: 'https://fixture.example.gov/',
    population: null,
    budget_cents: null,
    budget_year: null,
    label_lng: -97.0,
    label_lat: 30.0,
    field_meta: {},
  });
}

type DirectoryOfficeRecord = Pick<BOffice, 'title' | 'placeholder'> & {
  readonly slug: string;
  readonly office_type_id: BOffice['office_type_id'];
  readonly district_key: string;
  readonly seats: number;
  readonly body_size: number;
  readonly partisan: boolean;
};

function officeRecord(
  slug: string,
  title: string,
  officeTypeId: BOffice['office_type_id'],
  seats: number,
): DirectoryOfficeRecord {
  return {
    slug,
    title,
    office_type_id: officeTypeId,
    district_key: 'tiger:place:0000001',
    seats,
    body_size: seats,
    placeholder: false,
    partisan: false,
  };
}

function councilDirectoryHolder(opts: {
  directory: string;
  state: string;
  unitName: string;
  officeTitle: string;
  role: string | null;
  fullName: string;
  sourceUrl: string;
}) {
  const parsed = holderName(opts.fullName);
  if (parsed === null) throw new Error(`invalid fixture name: ${opts.fullName}`);
  const row = directoryRow({
    directory: opts.directory,
    unit: { state: opts.state, name: opts.unitName, kind: 'city', county: null },
    officeTitle: opts.officeTitle,
    bodyName: 'City Council',
    role: opts.role,
    holder: parsed,
    selection: 'elected',
    sourceUrl: opts.sourceUrl,
    quote: `${opts.unitName} | ${opts.officeTitle} | ${opts.fullName}`,
    readOn: '2026-12-24',
  });
  const holder = directoryHolderOf(row);
  if (holder === null) throw new Error(`directoryHolderOf returned null for ${opts.fullName}`);
  return holder;
}

describe('overfull council presiding-officer holdback', () => {
  it('holds back only the Mayor on a 5-seat council with 6 names (including a Vice Mayor) and seats all 5 council members', () => {
    const unit = unitFixture('census:060101', 'CA', 'city', 'Fixtureville');
    const slug = 'ca-fixtureville-city-council';
    const council: BodyOffice = {
      slug,
      jurisdictionKey: unit.source_key,
      officeTypeId: 'city-council',
      seats: 5,
      label: null,
    };
    const records = new Map<string, DirectoryOfficeRecord>([
      [slug, officeRecord(slug, 'Fixtureville City Council', 'city-council', 5)],
    ]);
    const rows = [
      councilDirectoryHolder({
        directory: 'ca-roster',
        state: 'CA',
        unitName: 'Fixtureville',
        officeTitle: 'Mayor',
        role: 'Mayor',
        fullName: 'Morgan Vance',
        sourceUrl: 'https://fixture.ca.gov/roster',
      }),
      councilDirectoryHolder({
        directory: 'ca-roster',
        state: 'CA',
        unitName: 'Fixtureville',
        officeTitle: 'Council Member',
        role: 'Vice Mayor',
        fullName: 'Elena Morales',
        sourceUrl: 'https://fixture.ca.gov/roster',
      }),
      ...['Devon Brooks', 'Priya Nair', 'Caleb Foster', 'Hannah Patel'].map((fullName) =>
        councilDirectoryHolder({
          directory: 'ca-roster',
          state: 'CA',
          unitName: 'Fixtureville',
          officeTitle: 'Council Member',
          role: null,
          fullName,
          sourceUrl: 'https://fixture.ca.gov/roster',
        }),
      ),
    ];

    const placed = placeDirectoryRows({
      rows,
      units: [unit],
      offices: [council],
      records,
      checkedAt: '2026-12-24T12:00:00.000Z',
      today: '2026-12-24',
    });
    expect(placed.holdings).toHaveLength(6);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 5]]),
      holdings: placed.holdings,
      derived: [],
    });

    // All 5 council members (including Vice Mayor) are seated; only the extra Mayor is held back.
    expect(merged.people.map((p) => p.name).sort()).toEqual([
      'Caleb Foster',
      'Devon Brooks',
      'Elena Morales',
      'Hannah Patel',
      'Priya Nair',
    ]);
    expect(merged.officeholders).toHaveLength(5);
    expect(merged.listed).toEqual([
      expect.objectContaining({
        office_key: slug,
        name: 'Morgan Vance',
        reason: 'over_seats',
      }),
    ]);
  });

  it('reads the role field for Tennessee/Nashville Vice Mayor on a 40-seat council with 41 names and seats all 40 members', () => {
    const unit = unitFixture('census:470101', 'TN', 'city', 'Nashville-Davidson');
    const slug = 'tn-nashville-metro-council';
    const council: BodyOffice = {
      slug,
      jurisdictionKey: unit.source_key,
      officeTypeId: 'city-council',
      seats: 40,
      label: null,
    };
    const records = new Map<string, DirectoryOfficeRecord>([
      [slug, officeRecord(slug, 'Nashville-Davidson Metropolitan Council', 'city-council', 40)],
    ]);
    const firstNames = [
      'Alice',
      'Brian',
      'Clara',
      'David',
      'Elena',
      'Frank',
      'Grace',
      'Henry',
      'Irene',
      'Jacob',
      'Karen',
      'Lucas',
      'Maria',
      'Nolan',
      'Olive',
      'Peter',
      'Quinn',
      'Robin',
      'Sarah',
      'Tyler',
      'Ursula',
      'Victor',
      'Wendy',
      'Xavier',
      'Yolanda',
      'Zack',
      'Amber',
      'Blake',
      'Chloe',
      'Derek',
      'Faith',
      'Gavin',
      'Hazel',
      'Isaac',
      'Julia',
      'Kevin',
      'Laura',
      'Mason',
      'Naomi',
      'Oscar',
    ];
    const memberNames = firstNames.map((first) => `${first} Reid`);
    const rows = [
      councilDirectoryHolder({
        directory: 'tn-mtas-governing-bodies',
        state: 'TN',
        unitName: 'Nashville-Davidson',
        officeTitle: 'City Council',
        role: 'Vice Mayor',
        fullName: 'Angie Henderson',
        sourceUrl: 'https://www.mtas.tennessee.edu/city/nashville',
      }),
      ...memberNames.map((fullName) =>
        councilDirectoryHolder({
          directory: 'tn-mtas-governing-bodies',
          state: 'TN',
          unitName: 'Nashville-Davidson',
          officeTitle: 'City Council',
          role: null,
          fullName,
          sourceUrl: 'https://www.mtas.tennessee.edu/city/nashville',
        }),
      ),
    ];

    const placed = placeDirectoryRows({
      rows,
      units: [unit],
      offices: [council],
      records,
      checkedAt: '2026-12-24T12:00:00.000Z',
      today: '2026-12-24',
    });
    expect(placed.holdings).toHaveLength(41);

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 40]]),
      holdings: placed.holdings,
      derived: [],
      officeUnitBySlug: new Map([[slug, unit.source_key]]),
      unitPresidingOffices: new Map([[unit.source_key, { hasViceMayorOffice: true }]]),
    });

    expect(merged.officeholders).toHaveLength(40);
    expect(merged.people.some((p) => p.name === 'Angie Henderson')).toBe(false);
    expect(merged.listed).toEqual([
      expect.objectContaining({
        office_key: slug,
        name: 'Angie Henderson',
        reason: 'over_seats',
      }),
    ]);

    // Without a separate elected Vice Mayor office, a Vice Mayor is a council member and the
    // overfull board must be held instead of dropping them.
    const heldWithoutOwnOffice = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 40]]),
      holdings: placed.holdings,
      derived: [],
    });
    expect(heldWithoutOwnOffice.officeholders).toHaveLength(0);
    expect(heldWithoutOwnOffice.overfullHolds).toHaveLength(1);
  });

  it('holds an overfull council with Council President unless the unit elects a separate Council President, keeps all members when at capacity, and rejects non-presiding overfull lists', () => {
    const unit = unitFixture('census:370101', 'NC', 'city', 'Fixtureboro');
    const slug = 'nc-fixtureboro-city-council';
    const council: BodyOffice = {
      slug,
      jurisdictionKey: unit.source_key,
      officeTypeId: 'city-council',
      seats: 3,
      label: null,
    };
    const records = new Map<string, DirectoryOfficeRecord>([
      [slug, officeRecord(slug, 'Fixtureboro City Council', 'city-council', 3)],
    ]);

    // 3 regular members + 1 Council President WITHOUT a separate Council President office => hold.
    const withPresident = placeDirectoryRows({
      rows: [
        councilDirectoryHolder({
          directory: 'nc-fixture',
          state: 'NC',
          unitName: 'Fixtureboro',
          officeTitle: 'City Council',
          role: 'Council President',
          fullName: 'Owen Gallagher',
          sourceUrl: 'https://fixture.nc.gov/council',
        }),
        ...['Tessa Alvarez', 'Liam Rhodes', 'Nora Caldwell'].map((fullName) =>
          councilDirectoryHolder({
            directory: 'nc-fixture',
            state: 'NC',
            unitName: 'Fixtureboro',
            officeTitle: 'Council Member',
            role: null,
            fullName,
            sourceUrl: 'https://fixture.nc.gov/council',
          }),
        ),
      ],
      units: [unit],
      offices: [council],
      records,
      checkedAt: '2026-12-24T12:00:00.000Z',
      today: '2026-12-24',
    });
    const mergedPresidentHeld = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 3]]),
      holdings: withPresident.holdings,
      derived: [],
    });
    expect(mergedPresidentHeld.officeholders).toHaveLength(0);
    expect(mergedPresidentHeld.overfullHolds).toHaveLength(1);

    // When the unit DOES have its own elected President of Council office (e.g. Ohio statutory
    // cities), hold back only the Council President and seat the 3 council members.
    const mergedPresidentOwnOffice = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 3]]),
      holdings: withPresident.holdings,
      derived: [],
      officeUnitBySlug: new Map([[slug, unit.source_key]]),
      unitPresidingOffices: new Map([[unit.source_key, { hasCouncilPresidentOffice: true }]]),
    });
    expect(mergedPresidentOwnOffice.people.map((p) => p.name).sort()).toEqual([
      'Liam Rhodes',
      'Nora Caldwell',
      'Tessa Alvarez',
    ]);

    // Two-list conflict: newer 3-member list including a Mayor vs older list with a former member
    // must keep the 3 current members (including the Mayor) and drop the former member.
    const olderList = placeDirectoryRows({
      rows: [
        councilDirectoryHolder({
          directory: 'nc-older',
          state: 'NC',
          unitName: 'Fixtureboro',
          officeTitle: 'Council Member',
          role: null,
          fullName: 'Arthur Former',
          sourceUrl: 'https://fixture.nc.gov/older-council',
        }),
        ...['Tessa Alvarez', 'Liam Rhodes'].map((fullName) =>
          councilDirectoryHolder({
            directory: 'nc-older',
            state: 'NC',
            unitName: 'Fixtureboro',
            officeTitle: 'Council Member',
            role: null,
            fullName,
            sourceUrl: 'https://fixture.nc.gov/older-council',
          }),
        ),
      ],
      units: [unit],
      offices: [council],
      records,
      checkedAt: '2026-11-01T12:00:00.000Z',
      today: '2026-11-01',
    });
    const newerList = placeDirectoryRows({
      rows: [
        councilDirectoryHolder({
          directory: 'nc-newer',
          state: 'NC',
          unitName: 'Fixtureboro',
          officeTitle: 'Mayor',
          role: 'Mayor',
          fullName: 'Nora Caldwell',
          sourceUrl: 'https://fixture.nc.gov/newer-council',
        }),
        ...['Tessa Alvarez', 'Liam Rhodes'].map((fullName) =>
          councilDirectoryHolder({
            directory: 'nc-newer',
            state: 'NC',
            unitName: 'Fixtureboro',
            officeTitle: 'Council Member',
            role: null,
            fullName,
            sourceUrl: 'https://fixture.nc.gov/newer-council',
          }),
        ),
      ],
      units: [unit],
      offices: [council],
      records,
      checkedAt: '2026-12-24T12:00:00.000Z',
      today: '2026-12-24',
    });
    const mergedTwoLists = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 3]]),
      holdings: [...olderList.holdings, ...newerList.holdings],
      derived: [],
    });
    expect(mergedTwoLists.people.map((p) => p.name).sort()).toEqual([
      'Liam Rhodes',
      'Nora Caldwell',
      'Tessa Alvarez',
    ]);

    // 4 plain council members for 3 seats (no presiding officer) => entire list rejected.
    const fourPlain = placeDirectoryRows({
      rows: ['Tessa Alvarez', 'Liam Rhodes', 'Nora Caldwell', 'Gavin Mercer'].map((fullName) =>
        councilDirectoryHolder({
          directory: 'nc-fixture',
          state: 'NC',
          unitName: 'Fixtureboro',
          officeTitle: 'Council Member',
          role: null,
          fullName,
          sourceUrl: 'https://fixture.nc.gov/council',
        }),
      ),
      units: [unit],
      offices: [council],
      records,
      checkedAt: '2026-12-24T12:00:00.000Z',
      today: '2026-12-24',
    });
    const mergedPlain = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[slug, 3]]),
      holdings: fourPlain.holdings,
      derived: [],
    });
    expect(mergedPlain.officeholders).toHaveLength(0);
    expect(mergedPlain.counts['roster_over_seats']).toBe(4);
  });

  it('seats a full council when other lists add only its mayor or a presiding officer', () => {
    const unit = unitFixture('census:370102', 'NC', 'city', 'Fixtureton');
    const slug = 'nc-fixtureton-city-council';
    const council: BodyOffice = {
      slug,
      jurisdictionKey: unit.source_key,
      officeTypeId: 'city-council',
      seats: 5,
      label: null,
    };
    const records = new Map<string, DirectoryOfficeRecord>([
      [slug, officeRecord(slug, 'Fixtureton City Council', 'city-council', 5)],
    ]);
    const five = ['Caleb Foster', 'Devon Brooks', 'Elena Morales', 'Hannah Patel', 'Priya Nair'];
    const listOf = (
      directory: string,
      readOn: string,
      officer: 'Mayor' | 'Vice Mayor' | null,
      members: readonly string[],
    ) =>
      placeDirectoryRows({
        rows: [
          ...(officer === null
            ? []
            : [
                councilDirectoryHolder({
                  directory,
                  state: 'NC',
                  unitName: 'Fixtureton',
                  officeTitle: officer === 'Mayor' ? 'Mayor' : 'City Council',
                  role: officer,
                  fullName: 'Morgan Vance',
                  sourceUrl: `https://fixture.nc.gov/${directory}`,
                }),
              ]),
          ...members.map((fullName) =>
            councilDirectoryHolder({
              directory,
              state: 'NC',
              unitName: 'Fixtureton',
              officeTitle: 'Council Member',
              role: null,
              fullName,
              sourceUrl: `https://fixture.nc.gov/${directory}`,
            }),
          ),
        ],
        units: [unit],
        offices: [council],
        records,
        checkedAt: `${readOn}T12:00:00.000Z`,
        today: readOn,
      }).holdings;
    const seated = (...lists: ReturnType<typeof listOf>[]) =>
      mergeRosterHolders({
        people: [],
        officeholders: [],
        seats: new Map([[slug, 5]]),
        holdings: lists.flat(),
        derived: [],
      })
        .people.map((p) => p.name)
        .sort();

    // One list with the officer beside the full council, and the same list printed twice.
    expect(seated(listOf('nc-a', '2026-12-24', 'Mayor', five))).toEqual(five);
    // Without an own elected Vice Mayor office, a Vice Mayor is a council member: hold the board.
    expect(seated(listOf('nc-a', '2026-12-24', 'Vice Mayor', five))).toEqual([]);
    expect(
      seated(
        listOf('nc-a', '2026-12-24', 'Mayor', five),
        listOf('nc-b', '2026-11-01', 'Mayor', five),
      ),
    ).toEqual(five);
    // A newer list that names only the mayor, or the mayor and a part of the council.
    expect(
      seated(listOf('nc-a', '2026-12-24', 'Mayor', []), listOf('nc-b', '2026-11-01', null, five)),
    ).toEqual(five);
    expect(
      seated(
        listOf('nc-a', '2026-12-24', 'Mayor', five.slice(0, 3)),
        listOf('nc-b', '2026-11-01', null, five),
      ),
    ).toEqual(five);
    // Three lists: two agree on more names than there are seats.
    expect(
      seated(
        listOf('nc-a', '2026-12-24', 'Mayor', five),
        listOf('nc-b', '2026-11-01', 'Mayor', five),
        listOf('nc-c', '2026-11-01', 'Mayor', five.slice(0, 4)),
      ),
    ).toEqual(five);
  });

  it('holds boards for former/assistant/elect titles and drops village/borough/board presidents or known mayor holders only when the unit has an own mayor office', () => {
    const unit = unitFixture('census:550901', 'WI', 'city', 'Alderbrook village');
    const councilSlug = 'wi-alderbrook-village-board';
    const mayorSlug = 'wi-alderbrook-village-president';
    const council: BodyOffice = {
      slug: councilSlug,
      jurisdictionKey: unit.source_key,
      officeTypeId: 'city-council',
      seats: 4,
      label: null,
    };
    const records = new Map<string, DirectoryOfficeRecord>([
      [councilSlug, officeRecord(councilSlug, 'Alderbrook Village Board', 'city-council', 4)],
    ]);
    const four = ['Clara Benton', 'David Harper', 'Fiona Reyes', 'Grant Mercer'];
    const buildHoldings = (extraRole: string | null, extraTitle = 'City Council') =>
      placeDirectoryRows({
        rows: [
          councilDirectoryHolder({
            directory: 'wi-fixture',
            state: 'WI',
            unitName: 'Alderbrook village',
            officeTitle: extraTitle,
            role: extraRole,
            fullName: 'Morgan Vale',
            sourceUrl: 'https://fixture.wi.gov/board',
          }),
          ...four.map((fullName) =>
            councilDirectoryHolder({
              directory: 'wi-fixture',
              state: 'WI',
              unitName: 'Alderbrook village',
              officeTitle: 'Council Member',
              role: null,
              fullName,
              sourceUrl: 'https://fixture.wi.gov/board',
            }),
          ),
        ],
        units: [unit],
        offices: [council],
        records,
        checkedAt: '2026-12-24T12:00:00.000Z',
        today: '2026-12-24',
      }).holdings;

    const withOwnPresidencyMayor = {
      officeUnitBySlug: new Map([[councilSlug, unit.source_key]]),
      unitPresidingOffices: new Map([
        [unit.source_key, { mayorOffices: [{ slug: mayorSlug, isPresidency: true }] }],
      ]),
    };
    const withOwnPlainMayor = {
      officeUnitBySlug: new Map([[councilSlug, unit.source_key]]),
      unitPresidingOffices: new Map([
        [unit.source_key, { mayorOffices: [{ slug: mayorSlug, isPresidency: false }] }],
      ]),
    };

    // Never drop for Vice Mayor, Deputy Mayor, Council President, President Pro Tem, Former Mayor,
    // Assistant to the Mayor, or Mayor-Elect (even when the unit has an own mayor office).
    for (const badRole of [
      'Vice Mayor',
      'Deputy Mayor',
      'Council President',
      'President Pro Tem',
      'Mayor Pro Tem',
      'Former Mayor',
      'Assistant to the Mayor',
      'Mayor-Elect',
      'Mayor Elect',
      'Former Village President',
      'Assistant Village President',
    ]) {
      const merged = mergeRosterHolders({
        people: [],
        officeholders: [],
        seats: new Map([[councilSlug, 4]]),
        holdings: buildHoldings(badRole),
        derived: [],
        ...withOwnPresidencyMayor,
      });
      expect(merged.officeholders, badRole).toHaveLength(0);
      expect(merged.overfullHolds, badRole).toHaveLength(1);
    }

    // Village/Borough/Board President, President of the Board of Trustees, and Burgess drop ONLY
    // when the unit has an own mayor office.
    for (const presRole of [
      'Village President',
      'Borough President',
      'Board President',
      'President of the Board of Trustees',
      'Burgess',
    ]) {
      const withoutMayorOffice = mergeRosterHolders({
        people: [],
        officeholders: [],
        seats: new Map([[councilSlug, 4]]),
        holdings: buildHoldings(presRole),
        derived: [],
      });
      expect(withoutMayorOffice.officeholders, `${presRole} without mayor`).toHaveLength(0);

      const withMayorOffice = mergeRosterHolders({
        people: [],
        officeholders: [],
        seats: new Map([[councilSlug, 4]]),
        holdings: buildHoldings(presRole),
        derived: [],
        ...withOwnPresidencyMayor,
      });
      expect(withMayorOffice.people.map((p) => p.name).sort(), presRole).toEqual(four);
    }

    // Bare "President" drops ONLY when the unit's own mayor office is a presidency.
    const barePresInCity = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[councilSlug, 4]]),
      holdings: buildHoldings('President'),
      derived: [],
      ...withOwnPlainMayor,
    });
    expect(barePresInCity.officeholders).toHaveLength(0);

    const barePresInVillage = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([[councilSlug, 4]]),
      holdings: buildHoldings('President'),
      derived: [],
      ...withOwnPresidencyMayor,
    });
    expect(barePresInVillage.people.map((p) => p.name).sort()).toEqual(four);

    // Plain council list (no presiding title on the extra row) still excludes the confirmed holder
    // of the unit's own mayor/president office.
    const plainListHoldings = buildHoldings(null);
    const firstPlainHolding = plainListHoldings[0];
    if (firstPlainHolding === undefined) throw new Error('expected plain list holding');
    const ownMayorHolding = {
      ...firstPlainHolding,
      officeKey: mayorSlug,
      officeTitle: 'Village President',
      role: 'Village President',
    };
    const mergedKnownMayor = mergeRosterHolders({
      people: [],
      officeholders: [],
      seats: new Map([
        [councilSlug, 4],
        [mayorSlug, 1],
      ]),
      holdings: [...plainListHoldings, ownMayorHolding],
      derived: [],
      ...withOwnPresidencyMayor,
    });
    const councilPeople = mergedKnownMayor.officeholders
      .filter((r) => r.office_key === councilSlug)
      .map((r) => mergedKnownMayor.people.find((p) => p.source_key === r.person_key)?.name)
      .sort();
    expect(councilPeople).toEqual(four);
    expect(mergedKnownMayor.overfullHolds).toEqual([]);
  });
});

describe('Texas state-managed school districts excluded across directory readers', () => {
  it('drops Fort Worth ISD and Houston ISD rows from any directory while seating regular Texas ISDs', () => {
    const fortWorth = unitFixture(
      'census:482201',
      'TX',
      'school_district',
      'Fort Worth Independent School District',
    );
    const austin = unitFixture(
      'census:482202',
      'TX',
      'school_district',
      'Austin Independent School District',
    );
    const fwSlug = 'tx-fort-worth-isd-board-of-trustees';
    const ausSlug = 'tx-austin-isd-board-of-trustees';
    const offices: BodyOffice[] = [
      {
        slug: fwSlug,
        jurisdictionKey: fortWorth.source_key,
        officeTypeId: 'school-board',
        seats: 9,
        label: null,
      },
      {
        slug: ausSlug,
        jurisdictionKey: austin.source_key,
        officeTypeId: 'school-board',
        seats: 7,
        label: null,
      },
    ];
    const records = new Map<string, DirectoryOfficeRecord>([
      [
        fwSlug,
        officeRecord(
          fwSlug,
          'Fort Worth Independent School District Board of Trustees',
          'school-board',
          9,
        ),
      ],
      [
        ausSlug,
        officeRecord(
          ausSlug,
          'Austin Independent School District Board of Trustees',
          'school-board',
          7,
        ),
      ],
    ]);
    const makeSchoolHolder = (unitName: string, fullName: string) => {
      const parsed = holderName(fullName);
      if (parsed === null) throw new Error('invalid name');
      const row = directoryRow({
        directory: 'diligent-community',
        unit: { state: 'TX', name: unitName, kind: 'school_district', county: null },
        officeTitle: 'Board of Trustees',
        bodyName: `${unitName} Board of Trustees`,
        holder: parsed,
        selection: 'elected',
        sourceUrl: 'https://fixture.diligent.example/board',
        quote: `${unitName} | ${fullName}`,
        readOn: '2026-12-24',
      });
      const holder = directoryHolderOf(row);
      if (holder === null) throw new Error('invalid holder');
      return holder;
    };

    const placed = placeDirectoryRows({
      rows: [
        makeSchoolHolder('Fort Worth Independent School District', 'Appointed Manager'),
        makeSchoolHolder('Austin Independent School District', 'Elected Trustee'),
      ],
      units: [fortWorth, austin],
      offices,
      records,
      checkedAt: '2026-12-24T12:00:00.000Z',
      today: '2026-12-24',
    });

    expect(placed.holdings.map((h) => [h.officeKey, h.name])).toEqual([
      [ausSlug, 'Elected Trustee'],
    ]);
  });
});
