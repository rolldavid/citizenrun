import { FIXTURE_LIVE_STYLE_URL } from '@/lib/view-models/__fixtures__/district-map';
import { personDepthOf } from '@/lib/view-models/depth';
import { factLinesOf, personRoleLines } from '@/lib/view-models/over-time';
import type { SeatOfficeFacts } from '@/lib/view-models/depth';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import { positionsOf, supportLinksOf } from '@/lib/view-models/win';
import type { ViewerIssue } from '@/lib/view-models/win.types';
import type {
  PersonCandidacyView,
  FieldMeta,
  OfficeRef,
  PersonDetail,
  UserSummary,
} from '@citizenrun/shared';

import {
  fixtureCampaignLinks,
  fixturePositionModel,
  fixturePositionTemplate,
} from '@/lib/view-models/__fixtures__/civic';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import {
  FIXTURE_AMES_ID,
  fixtureBlockFlow,
  fixtureItemMenu,
  fixtureReportFlow,
  fixtureShareMenu,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';
import { AVATAR_PHOTO_FIXTURE } from '@/ui/components/__fixtures__/avatar-photo';
import { FIXTURE_PHOTO_4X5 } from '@/ui/components/__fixtures__/media';

import type { PublicPageChrome } from '@/features/nudges';

import type { PersonClaim, PersonOwner, PersonReadyData, PersonViewModel } from './person.types';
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
  jurisdictionKind: 'county',
  seatLabel: null,
  since: '2019-01-01',
  until: null,
  termEnd: null,
  timezone: 'America/Chicago',
  termEndedOn: null,
  governmentEndedOn: null,
  fieldMeta: {},
  nameProof: null,
  roles: [],
  current: true,
  partyLabel: DEMOCRATIC_LABEL,
};

const DEPUTY_SEAT: Seat = {
  office: DEPUTY,
  jurisdictionKind: 'county',
  seatLabel: null,
  since: '2015-01-01',
  until: '2018-12-31',
  termEnd: null,
  timezone: 'America/Chicago',
  termEndedOn: null,
  governmentEndedOn: null,
  fieldMeta: {},
  nameProof: null,
  roles: [],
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
  nameAsFiled: null,
  photoLicense: null,
  photoSourceUrl: null,
  profilePhoto: null,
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
  facts: [],
  claimedBy: null,
  followerCount: 0,
  tools: { claims: false, links: false, help: false },
  help: null,
  funding: null,
  record: null,
  positions: null,
  trackRecord: {
    votes: { status: 'not_known', bodies: [] },
    funding: { status: 'not_known', period: null },
  },
  viewer: {
    following: false,
    isOwner: false,
    claimStatus: null,
    photoPending: false,
    pendingClaim: null,
  },
};

/** The viewer of the fixtures: property taxes starred, then housing costs and tax breaks. */
const FIXTURE_VIEWER_ISSUES: readonly ViewerIssue[] = [
  { issueId: 'rent-housing', starred: false },
  { issueId: 'property-taxes', starred: true },
  { issueId: 'corporate-subsidies', starred: false },
];

/** The ready data of a person, as the builder gives it for a detail and the party rule's answer. */
function dataOf(person: PersonDetail, showParty: boolean): PersonReadyData {
  const links = {
    website: person.website === null ? null : noop,
    donate: person.donateUrl === null ? null : noop,
    volunteer: person.volunteerUrl === null ? null : noop,
  };
  return {
    person,
    depth: personDepthOf(person),
    showParty,
    onToggleFollow: null,
    links,
    claimedProfile: null,
    claim: null,
    help: null,
    owner: null,
    where: null,
    seatPending: false,
    seats: person.seats.map((seat) => ({ seat, officeHref: `/office/${seat.office.slug}` })),
    roles: personRoleLines(person),
    facts: factLinesOf(person.facts),
    soliciting: showsSolicitingControl({ links, help: null }),
    record: null,
    funding: null,
    positions: positionsOf(person.positions, FIXTURE_VIEWER_ISSUES),
    support: supportLinksOf(person),
    // No post tags the person, as with most officials: the page opens on its first tab with something.
    posts: pagedOf([]),
    onRetryPosts: null,
    share: noop,
    shareMenu: fixtureShareMenu(),
    menu: fixtureItemMenu({ onShare: noop, onReport: noop }),
    report: fixtureReportFlow(),
    block: fixtureBlockFlow(),
    messageHref: null,
    onAskToMessage: null,
    publicPage: null,
    onRefresh: noop,
  };
}

const personReadyData: PersonReadyData = dataOf(CAROL_WYNN, true);

/** A ready state whose depth facts are its own person's, with the current seat's office when given. */
function ready(data: PersonReadyData, seatOffice: SeatOfficeFacts | null = null): PersonViewModel {
  return {
    status: 'ready',
    data: {
      ...data,
      depth: personDepthOf(data.person, seatOffice),
      // The positions and campaign links are always those of the fixture's own person.
      positions: positionsOf(data.person.positions, FIXTURE_VIEWER_ISSUES),
      support: supportLinksOf(data.person),
    },
    refreshing: false,
    stale: false,
  };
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

const FIXTURE_PHOTO: NonNullable<PersonDetail['photo']> = {
  kind: 'image',
  key: AVATAR_PHOTO_FIXTURE.key,
  url: AVATAR_PHOTO_FIXTURE.url,
  width: 160,
  height: 160,
  blurhash: null,
  thumb: null,
  poster: null,
  durationMs: null,
};

export const personPhotoCredit: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      photo: FIXTURE_PHOTO,
      photoCredit: 'Fixture Photographer',
      photoLicense: 'CC-BY-4.0',
      photoSourceUrl: 'https://commons.example/carol',
      photoSource: 'public_record',
    },
    true,
  ),
);

/** A share-alike photo: the initials in the header, and the whole photo under it (D-1111). */
export const personWholePhoto: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      profilePhoto: {
        media: {
          ...FIXTURE_PHOTO,
          key: FIXTURE_PHOTO_4X5.key,
          url: FIXTURE_PHOTO_4X5.url,
          width: 320,
          height: 400,
        },
        credit: 'Fixture Photographer',
        licenseId: 'CC-BY-SA-4.0',
        licenseName: 'CC BY-SA 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
        sourceUrl: 'https://commons.example/carol-whole',
      },
    },
    true,
  ),
);

export const personFromFilings: PersonViewModel = ready(
  dataOf({ ...CAROL_WYNN, nameAsFiled: 'WYNN, CAROL', origin: 'filing' }, true),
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

// personOfficeholder with every name, place, link and count at its longest.
export const personLongText: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      name: LONG_TEXT.personName,
      website: LONG_TEXT.url,
      followerCount: LONG_NUMBERS.count,
      seats: CAROL_WYNN.seats.map((seat) => ({
        ...seat,
        office: {
          ...seat.office,
          title: LONG_TEXT.officeTitle,
          jurisdictionName: LONG_TEXT.placeName,
        },
      })),
    },
    true,
  ),
);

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
  state: 'ZZ',
  officeTypeId: 'county-treasurer',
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
// The proofs of the ended seat and of the depth states below.
const DEPTH_CHECKED_AT = '2026-11-09T15:00:00.000Z';
const DEPTH_ROSTER = 'https://wrencounty.example/officials/roster';

const ENDED_SEAT: Seat = {
  ...TREASURER_SEAT,
  termEnd: '2026-11-01',
  termEndedOn: '2026-10-31',
  fieldMeta: {
    termEndedOn: depthProof(
      'https://wrencounty.example/charter',
      'The term of the Treasurer runs through October 31, 2026.',
    ),
  },
};
/** The current seat's term is over and no successor is on file. */
export const personTermEnded = ready(
  dataOf({ ...CAROL_WYNN, seats: [ENDED_SEAT, DEPUTY_SEAT] }, true),
);
const NAME_READ = {
  sourceUrl: DEPTH_ROSTER,
  confidence: 'high' as const,
  checkedAt: '2026-11-10T09:00:00.000Z',
  stale: false,
  derivedRule: null,
  cadence: null,
  sourceWithheld: false,
  disputed: false,
  statedOn: null,
  statedBy: null,
};
/** The name of the seat's holder was read on the office's current day. */
export const personNameChecked = ready(
  dataOf(
    { ...CAROL_WYNN, seats: [{ ...TREASURER_SEAT, nameProof: NAME_READ }, DEPUTY_SEAT] },
    true,
  ),
);
/** Another source names somebody else as the holder. */
export const personNameDisputed = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [
        { ...TREASURER_SEAT, nameProof: { ...NAME_READ, confidence: 'medium', disputed: true } },
        DEPUTY_SEAT,
      ],
    },
    true,
  ),
);
/** The name was read longer ago than its target. */
export const personNameAged = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [
        {
          ...TREASURER_SEAT,
          nameProof: { ...NAME_READ, checkedAt: '2026-10-12T09:00:00.000Z', stale: true },
        },
        DEPUTY_SEAT,
      ],
    },
    true,
  ),
);
/** The name was worked out from who won the last election. */
export const personNameResult = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [
        {
          ...TREASURER_SEAT,
          nameProof: {
            ...NAME_READ,
            sourceUrl: 'https://results.example.test/fixture-wren-2022',
            confidence: 'low',
            derivedRule: 'result_winner',
          },
        },
        DEPUTY_SEAT,
      ],
    },
    true,
  ),
);
/** The same seat once the days it is shown for are over: who holds it is not known. */
export const personSeatNotKnown = ready(
  dataOf({ ...CAROL_WYNN, seats: [{ ...ENDED_SEAT, current: false }, DEPUTY_SEAT] }, false),
);
/** The seat closed with its government, on the day it ended (D-1111). */
export const personGovernmentEnded = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [
        {
          ...TREASURER_SEAT,
          current: false,
          until: '2026-06-30',
          governmentEndedOn: '2026-06-30',
          fieldMeta: {
            governmentEndedOn: depthProof(
              'https://www.wrentown.example/merger-act',
              'The village shall cease to exist after June 30, 2026.',
            ),
          },
        },
        DEPUTY_SEAT,
      ],
    },
    false,
  ),
);
export const personNoCurrentSeat = ready(dataOf({ ...CAROL_WYNN, seats: [DEPUTY_SEAT] }, false));

// The candidate states. Carol Wynn stands again for her seat and her profile is unclaimed; Dana
// Okafor (test_dana) claimed hers. Every person, office, place, address and code is invented.

const UNKNOWN_LABEL: PersonDetail['partyLabel'] = {
  kind: 'unknown',
  key: null,
  name: null,
  lines: [],
  sourceUrl: null,
  asOf: null,
  stale: false,
  conflict: false,
};

const COUNCIL: OfficeRef = {
  id: '01890000-0000-7000-8000-000000000201',
  slug: 'city-council-alder',
  title: 'City Council Member',
  state: 'ZZ',
  jurisdictionName: 'Fixture Alder City',
  retiredAt: null,
};

const MAYOR: OfficeRef = {
  id: '01890000-0000-7000-8000-000000000202',
  slug: 'mayor-alder',
  title: 'Mayor',
  state: 'ZZ',
  jurisdictionName: 'Fixture Alder City',
  retiredAt: null,
};

const COMMISSIONER: OfficeRef = {
  id: '01890000-0000-7000-8000-000000000203',
  slug: 'county-commissioner-wren',
  title: 'County Commissioner',
  state: 'ZZ',
  jurisdictionName: 'Fixture Wren County',
  retiredAt: null,
};

type Candidacy = PersonCandidacyView;

const ELECTION_IDS: Readonly<Record<string, string>> = {
  '2027-11-02': '01890000-0000-7000-8000-000000000401',
  '2022-11-08': '01890000-0000-7000-8000-000000000402',
};

function summaryOfPerson(person: PersonDetail): Candidacy['person'] {
  return {
    id: person.id,
    slug: person.slug,
    name: person.name,
    party: person.party,
    partyLabel: person.partyLabel,
    photo: person.photo,
    photoCredit: person.photoCredit,
    claimed: person.claimed,
    rosterOnly: person.rosterOnly,
    retiredAt: person.retiredAt,
    viewer: { following: person.viewer.following },
  };
}

function candidacy(input: {
  id: string;
  person: PersonDetail;
  office: OfficeRef;
  electionDate: string;
  electionKind: Candidacy['electionKind'];
  history: Candidacy['statusHistory'];
  sourceUrl: string | null;
  resultOnFile?: boolean;
}): Candidacy {
  const last = input.history[input.history.length - 1];
  const filed = input.history.find((step) => step.status === 'filed');
  return {
    id: input.id,
    person: summaryOfPerson(input.person),
    office: input.office,
    electionId: ELECTION_IDS[input.electionDate] ?? ELECTION_IDS['2027-11-02'] ?? input.id,
    electionDate: input.electionDate,
    electionKind: input.electionKind,
    electionParty: null,
    party: input.person.party,
    partyLabel: input.person.partyLabel,
    status: last?.status ?? 'filed',
    statusHistory: input.history,
    filedOn: filed?.on ?? null,
    sourceUrl: input.sourceUrl,
    campaignLinks: [],
    resultOnFile: input.resultOnFile ?? false,
  };
}

const CAROL_CANDIDATE: PersonDetail = {
  ...CAROL_WYNN,
  slug: 'carol-wynn',
  origin: 'filing',
  website: null,
  tools: { claims: true, links: false, help: false },
};

const CAROL_FILED = candidacy({
  id: '01890000-0000-7000-8000-000000000301',
  person: CAROL_CANDIDATE,
  office: TREASURER,
  electionDate: '2027-11-02',
  electionKind: 'general',
  history: [{ status: 'filed', on: '2027-03-03', dayKnown: true, sourceUrl: null }],
  sourceUrl: 'https://example.test/filings/wynn',
});

const CAROL_UNCLAIMED: PersonDetail = { ...CAROL_CANDIDATE, candidacies: [CAROL_FILED] };

const CLAIM_BASE: PersonClaim = {
  status: 'none',
  dialog: 'closed',
  website: '',
  pending: null,
  sending: false,
  errorCode: null,
  fieldError: null,
  onOpen: noop,
  onClaim: noop,
  onClose: noop,
};

const PENDING_CLAIM = {
  code: 'K7QM-2XRP',
  senderEmail: 'press@fixture-campaign.example.test',
  sendTo: 'claims@example.test',
};

const unclaimedData: PersonReadyData = {
  ...dataOf(CAROL_UNCLAIMED, true),
  onToggleFollow: noop,
  claim: CLAIM_BASE,
};

function unclaimedWith(claim: Partial<PersonClaim>, person?: PersonDetail): PersonViewModel {
  return ready({
    ...unclaimedData,
    ...(person === undefined ? {} : { person }),
    claim: { ...CLAIM_BASE, ...claim },
  });
}

const DANA_ID = '01890000-0000-7000-8000-000000000211';
const DANA_USER_ID = '01890000-0000-7000-8000-000000000212';

const DANA_OWNER: UserSummary = {
  id: DANA_USER_ID,
  handle: 'test_dana',
  name: 'Dana Okafor',
  avatar: FIXTURE_PHOTO,
  claimedPerson: { id: DANA_ID, slug: 'dana-okafor' },
  viewer: { following: false },
};

const DANA_BASE: PersonDetail = {
  id: DANA_ID,
  slug: 'dana-okafor',
  name: 'Dana Okafor',
  party: null,
  partyLabel: UNKNOWN_LABEL,
  photo: FIXTURE_PHOTO,
  photoCredit: null,
  claimed: true,
  rosterOnly: false,
  retiredAt: null,
  nameAsFiled: null,
  photoLicense: null,
  photoSourceUrl: null,
  profilePhoto: null,
  photoSource: 'owner',
  origin: 'filing',
  website: 'https://example.test/okafor',
  donateUrl: 'https://example.test/okafor/donate',
  volunteerUrl: 'https://example.test/okafor/volunteer',
  pendingLinks: null,
  fieldMeta: {},
  seats: [
    {
      office: COUNCIL,
      jurisdictionKind: 'city',
      seatLabel: null,
      since: '2024-01-01',
      until: null,
      termEnd: '2027-12-31',
      timezone: 'America/New_York',
      termEndedOn: null,
      governmentEndedOn: null,
      fieldMeta: {},
      nameProof: null,
      roles: [],
      current: true,
      partyLabel: UNKNOWN_LABEL,
    },
  ],
  candidacies: [],
  campaignLinks: [],
  facts: [],
  record: null,
  funding: null,
  positions: null,
  trackRecord: {
    votes: { status: 'not_known', bodies: [] },
    funding: { status: 'not_known', period: null },
  },
  claimedBy: DANA_OWNER,
  followerCount: 31,
  tools: { claims: false, links: true, help: true },
  help: { available: true, offered: false },
  viewer: {
    following: false,
    isOwner: false,
    claimStatus: null,
    photoPending: false,
    pendingClaim: null,
  },
};

const DANA: PersonDetail = {
  ...DANA_BASE,
  candidacies: [
    candidacy({
      id: '01890000-0000-7000-8000-000000000311',
      person: DANA_BASE,
      office: MAYOR,
      electionDate: '2027-11-02',
      electionKind: 'general',
      history: [
        { status: 'filed', on: '2027-03-10', dayKnown: true, sourceUrl: null },
        { status: 'qualified', on: '2027-04-02', dayKnown: false, sourceUrl: null },
      ],
      sourceUrl: 'https://example.test/filings/okafor-2027',
    }),
    candidacy({
      id: '01890000-0000-7000-8000-000000000312',
      person: DANA_BASE,
      office: COMMISSIONER,
      electionDate: '2022-11-08',
      electionKind: 'general',
      history: [
        { status: 'filed', on: '2022-03-14', dayKnown: true, sourceUrl: null },
        { status: 'lost', on: '2022-11-08', dayKnown: true, sourceUrl: null },
      ],
      sourceUrl: null,
      resultOnFile: true,
    }),
  ],
};

const claimedData: PersonReadyData = {
  ...dataOf(DANA, false),
  claimedProfile: {
    bio: 'Fixture bio for a claimed candidate.',
    link: 'https://example.test/dana',
    linkDomain: 'example.test',
  },
  onToggleFollow: noop,
  help: { offered: false, sending: false, errorCode: null, onToggle: noop },
  soliciting: true,
  messageHref: `/messages/to-${DANA_USER_ID}`,
};

const OWNER_BASE: PersonOwner = {
  photoPending: false,
  photoUpload: { status: 'idle' },
  linksSaving: false,
  linksError: null,
  editHref: '/settings/profile',
  onChoosePhoto: noop,
  onSaveLinks: noop,
};

const DANA_OWN: PersonDetail = {
  ...DANA,
  help: null,
  viewer: { ...DANA.viewer, isOwner: true },
};

const ownData: PersonReadyData = {
  ...claimedData,
  person: DANA_OWN,
  help: null,
  claim: null,
  onToggleFollow: null,
  messageHref: null,
  soliciting: false,
  owner: OWNER_BASE,
};

function ownWith(owner: Partial<PersonOwner>, person: PersonDetail = DANA_OWN): PersonViewModel {
  return ready({ ...ownData, person, owner: { ...OWNER_BASE, ...owner } });
}

/** Two offices held at once and one held before, each name read on a site of its own. */
export const personSeveralOffices = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [
        {
          ...TREASURER_SEAT,
          termEnd: '2027-01-04',
          nameProof: NAME_READ,
        },
        {
          ...TREASURER_SEAT,
          office: COUNCIL,
          seatLabel: 'Ward 2',
          since: '2024-01-01',
          termEnd: '2027-12-31',
          nameProof: {
            ...NAME_READ,
            sourceUrl: 'https://alder-city.example.test/council',
            checkedAt: '2026-10-30T09:00:00.000Z',
          },
        },
        DEPUTY_SEAT,
      ],
    },
    true,
  ),
);

/** A first race: no office held now or before, and nothing posted. */
export const personFirstRace: PersonViewModel = ready({
  ...claimedData,
  person: { ...DANA, seats: [], candidacies: DANA.candidacies.slice(0, 1) },
  seats: [],
  posts: pagedOf([]),
});

// Unclaimed, from a filing: Follow and "Claim this profile".
export const personUnclaimed: PersonViewModel = ready(unclaimedData);

/** The public footer of a web visitor with no session; the store records are not known yet. */
const loggedOutChrome = (path: string): PublicPageChrome => ({
  signUpHref: '/sign-in?next=' + encodeURIComponent(path),
  onOpenInApp: () => {},
  qr: {
    open: false,
    matrix: null,
    appStoreUrl: null,
    playStoreUrl: null,
    onOpenStore: () => {},
    onClose: () => {},
  },
  onReady: () => {},
});

// Web, no session: Follow and the claim lead to sign-in, the public footer, a posts page.
export const personLoggedOut: PersonViewModel = ready({
  ...unclaimedData,
  onToggleFollow: noop,
  claim: { ...CLAIM_BASE, status: 'none' },
  help: null,
  messageHref: null,
  posts: pagedOf(gridCells(fixtureUser(), 6, { idBase: 300 })),
  publicPage: loggedOutChrome(`/c/${CAROL_UNCLAIMED.slug}`),
});

// Claimed: the owner's bio and link, the campaign's website, Donate, Volunteer, "I'll help", Message.
export const personClaimed: PersonViewModel = ready(claimedData);

export const personClaimedOffered: PersonViewModel = ready({
  ...claimedData,
  person: {
    ...DANA,
    help: { available: true, offered: true },
    viewer: { ...DANA.viewer, following: true },
  },
  help: { offered: true, sending: false, errorCode: null, onToggle: noop },
});

export const personHelpError: PersonViewModel = ready({
  ...claimedData,
  help: { offered: false, sending: false, errorCode: 'daily_limit_reached', onToggle: noop },
});

// The owner's own view: Edit profile, Edit links and Change photo.
export const personOwn: PersonViewModel = ready(ownData);

export const personOwnPhotoPending: PersonViewModel = ownWith(
  { photoPending: true },
  { ...DANA_OWN, viewer: { ...DANA_OWN.viewer, photoPending: true } },
);

export const personOwnPhotoUploading: PersonViewModel = ownWith({
  photoUpload: { status: 'uploading', sentBytes: 420000, totalBytes: 1000000 },
});

export const personOwnPhotoFailed: PersonViewModel = ownWith({
  photoUpload: { status: 'failed', failure: 'upload_failed' },
});

// The links sheet saving; the earlier proposal waits for its review.
export const personOwnLinksSaving: PersonViewModel = ownWith(
  { linksSaving: true },
  {
    ...DANA_OWN,
    pendingLinks: {
      website: 'https://example.test/okafor',
      donateUrl: 'https://example.test/okafor/give',
      volunteerUrl: 'https://example.test/okafor/volunteer',
      requestedAt: '2027-04-10T15:00:00.000Z',
    },
  },
);

export const personOwnLinksError: PersonViewModel = ownWith({ linksError: 'candidate_tools_off' });

// The claim dialog's form, the website prefilled.
export const personClaimForm: PersonViewModel = unclaimedWith({
  dialog: 'form',
  website: 'https://fixture-campaign.example.test',
});

export const personClaimSending: PersonViewModel = unclaimedWith({
  dialog: 'form',
  website: 'https://fixture-campaign.example.test',
  sending: true,
});

export const personClaimMismatch: PersonViewModel = unclaimedWith({
  dialog: 'form',
  website: 'https://fixture-campaign.example.test',
  errorCode: 'claim_email_domain_mismatch',
  fieldError: 'senderEmail',
});

// The claim dialog's instruction: the sender address, where to write and the code.
export const personClaimSent: PersonViewModel = unclaimedWith({
  status: 'pending',
  dialog: 'sent',
  website: 'https://fixture-campaign.example.test',
  pending: PENDING_CLAIM,
});

export const personClaimError: PersonViewModel = unclaimedWith({
  dialog: 'form',
  website: 'https://fixture-campaign.example.test',
  errorCode: 'account_too_new',
});

export const personClaimPending: PersonViewModel = unclaimedWith(
  { status: 'pending', pending: PENDING_CLAIM },
  {
    ...CAROL_UNCLAIMED,
    viewer: { ...CAROL_UNCLAIMED.viewer, claimStatus: 'pending', pendingClaim: PENDING_CLAIM },
  },
);

export const personClaimRejected: PersonViewModel = unclaimedWith(
  { status: 'rejected' },
  { ...CAROL_UNCLAIMED, viewer: { ...CAROL_UNCLAIMED.viewer, claimStatus: 'rejected' } },
);

// Only a campaign committee is registered: no "filed" wording.
export const personCommitteeOnly: PersonViewModel = unclaimedWith(
  {},
  {
    ...CAROL_CANDIDATE,
    candidacies: [
      candidacy({
        id: '01890000-0000-7000-8000-000000000302',
        person: CAROL_CANDIDATE,
        office: TREASURER,
        electionDate: '2027-11-02',
        electionKind: 'general',
        history: [
          { status: 'committee_registered', on: '2027-02-15', dayKnown: true, sourceUrl: null },
        ],
        sourceUrl: null,
      }),
    ],
  },
);

// A claimed profile in a state whose candidate tools an admin turned off: Follow and Message only.
export const personToolsOff: PersonViewModel = ready({
  ...claimedData,
  person: {
    ...DANA,
    tools: { claims: false, links: false, help: false },
    help: null,
    donateUrl: null,
    volunteerUrl: null,
  },
  links: { ...claimedData.links, donate: null, volunteer: null },
  help: null,
  soliciting: false,
});

// The depth states (D-944): the person's party with its proof, a disagreement, a judge on a
// nonpartisan ballot, a fusion candidate, the seats' term ends, and the President. Every person,
// office and source is invented.

function depthProof(sourceUrl: string, quote: string): FieldMeta {
  return {
    sourceUrl,
    quote,
    confidence: 'high',
    checkedAt: DEPTH_CHECKED_AT,
    ruleCitation: null,
    asOf: DEPTH_CHECKED_AT.slice(0, 10),
    stale: false,
    secondSourceUrl: null,
    conflict: null,
  };
}

/** A party label as the county's roster gives it. */
function rosterLabel(over: Partial<PersonDetail['partyLabel']>): PersonDetail['partyLabel'] {
  return {
    kind: 'party',
    key: null,
    name: null,
    lines: [],
    sourceUrl: DEPTH_ROSTER,
    asOf: DEPTH_CHECKED_AT.slice(0, 10),
    stale: false,
    conflict: false,
    ...over,
  };
}

const DEMOCRATIC_ROSTER = rosterLabel({ key: 'democratic', name: 'Democratic' });
const PARTY_PROOF = depthProof(DEPTH_ROSTER, 'Carol Wynn (Democratic), County Treasurer.');

/** The treasurer's office as the person page reads it: partisan, next elected April 6, 2027. */
const TREASURER_OFFICE: SeatOfficeFacts = {
  partisan: true,
  nextElection: {
    id: '01890000-0000-7000-8000-000000000104',
    electionDate: '2027-04-06',
    kind: 'general',
    party: null,
  },
  nextElectionDetail: null,
};

/** Carol Wynn with her party from the roster, her term ending January 4, 2027. */
const CAROL_PARTY: PersonDetail = {
  ...CAROL_WYNN,
  partyLabel: DEMOCRATIC_ROSTER,
  fieldMeta: { party: PARTY_PROOF },
  seats: [
    { ...TREASURER_SEAT, termEnd: '2027-01-04', partyLabel: DEMOCRATIC_ROSTER },
    { ...DEPUTY_SEAT, partyLabel: DEMOCRATIC_ROSTER },
  ],
};

export const personPartyKnown: PersonViewModel = ready(dataOf(CAROL_PARTY, true), TREASURER_OFFICE);

// A second source lists her as an independent: both are said, neither is chosen.
export const personPartyConflict: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_PARTY,
      partyLabel: { ...DEMOCRATIC_ROSTER, conflict: true },
      fieldMeta: {
        party: {
          ...PARTY_PROOF,
          conflict: [
            {
              value: 'independent',
              sourceUrl: 'https://example.test/fixture-voter-guide',
              checkedAt: DEPTH_CHECKED_AT,
            },
          ],
        },
      },
      seats: CAROL_PARTY.seats.map((seat) => ({
        ...seat,
        partyLabel: { ...DEMOCRATIC_ROSTER, conflict: true },
      })),
    },
    true,
  ),
  TREASURER_OFFICE,
);

const APPEALS_COURT: OfficeRef = {
  id: '01890000-0000-7000-8000-000000000501',
  slug: 'court-of-appeals-district-2-zz',
  title: 'Judge of the Court of Appeals, District 2',
  state: 'ZZ',
  jurisdictionName: 'Fixture State of ZZ',
  retiredAt: null,
};

const NONPARTISAN_SEAT_LABEL = rosterLabel({ kind: 'nonpartisan' });

// A judge chosen on a nonpartisan ballot: the seat says "Nonpartisan".
export const personNonpartisanJudge: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      id: '01890000-0000-7000-8000-000000000502',
      slug: 'elena-vasquez-fixture',
      name: 'Elena Vasquez Fixture',
      party: null,
      partyLabel: rosterLabel({ kind: 'unknown', sourceUrl: null, asOf: null }),
      website: null,
      seats: [
        {
          office: APPEALS_COURT,
          jurisdictionKind: 'state',
          seatLabel: null,
          since: '2014-01-06',
          until: null,
          termEnd: '2029-01-01',
          timezone: 'America/Chicago',
          termEndedOn: null,
          governmentEndedOn: null,
          fieldMeta: {},
          nameProof: null,
          roles: [],
          current: true,
          partyLabel: NONPARTISAN_SEAT_LABEL,
        },
      ],
    },
    false,
  ),
  {
    partisan: false,
    nextElection: {
      id: '01890000-0000-7000-8000-000000000503',
      electionDate: '2028-11-07',
      kind: 'retention',
      party: null,
    },
    nextElectionDetail: null,
  },
);

const FUSION_LABEL = rosterLabel({
  key: 'democratic',
  name: 'Democratic',
  lines: [
    { key: 'democratic', name: 'Democratic' },
    { key: 'working_families', name: 'Working Families' },
  ],
});

// A candidate on two party lines, the main line first.
export const personFusion: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_PARTY,
      partyLabel: FUSION_LABEL,
      seats: CAROL_PARTY.seats.map((seat) => ({ ...seat, partyLabel: FUSION_LABEL })),
    },
    true,
  ),
  TREASURER_OFFICE,
);

// Two seats: the deputy's, ended, and the treasurer's, whose term ends January 4, 2027.
export const personTermEnds: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_PARTY,
      seats: [
        { ...TREASURER_SEAT, termEnd: '2027-01-04', partyLabel: DEMOCRATIC_ROSTER },
        { ...DEPUTY_SEAT, termEnd: '2018-12-31', partyLabel: DEMOCRATIC_ROSTER },
      ],
    },
    true,
  ),
  {
    ...TREASURER_OFFICE,
    nextElectionDetail: {
      id: '01890000-0000-7000-8000-000000000104',
      officeId: TREASURER.id,
      electionDate: '2027-04-06',
      electionDateMeta: depthProof(
        'https://wrencounty.example/elections/calendar',
        'The general election is April 6, 2027.',
      ),
      kind: 'general',
      party: null,
      turnoutClass: 'spring_local',
      filingOpens: null,
      filingDeadline: null,
      petitionDue: null,
      deadlineBasis: null,
      deadlineConflict: null,
      filingStatus: 'dates_not_known',
      tracks: [],
      candidatesCount: 0,
    },
  },
);

const PRESIDENT: OfficeRef = {
  id: '01890000-0000-7000-8000-000000000192',
  slug: 'fixture-president',
  title: 'President',
  state: 'US',
  jurisdictionName: 'Fixture Nation',
  retiredAt: null,
};

const PRESIDENT_LABEL = rosterLabel({
  kind: 'independent',
  sourceUrl: 'https://example.test/fixture-electoral-college',
});

// An invented holder of the nation's office, elected as an independent.
export const personPresident: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      id: '01890000-0000-7000-8000-000000000504',
      slug: 'marisol-ekdahl-fixture',
      name: 'Marisol Ekdahl Fixture',
      party: 'independent',
      partyLabel: PRESIDENT_LABEL,
      website: null,
      seats: [
        {
          office: PRESIDENT,
          jurisdictionKind: 'nation',
          seatLabel: null,
          since: '2025-01-20',
          until: null,
          termEnd: '2029-01-20',
          timezone: 'America/Chicago',
          termEndedOn: null,
          governmentEndedOn: null,
          fieldMeta: {},
          nameProof: null,
          roles: [],
          current: true,
          partyLabel: PRESIDENT_LABEL,
        },
      ],
    },
    true,
  ),
  {
    partisan: true,
    nextElection: {
      id: '01890000-0000-7000-8000-000000000191',
      electionDate: '2028-11-07',
      kind: 'general',
      party: null,
    },
    nextElectionDetail: null,
  },
);

// "On your issues" and the campaign's own links (D-943, D-948). The positions, quotes and pages
// are invented, on example.test.

const CAROL_POSITIONS = [
  fixturePositionModel({
    slug: 'carol-wynn',
    issueId: 'rent-housing',
    topicName: 'Housing costs',
    sentence: 'Voted for each of the 3 fixture resolutions on this issue.',
    quote: 'Fixture words on keeping assessments fair for renters.',
    basis: { votes: 3, bills: 0, statements: 1 },
  }),
  fixturePositionTemplate({
    slug: 'carol-wynn',
    issueId: 'property-taxes',
    topicName: 'Property taxes',
    quote: null,
    basis: { votes: 7, bills: 0, statements: 0 },
  }),
  fixturePositionModel({
    slug: 'carol-wynn',
    issueId: 'corporate-subsidies',
    topicName: 'Tax breaks',
    sentence: 'Voted for both fixture resolutions on this issue.',
    quote: null,
    basis: { votes: 2, bills: 0, statements: 0 },
  }),
];

// One summary by the model and one by the fixed rule; property taxes, starred, first.
export const personPositions: PersonViewModel = ready(
  dataOf({ ...CAROL_WYNN, positions: CAROL_POSITIONS }, true),
);

// The Record section shows and no issue of the viewer's has a vote, bill or statement.
export const personPositionsNone: PersonViewModel = ready(
  dataOf({ ...CAROL_WYNN, positions: [] }, true),
);

// A candidate whose campaign publishes its site and its donation and volunteer pages.
export const personSupportLinks: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_UNCLAIMED,
      campaignLinks: fixtureCampaignLinks('carol-wynn', ['website', 'donate', 'volunteer']),
    },
    true,
  ),
);

const FACTS_PAGE = 'https://wrencounty.example/officials/carol-wynn';
type Fact = PersonDetail['facts'][number];

/** One fact about the person of the fixtures, in the words of a page of the county. */
function fact(kind: Fact['kind'], values: string[], input: Partial<Fact> = {}): Fact {
  return {
    kind,
    values,
    issuer: null,
    year: null,
    statedBy: 'official_page',
    sourceUrl: FACTS_PAGE,
    sourceWithheld: false,
    quote: values.join(', '),
    confidence: 'high',
    checkedAt: '2026-11-09T15:00:00.000Z',
    ...input,
  };
}

const JOB = fact('job', ['Certified public accountant'], { statedBy: 'ballot' });
const EDUCATION = [
  fact('education', ['Master of Public Policy'], {
    issuer: 'Fixture State University',
    year: 2004,
    quote: 'M.P.P., Fixture State University, 2004',
  }),
  fact('education', ['B.A. in economics'], { issuer: 'Wren College', year: 1998 }),
];
const FACTS: Fact[] = [
  JOB,
  ...EDUCATION,
  fact('military_service', ['Captain'], { issuer: 'Fixture Coast Guard Reserve', year: 2001 }),
  fact('public_service', ['Library board', 'Planning commission', 'Fire district'], {
    statedBy: 'person',
  }),
  fact('official_evaluation', ['Meets performance standards'], {
    issuer: 'Fixture Commission on Judicial Performance',
    year: 2024,
  }),
];

type Role = NonNullable<Seat['roles']>[number];
/** One role of the person of the fixtures. */
function role(written: string, input: Partial<Role> = {}): Role {
  return {
    role: 'other',
    roleAsWritten: written,
    chosenBy: null,
    since: null,
    until: null,
    pay: null,
    meta: depthProof('https://wrencounty.example/board/roster', `Carol Wynn, ${written}`),
    ...input,
  };
}
const BOARD_PRESIDENT = role('Board president', {
  role: 'presiding',
  chosenBy: 'the board',
  since: '2026-01',
});

/** A role in the body, and every kind of fact: three lines stand, the rest is one press away. */
export const personFacts: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [{ ...TREASURER_SEAT, roles: [BOARD_PRESIDENT] }, DEPUTY_SEAT],
      facts: FACTS,
    },
    true,
  ),
);

/** The role was read years ago and nobody confirmed it since. */
export const personRoleStale: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [
        {
          ...TREASURER_SEAT,
          roles: [
            {
              ...BOARD_PRESIDENT,
              since: '2023-01',
              meta: {
                ...BOARD_PRESIDENT.meta,
                checkedAt: '2023-02-03T15:00:00.000Z',
                asOf: '2023-02-03',
                confidence: 'low',
                stale: true,
              },
            },
          ],
        },
      ],
      facts: [JOB],
    },
    true,
  ),
);

/** One fact alone. */
export const personFactOne: PersonViewModel = ready(dataOf({ ...CAROL_WYNN, facts: [JOB] }, true));

/** A person of long words: three roles, many jobs, and a source whose address is kept back. */
export const personFactsLong: PersonViewModel = ready(
  dataOf(
    {
      ...CAROL_WYNN,
      seats: [
        {
          ...TREASURER_SEAT,
          roles: [
            BOARD_PRESIDENT,
            role('Chair of the Joint Committee on Water, Sewers and the Lower Alder Reservoir'),
            role('Clerk of the Pension Board'),
          ],
        },
      ],
      facts: [
        fact(
          'job',
          ['Farmer', 'Insurance agent', 'School bus driver', 'Volunteer firefighter', 'Bookkeeper'],
          { statedBy: 'person', sourceUrl: null, sourceWithheld: true, confidence: 'medium' },
        ),
        fact('education', ['Doctor of Philosophy in the History of Land Records and Assessment'], {
          issuer: 'Fixture Consolidated University of Wren and the Lower Alder Vale',
          year: 1988,
        }),
        fact('official_evaluation', ['Recommended for retention'], {
          issuer: null,
          statedBy: 'dataset',
        }),
      ],
    },
    true,
  ),
);
