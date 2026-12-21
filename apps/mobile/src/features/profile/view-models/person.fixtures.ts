import { FIXTURE_LIVE_STYLE_URL } from '@/lib/view-models/__fixtures__/district-map';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import type { OfficeRef, PersonDetail } from '@citizenrun/shared';

import {
  FIXTURE_AMES_ID,
  fixtureBlockFlow,
  fixtureItemMenu,
  fixtureReportFlow,
  fixtureShareMenu,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';
import { AVATAR_PHOTO_FIXTURE } from '@/ui/components/__fixtures__/avatar-photo';

import type { PersonReadyData, PersonViewModel } from './person.types';
import { gridCells, pagedOf } from './__fixtures__/profile-parts';
import { showsSolicitingControl } from './soliciting';

// SCR-c-slug's states. Every person, office and place here is invented: Carol Wynn, the County
// Treasurer of Fixture Wren County in the state ZZ, who was its Deputy Treasurer before.

const noop = (): void => undefined;

type Seat = PersonDetail['seats'][number];

/** Carol Wynn's party, which no source dates or names here. */
const DEMOCRATIC_LABEL: PersonDetail['partyLabel'] = {
  kind: 'party',
  key: 'democratic',
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

const TREASURER: OfficeRef = {
  id: '01890000-0000-7000-8000-000000000101',
  slug: 'county-treasurer-wren',
  title: 'County Treasurer',
  state: 'ZZ',
  jurisdictionName: 'Fixture Wren County',
  retiredAt: null,
};

const DEPUTY: OfficeRef = {
  id: '01890000-0000-7000-8000-000000000131',
  slug: 'deputy-treasurer-wren',
  title: 'Deputy Treasurer',
  state: 'ZZ',
  jurisdictionName: 'Fixture Wren County',
  retiredAt: null,
};

const TREASURER_SEAT: Seat = {
  office: TREASURER,
  seatLabel: null,
  since: '2019-01-01',
  until: null,
  termEnd: null,
  current: true,
  partyLabel: DEMOCRATIC_LABEL,
};

const DEPUTY_SEAT: Seat = {
  office: DEPUTY,
  seatLabel: null,
  since: '2015-01-01',
  until: '2018-12-31',
  termEnd: null,
  current: false,
  partyLabel: DEMOCRATIC_LABEL,
};

const CAROL_WYNN: PersonDetail = {
  id: '01890000-0000-7000-8000-000000000111',
  slug: 'carol-wynn',
  name: 'Carol Wynn',
  party: 'democratic',
  partyLabel: DEMOCRATIC_LABEL,
  photo: null,
  photoCredit: null,
  claimed: false,
  rosterOnly: false,
  retiredAt: null,
  photoLicense: null,
  photoSourceUrl: null,
  photoSource: null,
  origin: 'bundle',
  website: 'https://carolwynn.example',
  // The campaign's own pages, the owner and the tools of a claimed profile are not sent yet.
  donateUrl: null,
  volunteerUrl: null,
  pendingLinks: null,
  fieldMeta: {},
  seats: [TREASURER_SEAT, DEPUTY_SEAT],
  candidacies: [],
  campaignLinks: [],
  claimedBy: null,
  followerCount: 0,
  tools: { claims: false, links: false, help: false },
  help: null,
  funding: null,
  record: null,
  positions: null,
  viewer: {
    following: false,
    isOwner: false,
    claimStatus: null,
    photoPending: false,
    pendingClaim: null,
  },
};

/** The ready data of a person, as the builder gives it for a detail and the party rule's answer. */
function dataOf(person: PersonDetail, showParty: boolean): PersonReadyData {
  const links = {
    website: person.website === null ? null : noop,
    donate: person.donateUrl === null ? null : noop,
    volunteer: person.volunteerUrl === null ? null : noop,
  };
  return {
    person,
    showParty,
    onToggleFollow: null,
    links,
    where: null,
    seats: person.seats.map((seat) => ({ seat, officeHref: `/office/${seat.office.slug}` })),
    soliciting: showsSolicitingControl({ links, help: null }),
    record: null,
    funding: null,
    // The posts block is not drawn until its first page answers.
    posts: null,
    share: noop,
    shareMenu: fixtureShareMenu(),
    menu: fixtureItemMenu({ onShare: noop, onReport: noop }),
    report: fixtureReportFlow(),
    block: fixtureBlockFlow(),
    messageHref: null,
    onRefresh: noop,
  };
}

const personReadyData: PersonReadyData = dataOf(CAROL_WYNN, true);

function ready(data: PersonReadyData): PersonViewModel {
  return { status: 'ready', data, refreshing: false, stale: false };
}

const LONG_NAME = 'Carolina Wynn-Abernathy Featherstonehaugh de las Montgomerie';
const LONG_TITLE =
  'Treasurer and Ex Officio Collector of Taxes, Fees and Assessments for the Consolidated Fixture County of Wren, Townships';
const LONG_PLACE = 'Fixture Consolidated County of Wren and the Lower Alder Vale';

const longNameData: PersonReadyData = dataOf(
  {
    ...CAROL_WYNN,
    slug: 'carolina-wynn-abernathy',
    name: LONG_NAME,
    seats: [
      {
        ...TREASURER_SEAT,
        office: { ...TREASURER, title: LONG_TITLE, jurisdictionName: LONG_PLACE },
      },
      { ...DEPUTY_SEAT, office: { ...DEPUTY, jurisdictionName: LONG_PLACE } },
    ],
  },
  true,
);

export const personLoading: PersonViewModel = { status: 'loading' };

export const personError: PersonViewModel = { status: 'error', code: 'internal', onRetry: noop };

export const personOffline: PersonViewModel = { status: 'offline', onRetry: noop };

export const personOfficeholder: PersonViewModel = ready(personReadyData);

export const personStale: PersonViewModel = {
  status: 'ready',
  data: personReadyData,
  refreshing: false,
  stale: true,
};

export const personNotFound: PersonViewModel = {
  status: 'error',
  code: 'not_found',
  onRetry: noop,
};

// A nonpartisan office: the person's party is known and is not shown.
export const personNoPhoto: PersonViewModel = ready(
  dataOf({ ...CAROL_WYNN, website: null }, false),
);

export const personPhotoCredit: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      photo: {
        kind: 'image',
        key: AVATAR_PHOTO_FIXTURE.key,
        url: AVATAR_PHOTO_FIXTURE.url,
        width: 160,
        height: 160,
        blurhash: null,
        thumb: null,
        poster: null,
        durationMs: null,
      },
      photoCredit: 'Fixture Photographer',
      photoLicense: 'CC-BY-4.0',
      photoSourceUrl: 'https://commons.example/carol',
      photoSource: 'public_record',
    },
    true,
  ),
);

export const personFromFilings: PersonViewModel = ready(
  dataOf({ ...CAROL_WYNN, origin: 'filing' }, true),
);

// No longer listed: the seat ended the day before, so the person holds no office now.
export const personRetired: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      retiredAt: '2026-10-01T00:00:00.000Z',
      seats: [{ ...TREASURER_SEAT, until: '2026-09-30', current: false }, DEPUTY_SEAT],
    },
    false,
  ),
);

export const personAllUnknown: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      party: null,
      photo: null,
      photoCredit: null,
      photoLicense: null,
      website: null,
      origin: null,
      seats: [{ ...TREASURER_SEAT, since: null }],
    },
    false,
  ),
);

export const personLongName: PersonViewModel = ready(longNameData);

// The same page as personLongName; its capture draws the text 30% larger.
export const personTextScale: PersonViewModel = ready(longNameData);

// Six posts by an invented account that tag Carol Wynn.
export const personPosts: PersonViewModel = ready({
  ...personReadyData,
  posts: pagedOf(gridCells(fixtureUser(), 6, { idBase: 300 })),
});

export const personNoPosts: PersonViewModel = ready({ ...personReadyData, posts: pagedOf([]) });

export const personReportSheet: PersonViewModel = ready({
  ...personReadyData,
  report: fixtureReportFlow({ target: { type: 'person', id: CAROL_WYNN.id } }),
});

export const personShareMenu: PersonViewModel = ready({
  ...personReadyData,
  shareMenu: fixtureShareMenu({ open: true, items: ['shareLink', 'copyLink'] }),
});

// The Message slot of the actions, which a claimed profile fills; no live page reaches it yet.
export const personMessage: PersonViewModel = ready({
  ...personReadyData,
  messageHref: `/messages/to-${FIXTURE_AMES_ID}`,
});

const seatMap: DistrictMapModel = {
  district: {
    id: '01890000-0000-7000-8000-000000000101',
    tileId: 101,
    level: 'county',
    name: 'Fixture Wren County',
    geometryQuality: 'exact',
  },
  outline: {
    svg: 'M180 0 L720 40 L1000 260 L930 690 L640 1000 L210 930 L0 560 L60 190 Z',
    bbox: [-8800000, 4200000, -8780000, 4220000],
  },
  style: { styleUrl: FIXTURE_LIVE_STYLE_URL, styleUrlDark: FIXTURE_LIVE_STYLE_URL, sources: [] },
  onOpen: noop,
};
export const personSeatMap = ready({
  ...personReadyData,
  where: { status: 'ready', map: seatMap, officeTitle: TREASURER.title },
});
export const personSeatMapLoading = ready({ ...personReadyData, where: { status: 'loading' } });
export const personSeatMapApproximate = ready({
  ...personReadyData,
  where: {
    status: 'ready',
    map: { ...seatMap, district: { ...seatMap.district, geometryQuality: 'county_approx' } },
    officeTitle: TREASURER.title,
  },
});
export const personNoCurrentSeat = ready(dataOf({ ...CAROL_WYNN, seats: [DEPUTY_SEAT] }, false));
