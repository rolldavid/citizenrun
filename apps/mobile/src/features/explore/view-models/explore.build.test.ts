import type {
  CandidacyView,
  ExploreItem,
  OfficeSummary,
  PersonSummary,
  SearchItem,
  SearchResult,
  UserSummary,
} from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';

import type { OfficeEntry } from '@/lib/view-models/common.types';
import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import {
  FIXTURE_BELL_ID,
  FIXTURE_CRUZ_PERSON_ID,
  fixturePhotoMedia,
  fixturePost,
  fixtureUser,
  fixtureVideoMedia,
} from '@/lib/view-models/__fixtures__/social';

import type { MapCameraRequest, MapSelection } from '../map/office-map.types';
import { selectionForOffice } from '../map/office-selection';

import { FIXTURE_EXPLORE_OFFICES } from './__fixtures__/explore-offices';
import {
  activeFilterCount,
  buildSearchSections,
  cellsOf,
  exploreParams,
  filtersForVisitor,
  firstOpenSequenceOf,
  gridSourceOf,
  highlightOf,
  levelIsOnMap,
  isZipText,
  listsOfficesOnly,
  officeCellsOf,
  officeEntryOf,
  officeListParams,
  mixOfKinds,
  pagedStatusOf,
  personSubjectOf,
  settledFilters,
  sheetPlaceOf,
  staysSelected,
  sortsFor,
  toExploreCell,
  usersOf,
} from './explore.build';
import * as exploreFixtures from './explore.fixtures';
import { DEFAULT_EXPLORE_FILTERS } from './explore.types';
import type { ExploreCell, ExploreFilters, ExploreViewModel } from './explore.types';

/** The office id of an office cell, the post id of a post cell, the candidacy id of a candidate cell. */
function idOf(cell: ExploreCell | undefined): string | undefined {
  if (cell === undefined) return undefined;
  switch (cell.kind) {
    case 'office':
      return cell.office.office.id;
    case 'post':
      return cell.post.id;
    case 'candidate':
      return cell.candidacy.id;
  }
}

const NO_PARTY: PersonSummary['partyLabel'] = {
  kind: 'unknown',
  key: null,
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

function person(n: number, changes: Partial<PersonSummary> = {}): PersonSummary {
  return {
    id: `01890000-0000-7000-8000-${String(900 + n).padStart(12, '0')}`,
    slug: `fixture-candidate-${String(n)}`,
    name: `Fixture Candidate ${String(n)}`,
    party: null,
    partyLabel: NO_PARTY,
    photo: null,
    photoCredit: null,
    claimed: false,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
    ...changes,
  };
}

function candidacy(n: number, who: PersonSummary, summary: OfficeSummary): CandidacyView {
  return {
    id: `01890000-0000-7000-8000-${String(950 + n).padStart(12, '0')}`,
    person: who,
    office: {
      id: summary.id,
      slug: summary.slug,
      title: summary.title,
      state: summary.state,
      jurisdictionName: summary.jurisdiction.name,
      retiredAt: null,
    },
    electionId: '01890000-0000-7000-8000-000000000990',
    electionDate: '2027-04-06',
    electionKind: 'general',
    electionParty: null,
    party: null,
    partyLabel: NO_PARTY,
    status: 'filed',
    statusHistory: [
      {
        status: 'filed',
        on: '2027-03-02',
        dayKnown: true,
        sourceUrl: 'https://example.test/filings',
      },
    ],
    filedOn: '2027-03-02',
    sourceUrl: 'https://example.test/filings',
    campaignLinks: [],
  };
}

const D = DEFAULT_EXPLORE_FILTERS;

function office(n: number, changes: Partial<OfficeSummary> = {}): OfficeSummary {
  return fixtureOfficeSummary({
    id: `01890000-0000-7000-8000-${String(700 + n).padStart(12, '0')}`,
    slug: `zz-fixture-office-${String(n)}`,
    ...changes,
  });
}

function entryOf(summary: OfficeSummary): OfficeEntry {
  return officeEntryOf(
    summary,
    { setFollowing: () => undefined, setBookmarked: () => undefined },
    () => undefined,
  );
}

const DISTRICT: Extract<MapSelection, { kind: 'district' }> = {
  kind: 'district',
  districtId: 'd1',
  tileId: 11,
  level: 'county',
  districtKind: 'county',
  name: 'Fixture County',
  officeCount: null,
  outline: null,
};

const PLACE: Extract<MapSelection, { kind: 'place' }> = {
  kind: 'place',
  districtId: 'd2',
  tileId: 12,
  point: [-80, 35],
  officeCount: 7,
  matchCount: 3,
  officeSlug: null,
  glyphType: 'city-council',
  level: 'local',
  sizeBucket: 'medium',
};

describe('activeFilterCount', () => {
  it('counts the filters that differ from the defaults', () => {
    expect(activeFilterCount(D)).toBe(0);
    // The order is no filter: the sort button says it.
    expect(activeFilterCount({ ...D, sort: 'ease' })).toBe(0);
    expect(
      activeFilterCount({
        ...D,
        minPayCents: 4000000,
        fitsDayJob: true,
        maxHours: 20,
        scope: 'nation',
      }),
    ).toBe(4);
    expect(activeFilterCount({ ...D, level: 'county' })).toBe(1);
    // The kinds left out are one filter, however many they are.
    const show = { office: true, candidate: false, post: false };
    expect(activeFilterCount({ ...D, show })).toBe(1);
  });
});

describe('gridSourceOf', () => {
  it('uses the mixed grid only with no filter and the default sort', () => {
    expect(gridSourceOf(D)).toBe('mix');
    expect(gridSourceOf({ ...D, sort: 'pay' })).toBe('offices');
    expect(gridSourceOf({ ...D, scope: 'nation' })).toBe('offices');
    expect(gridSourceOf({ ...D, level: 'state' })).toBe('offices');
    // Offices alone are the office list's; any other mix of kinds is the mixed grid's.
    expect(gridSourceOf({ ...D, show: { office: true, candidate: false, post: false } })).toBe(
      'offices',
    );
    expect(gridSourceOf({ ...D, show: { office: false, candidate: true, post: false } })).toBe(
      'mix',
    );
  });
});

describe('officeListParams', () => {
  const all: ExploreFilters[] = [
    D,
    { ...D, scope: 'mine', minPayCents: 1000000, maxHours: 10, deadlineWithin: 30 },
    { ...D, minImpact: 51, minEase: 67, sort: 'deadline', fitsDayJob: true },
  ];

  it('builds the office list query', () => {
    expect(
      officeListParams({ ...D, minPayCents: 4000000, fitsDayJob: true }, null, [], 20),
    ).toEqual({ sort: 'opportunity', minPay: 4000000, fitsDayJob: 'true', limit: 20 });
    expect(officeListParams({ ...D, openSeat: true }, null, [], 20)).toEqual({
      sort: 'opportunity',
      openSeat: 'true',
      limit: 20,
    });
    expect(officeListParams(D, null, [], 20)).not.toHaveProperty('openSeat');
    expect(officeListParams({ ...D, voteWithin: 90 }, null, [], 20).voteWithin).toBe(90);
    expect(officeListParams(D, null, [], 20)).not.toHaveProperty('voteWithin');
    expect(officeListParams({ ...D, fitsDayJob: false }, null, [], 20)).not.toHaveProperty(
      'fitsDayJob',
    );
    expect(officeListParams(D, 'climate', ['schools', 'transit'], 20).issue).toBe('climate');
    expect(officeListParams(D, null, ['schools', 'transit', 'climate'], 20).issue).toBe(
      'schools,transit,climate',
    );
    expect(officeListParams(D, null, [], 20)).not.toHaveProperty('issue');
    expect(officeListParams({ ...D, level: 'county' }, null, [], 20).level).toBe('county');
    expect(officeListParams(D, null, [], 20)).not.toHaveProperty('level');
    expect(
      officeListParams(
        { ...D, scope: 'state', maxHours: 40, deadlineWithin: 90, minImpact: 25, minEase: 34 },
        null,
        [],
        1,
      ),
    ).toEqual({
      sort: 'opportunity',
      scope: 'state',
      maxHours: 40,
      deadlineWithin: 90,
      minImpact: 25,
      minEase: 34,
      limit: 1,
    });
    for (const filters of all) {
      for (const issue of [null, 'climate']) {
        const params = officeListParams(filters, issue, ['schools'], 20);
        expect(params).not.toHaveProperty('near');
        expect(params).not.toHaveProperty('bbox');
        expect(params).not.toHaveProperty('cursor');
      }
    }
  });

  it('asks the mixed grid for the chosen issue, or for none', () => {
    expect(exploreParams(null)).toEqual({});
    expect(exploreParams('climate')).toEqual({ issue: 'climate' });
  });
});

describe('toExploreCell', () => {
  it('draws a candidate item as a candidate cell', () => {
    const lee = person(1);
    const filed = candidacy(1, lee, office(2));
    const cell = toExploreCell({ kind: 'candidate', candidacy: filed, office: office(2) }, entryOf);
    expect(cell).toEqual({
      kind: 'candidate',
      candidacy: filed,
      office: office(2),
      href: '/c/fixture-candidate-1',
    });
  });

  it('drops an item kind it does not know', () => {
    const item = { kind: 'future' } as unknown as ExploreItem;
    expect(toExploreCell(item, entryOf)).toBeNull();
  });
});

describe('buildSearchSections', () => {
  const lee = person(1);
  const toggled: PersonSummary[] = [];
  const deps = {
    office: entryOf,
    onToggleFollowPerson: (who: PersonSummary) => {
      toggled.push(who);
    },
    user: (user: UserSummary) => ({ user, href: `/u/${user.handle}`, onToggleFollow: null }),
  };

  function resultOf(items: SearchResult['items']): SearchResult {
    return { searchId: null, intent: 'name', powers: [], items };
  }

  it('puts people between offices and accounts', () => {
    toggled.length = 0;
    const account = fixtureUser({ handle: 'test_bell' });
    const sections = buildSearchSections(
      resultOf([
        { kind: 'user', user: account },
        { kind: 'person', person: lee, office: null, officeStatus: null },
        { kind: 'office', office: office(1), via: 'name', powerId: null },
      ]),
      deps,
    );
    expect(Object.keys(sections)).toEqual(['offices', 'people', 'users', 'order']);
    expect(sections.order).toEqual(['accounts', 'people', 'offices']);
    expect(sections.offices.map((entry) => entry.office.id)).toEqual([office(1).id]);
    expect(sections.people.map((entry) => entry.person.id)).toEqual([lee.id]);
    expect(sections.users.map((entry) => entry.user.handle)).toEqual(['test_bell']);
    expect(sections.people[0]?.href).toBe('/c/fixture-candidate-1');
    sections.people[0]?.onToggleFollow?.();
    expect(toggled).toEqual([lee]);
  });

  it('keeps the people in the order the API sent', () => {
    const ortiz = person(2);
    const sections = buildSearchSections(
      resultOf([
        { kind: 'person', person: ortiz, office: null, officeStatus: null },
        { kind: 'person', person: lee, office: null, officeStatus: null },
      ]),
      deps,
    );
    expect(sections.people.map((entry) => entry.person.slug)).toEqual([
      'fixture-candidate-2',
      'fixture-candidate-1',
    ]);
  });

  it('gives a person the office they hold or run for, and no other', () => {
    const ref = {
      id: office(1).id,
      slug: office(1).slug,
      title: office(1).title,
      state: office(1).state,
      jurisdictionName: office(1).jurisdiction.name,
      retiredAt: null,
    };
    const sections = buildSearchSections(
      resultOf([
        { kind: 'person', person: lee, office: ref, officeStatus: 'holds' },
        { kind: 'person', person: person(2), office: ref, officeStatus: 'runs' },
        // A race that is over, or a term that ended: the answer names the office and no status.
        { kind: 'person', person: person(3), office: ref, officeStatus: null },
        { kind: 'person', person: person(4), office: null, officeStatus: null },
        // An answer from before it said which.
        {
          kind: 'person',
          person: person(5),
          office: ref,
        } as unknown as SearchResult['items'][number],
      ]),
      deps,
    );
    expect(sections.people.map((entry) => entry.office)).toEqual([
      { office: ref, status: 'holds' },
      { office: ref, status: 'runs' },
      null,
      null,
      null,
    ]);
  });

  it('leaves a roster-only person without a link', () => {
    const roster = person(3, { rosterOnly: true });
    const sections = buildSearchSections(
      resultOf([{ kind: 'person', person: roster, office: null, officeStatus: null }]),
      deps,
    );
    expect(sections.people[0]?.href).toBeNull();
    expect(sections.people[0]?.onToggleFollow).not.toBeNull();
  });
});

describe('cellsOf', () => {
  it('drops the kinds this build does not draw, and a repeated office', () => {
    const items = [
      { kind: 'office', office: office(1) },
      { kind: 'future', office: office(2) },
      { kind: 'office', office: office(1) },
    ] as unknown as ExploreItem[];
    const cells = cellsOf(items, entryOf);
    expect(cells).toHaveLength(1);
    expect(idOf(cells[0])).toBe(office(1).id);
    expect(cells[0]?.kind).toBe('office');
  });

  it('candidates join the mixed grid once each', () => {
    const filed = candidacy(1, person(1), office(2));
    const items: ExploreItem[] = [
      { kind: 'office', office: office(1) },
      { kind: 'candidate', candidacy: filed, office: office(2) },
      { kind: 'candidate', candidacy: filed, office: office(2) },
    ];
    const cells = cellsOf(items, entryOf);
    expect(cells.map((cell) => [cell.kind, idOf(cell)])).toEqual([
      ['office', office(1).id],
      ['candidate', filed.id],
    ]);
  });

  it('posts join the mixed grid as photo cells', () => {
    const photo = fixturePost({ id: '01890000-0000-7000-8000-000000000981' });
    const clip = fixturePost({
      id: '01890000-0000-7000-8000-000000000982',
      media: [fixtureVideoMedia()],
    });
    const items: ExploreItem[] = [
      { kind: 'office', office: office(1) },
      { kind: 'post', post: photo },
      { kind: 'office', office: office(2) },
      { kind: 'post', post: clip },
      { kind: 'post', post: photo },
    ];
    const cells = cellsOf(items, entryOf);
    expect(cells.map((cell) => [cell.kind, idOf(cell)])).toEqual([
      ['office', office(1).id],
      ['post', photo.id],
      ['office', office(2).id],
      ['post', clip.id],
    ]);
    expect(cells[1]).toEqual({ kind: 'post', post: photo, href: `/p/${photo.id}` });
    expect(cells[3]).toEqual({ kind: 'post', post: clip, href: `/p/${clip.id}` });
  });

  it('a post with no finished media is left out', () => {
    const bare = fixturePost({ id: '01890000-0000-7000-8000-000000000983', media: [] });
    const shown = fixturePost({
      id: '01890000-0000-7000-8000-000000000984',
      media: [fixturePhotoMedia(2)],
    });
    const cells = cellsOf(
      [
        { kind: 'post', post: bare },
        { kind: 'post', post: shown },
      ],
      entryOf,
    );
    expect(cells.map(idOf)).toEqual([shown.id]);
  });

  it('keeps the order of the offices and drops a repeated one', () => {
    const cells = officeCellsOf([office(2), office(1), office(2)], entryOf);
    expect(cells.map(idOf)).toEqual([office(2).id, office(1).id]);
  });
});

describe('usersOf', () => {
  it('accounts come from user results', () => {
    const viewerId = '01890000-0000-7000-8000-000000000985';
    const followed = fixtureUser({
      id: FIXTURE_BELL_ID,
      handle: 'test_bell',
      name: 'Bell Fixture',
      viewer: { following: true },
    });
    const claimed = fixtureUser({
      id: '01890000-0000-7000-8000-000000000986',
      handle: 'test_cruz',
      claimedPerson: { id: FIXTURE_CRUZ_PERSON_ID, slug: 'cruz-fixture' },
    });
    const own = fixtureUser({ id: viewerId, handle: 'test_fixture' });
    const items: SearchItem[] = [
      { kind: 'user', user: followed },
      { kind: 'office', office: office(1), via: 'name', powerId: null },
      { kind: 'user', user: claimed },
      { kind: 'user', user: own },
    ];
    const toggled: UserSummary[] = [];
    const entries = usersOf(items, viewerId, (user) => {
      toggled.push(user);
    });
    expect(entries.map((entry) => [entry.user.handle, entry.href])).toEqual([
      ['test_bell', '/u/test_bell'],
      ['test_cruz', '/c/cruz-fixture'],
      ['test_fixture', '/u/test_fixture'],
    ]);
    expect(entries[2]?.onToggleFollow).toBeNull();
    entries[0]?.onToggleFollow?.();
    expect(toggled).toEqual([followed]);
    // A search with no session offers no Follow.
    expect(
      usersOf(items, null, () => undefined).every((entry) => entry.onToggleFollow === null),
    ).toBe(true);
  });
});

describe('pagedStatusOf', () => {
  const none = {
    isPending: false,
    isFetchingNextPage: false,
    isFetchNextPageError: false,
    hasNextPage: false,
  };

  it('maps the paged status', () => {
    expect(pagedStatusOf({ ...none, isPending: true, hasNextPage: true })).toBe('loading');
    expect(pagedStatusOf({ ...none, isFetchingNextPage: true, hasNextPage: true })).toBe(
      'loadingMore',
    );
    expect(pagedStatusOf({ ...none, isFetchNextPageError: true, hasNextPage: true })).toBe(
      'moreFailed',
    );
    expect(pagedStatusOf(none)).toBe('end');
    expect(pagedStatusOf({ ...none, hasNextPage: true })).toBe('ready');
  });
});

describe('levelIsOnMap', () => {
  const on = {
    mode: 'map',
    search: { active: false },
    map: { status: 'ready', props: {} },
  } as const;

  it('the buttons are the one control of the level wherever their map is in view', () => {
    // A phone shows the grid or the map; a tablet has the map over the grid; a desktop beside it.
    expect(levelIsOnMap(on, 'compact')).toBe(true);
    expect(levelIsOnMap({ ...on, mode: 'grid' }, 'compact')).toBe(false);
    expect(levelIsOnMap({ ...on, mode: 'grid' }, 'medium')).toBe(true);
    expect(levelIsOnMap({ ...on, mode: 'grid' }, 'expanded')).toBe(true);
  });

  it('search covers the map of a phone and a tablet, and no map has no buttons', () => {
    const searching = { ...on, search: { active: true } };
    expect(levelIsOnMap(searching, 'compact')).toBe(false);
    expect(levelIsOnMap(searching, 'medium')).toBe(false);
    expect(levelIsOnMap(searching, 'expanded')).toBe(true);
    expect(levelIsOnMap({ ...on, map: { status: 'unsupported', props: {} } }, 'expanded')).toBe(
      false,
    );
    for (const status of ['loading', 'error'] as const) {
      // Its resources have not come: no map is drawn.
      expect(levelIsOnMap({ ...on, map: { status, props: null } }, 'expanded'), status).toBe(false);
    }
  });

  it('a map that is still loading, or that failed, has its buttons', () => {
    for (const status of ['loading', 'error'] as const) {
      expect(levelIsOnMap({ ...on, map: { status, props: {} } }, 'expanded'), status).toBe(true);
    }
  });
});

describe('staysSelected', () => {
  const county: MapSelection = {
    kind: 'district',
    districtId: 'd_fixture_county',
    tileId: 9,
    level: 'county',
    districtKind: 'county',
    name: 'Fixture County',
    officeCount: 5,
    outline: null,
  };

  it('a place with offices of every level stays with any level', () => {
    for (const level of [null, 'federal', 'state', 'county', 'local', 'special'] as const) {
      expect(staysSelected(county, level), String(level)).toBe(true);
    }
  });

  it('a district of one level stays with All and with its own level', () => {
    const court: MapSelection = { ...county, districtKind: 'court' };
    expect(staysSelected(court, null)).toBe(true);
    expect(staysSelected(court, 'county')).toBe(true);
    expect(staysSelected(court, 'local')).toBe(false);
    expect(staysSelected({ ...court, districtKind: null }, 'local')).toBe(false);
  });

  it('a pin goes with every change of the level, since it may leave the map', () => {
    expect(staysSelected(PLACE, 'local')).toBe(false);
    expect(staysSelected(PLACE, null)).toBe(false);
    expect(staysSelected(null, null)).toBe(false);
  });
});

describe('firstOpenSequenceOf', () => {
  const HOME = [-80.1, 35.4, -79.9, 35.6] as const;
  const owed = { firstOpenOwed: true, homeBounds: HOME, selection: null, cameraRequest: null };

  it('the first map open of the session asks for the sequence', () => {
    expect(firstOpenSequenceOf(owed)).toBe(true);
  });

  it('no sequence once it has been used', () => {
    expect(firstOpenSequenceOf({ ...owed, firstOpenOwed: false })).toBe(false);
  });

  it('no sequence without a home area', () => {
    // No district and no location box: homeBounds is null.
    expect(firstOpenSequenceOf({ ...owed, homeBounds: null })).toBe(false);
  });

  it('no sequence when the map opens on an office or a place', () => {
    const office = FIXTURE_EXPLORE_OFFICES.find((each) => each.outline !== null);
    if (office === undefined) throw new Error('No fixture office has an outline.');
    const opened = selectionForOffice(office, 1);
    expect(opened.cameraRequest).not.toBeNull();
    expect(
      firstOpenSequenceOf({
        ...owed,
        selection: opened.selection,
        cameraRequest: opened.cameraRequest,
      }),
    ).toBe(false);
    expect(firstOpenSequenceOf({ ...owed, selection: opened.selection })).toBe(false);

    const place: MapCameraRequest = { seq: 2, kind: 'point', point: [-80, 35.5], zoom: 10 };
    expect(firstOpenSequenceOf({ ...owed, cameraRequest: place })).toBe(false);
  });

  it('no Explore fixture asks for the sequence', () => {
    const all: Readonly<Record<string, ExploreViewModel>> = exploreFixtures;
    const withMap = Object.entries(all).flatMap(([name, vm]) =>
      vm.status === 'ready' && vm.data.map.props !== null
        ? [{ name, props: vm.data.map.props }]
        : [],
    );
    expect(withMap.length).toBeGreaterThan(0);
    for (const { name, props } of withMap) {
      expect(props.firstOpenSequence, name).toBe(false);
    }
  });
});

describe('highlightOf', () => {
  it('highlights the district of a list row on its own level', () => {
    const county = office(1, {
      district: {
        id: 'd1',
        tileId: 77,
        name: 'Fixture County',
        level: 'county',
        geometryQuality: 'exact',
      },
    });
    const special = office(2, {
      district: {
        id: 'd2',
        tileId: 78,
        name: 'Fixture District',
        level: 'special',
        geometryQuality: 'exact',
      },
    });
    expect(highlightOf(county)).toEqual({ tileId: 77, level: 'county' });
    // The special level is drawn like the others (D-1087).
    expect(highlightOf(special)).toEqual({ tileId: 78, level: 'special' });
    expect(highlightOf(null)).toBeNull();
  });
});

describe('sheetPlaceOf', () => {
  it("words the sheet's numbers", () => {
    // A pin under a filter counts the offices that pass it.
    expect(sheetPlaceOf(PLACE, 40, 20, null)).toEqual({
      name: null,
      officeCount: 7,
      position: 1,
      of: 3,
    });
    // Once the list has answered under the filter, its total is the count of its rows.
    expect(sheetPlaceOf(PLACE, 4, 4, null, true)?.of).toBe(4);
    expect(sheetPlaceOf(PLACE, null, 0, null, true)?.of).toBe(3);
    expect(sheetPlaceOf({ ...DISTRICT, officeCount: 12 }, 9, 4, null, true)?.of).toBe(9);
    // With no filter the place's own count stands.
    expect(sheetPlaceOf({ ...PLACE, matchCount: null }, 40, 20, null)?.of).toBe(7);
    expect(sheetPlaceOf(DISTRICT, 9, 4, null)).toEqual({
      name: 'Fixture County',
      officeCount: null,
      position: 1,
      of: 9,
    });
    expect(sheetPlaceOf(DISTRICT, null, 4, null)?.of).toBe(4);
    expect(sheetPlaceOf({ ...DISTRICT, officeCount: 12 }, 9, 4, null)?.of).toBe(12);
    expect(sheetPlaceOf(DISTRICT, 9, 4, 2)?.position).toBe(3);
    expect(sheetPlaceOf(DISTRICT, 9, 4, null)?.position).toBe(1);
  });
});

describe('officeEntryOf', () => {
  it('office entries can be run', () => {
    const calls: [string, string, boolean][] = [];
    const runs: [string, boolean][] = [];
    const open = office(3, { filingStatus: 'open' });
    const entry = officeEntryOf(
      open,
      {
        setFollowing: (target, following) => calls.push([target.id, target.slug, following]),
        setBookmarked: () => undefined,
      },
      (target, options) => runs.push([target.id, options.openPlan]),
    );
    expect(entry.actions.runState).toBe('idle');
    expect(entry.actions.runUnavailable).toBeNull();
    expect(entry.href).toBe(`/office/${open.slug}`);
    expect(entry.itemKey).toBe(`office:${open.id}`);
    entry.actions.onToggleFollow();
    expect(calls).toEqual([[open.id, open.slug, true]]);
    entry.actions.onRun();
    expect(runs).toEqual([[open.id, true]]);
  });

  it('a closed office says why it cannot be run', () => {
    const entry = officeEntryOf(
      office(4, { filingStatus: 'closed' }),
      { setFollowing: () => undefined, setBookmarked: () => undefined },
      () => undefined,
    );
    expect(entry.actions.runState).toBe('unavailable');
    expect(entry.actions.runUnavailable).toBe('closed');
  });
});

describe('the fixture offices', () => {
  it('are eight invented offices of the state ZZ, each in its own tile', () => {
    expect(FIXTURE_EXPLORE_OFFICES).toHaveLength(8);
    expect(new Set(FIXTURE_EXPLORE_OFFICES.map((o) => o.district.tileId)).size).toBe(8);
    for (const o of FIXTURE_EXPLORE_OFFICES) {
      expect(o.state).toBe('ZZ');
      expect(o.title.startsWith('Fixture ')).toBe(true);
      for (const meta of Object.values(o.fieldMeta)) {
        const url = meta?.sourceUrl ?? null;
        expect(url === null ? null : new URL(url).hostname).toBe('example.test');
      }
    }
    expect(FIXTURE_EXPLORE_OFFICES.filter((o) => o.outline !== null)).toHaveLength(1);
    expect(new Set(FIXTURE_EXPLORE_OFFICES.map((o) => o.officeTypeId))).toEqual(
      new Set([
        'city-council',
        'county-treasurer',
        'sheriff',
        'school-board',
        'water-district-board',
        'utility-commission',
      ]),
    );
  });
});

describe('the orders', () => {
  it('a person with no issues, as a visitor is, is offered no order by them', () => {
    const offered = (viewer: Partial<Parameters<typeof sortsFor>[0]>) =>
      sortsFor({ hasIssues: true, chosen: 'opportunity', ...viewer });
    expect(offered({})).toEqual([
      { id: 'match', sorts: ['opportunity', 'overall', 'ease', 'impact'] },
      { id: 'pay', sorts: ['pay', 'pay_term', 'pay_hourly'] },
      { id: 'dates', sorts: ['deadline'] },
    ]);
    const matchOf = (viewer: Partial<Parameters<typeof sortsFor>[0]>) => offered(viewer)[0]?.sorts;
    // Without issues of their own there is neither number for a tile to show.
    expect(matchOf({ hasIssues: false })).toEqual(['opportunity', 'ease']);
    // The order in force is listed, so the menu never opens with nothing chosen.
    expect(matchOf({ hasIssues: false, chosen: 'overall' })).toContain('overall');
    expect(matchOf({ hasIssues: false, chosen: 'impact' })).toContain('impact');
  });

  it('an order leaves the mixed grid for the office list, in that order', () => {
    const sorts = [
      'ease',
      'overall',
      'impact',
      'pay',
      'pay_term',
      'pay_hourly',
      'deadline',
    ] as const;
    for (const sort of sorts) {
      const filters = { ...D, sort };
      expect(listsOfficesOnly(filters)).toBe(true);
      expect(gridSourceOf(filters)).toBe('offices');
      expect(officeListParams(filters, null, [], 20).sort).toBe(sort);
    }
    expect(listsOfficesOnly(D)).toBe(false);
  });
});

describe('the kinds shown', () => {
  const show = { office: false, candidate: false, post: true };
  const [office] = FIXTURE_EXPLORE_OFFICES;
  if (office === undefined) throw new Error('no fixture office');
  const cells = exploreFixtures.exploreGrid.data.grid.items;

  it('a filter on offices brings the offices back', () => {
    expect(settledFilters({ ...D, show })).toEqual({ ...D, show });
    expect(settledFilters({ ...D, show, level: 'county' })).toEqual({ ...D, level: 'county' });
    expect(settledFilters({ ...D, show, sort: 'pay' })).toEqual({ ...D, sort: 'pay' });
    const candidates = { office: true, candidate: true, post: false };
    expect(settledFilters({ ...D, show: candidates, sort: 'pay' }).show).toEqual(candidates);
  });

  it('every kind shown leaves the grid as it was read', () => {
    expect(mixOfKinds({ cells, pages: [['office']], filters: D, hasNextPage: true })).toEqual({
      cells,
      ended: false,
      needsMore: false,
    });
  });

  it('reads on while too few of the chosen kind were found, and stops when pages hold none', () => {
    const filters = { ...D, show };
    const found = mixOfKinds({ cells, pages: [['office', 'post']], filters, hasNextPage: true });
    expect(found.cells.length).toBeGreaterThan(0);
    expect(found.cells.every((cell) => cell.kind === 'post')).toBe(true);
    expect(found).toMatchObject({ ended: false, needsMore: true });
    // The API has no more pages: there is nothing to read on for.
    expect(mixOfKinds({ cells, pages: [['post']], filters, hasNextPage: false }).needsMore).toBe(
      false,
    );
    // Two pages with none may still be followed by one with some; three are the end.
    const none = ['office', 'candidate'];
    expect(mixOfKinds({ cells, pages: [none, none], filters, hasNextPage: true })).toMatchObject({
      ended: false,
      needsMore: true,
    });
    expect(
      mixOfKinds({ cells, pages: [['post'], none, none, none], filters, hasNextPage: true }),
    ).toMatchObject({ ended: true, needsMore: false });
  });

  it('nothing is asked for before the first page has come', () => {
    expect(
      mixOfKinds({ cells: [], pages: [], filters: { ...D, show }, hasNextPage: false }).needsMore,
    ).toBe(false);
  });
});

describe("a visitor's Explore", () => {
  it('a ZIP code or the start of one is never a search', () => {
    for (const text of ['0', '000', '00034', '00034-', '00034-1234']) {
      expect(isZipText(text)).toBe(true);
    }
    for (const text of ['', 'clerk', '3rd ward', '000345', 'ward 3', '00034-12345']) {
      expect(isZipText(text)).toBe(false);
    }
  });

  it('a home scope needs a ZIP code; without one it is the nation', () => {
    const mine = { ...DEFAULT_EXPLORE_FILTERS, scope: 'mine', minEase: 34 } as const;
    expect(filtersForVisitor(mine, true)).toEqual(mine);
    expect(filtersForVisitor(mine, false)).toEqual({ ...mine, scope: null });
    expect(filtersForVisitor(DEFAULT_EXPLORE_FILTERS, false)).toEqual(DEFAULT_EXPLORE_FILTERS);
  });

  it('an order by the issues of a person who has none is the default one', () => {
    for (const sort of ['impact', 'overall'] as const) {
      const personal = { ...DEFAULT_EXPLORE_FILTERS, sort };
      expect(filtersForVisitor(personal, true).sort).toBe('opportunity');
      expect(filtersForVisitor(personal, false)).toEqual(DEFAULT_EXPLORE_FILTERS);
    }
    // What an office pays is no one's own.
    const paid = { ...DEFAULT_EXPLORE_FILTERS, sort: 'pay_hourly' } as const;
    expect(filtersForVisitor(paid, true)).toEqual(paid);
  });

  it('seats known to be open are a filter: counted, and a grid of offices alone', () => {
    const open = { ...DEFAULT_EXPLORE_FILTERS, openSeat: true };
    expect(activeFilterCount(open)).toBe(1);
    expect(listsOfficesOnly(open)).toBe(true);
    expect(gridSourceOf(open)).toBe('offices');
    const votes = { ...open, voteWithin: 180 } as const;
    expect(activeFilterCount(votes)).toBe(2);
    expect(gridSourceOf({ ...votes, openSeat: false })).toBe('offices');
  });

  it('a person is named to the sign-up prompt with their photo, or none', () => {
    const [cell] = exploreFixtures.exploreGrid.data.grid.items.filter(
      (each) => each.kind === 'candidate',
    );
    if (cell?.kind !== 'candidate') throw new Error('the fixture has no candidate');
    const { person } = cell.candidacy;
    expect(personSubjectOf(person)).toEqual({
      kind: 'person',
      title: person.name,
      detail: null,
      image: person.photo,
    });
  });
});
