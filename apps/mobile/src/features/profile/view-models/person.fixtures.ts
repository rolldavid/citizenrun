import { FIXTURE_LIVE_STYLE_URL } from '@/lib/view-models/__fixtures__/district-map';
import type { DistrictMapModel } from '@/lib/view-models/district-map';
import type { CandidacyView, OfficeRef, PersonDetail, UserSummary } from '@citizenrun/shared';

import {
  FIXTURE_AMES_ID,
  fixtureBlockFlow,
  fixtureItemMenu,
  fixtureReportFlow,
  fixtureShareMenu,
  fixtureUser,
} from '@/lib/view-models/__fixtures__/social';
import { AVATAR_PHOTO_FIXTURE } from '@/ui/components/__fixtures__/avatar-photo';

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
    claimedProfile: null,
    claim: null,
    help: null,
    owner: null,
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

type Candidacy = CandidacyView;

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
  history: [{ status: 'filed', on: '2027-03-03', sourceUrl: null }],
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
  photoLicense: null,
  photoSourceUrl: null,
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
      seatLabel: null,
      since: '2024-01-01',
      until: null,
      termEnd: '2027-12-31',
      current: true,
      partyLabel: UNKNOWN_LABEL,
    },
  ],
  candidacies: [],
  campaignLinks: [],
  record: null,
  funding: null,
  positions: null,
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
        { status: 'filed', on: '2027-03-10', sourceUrl: null },
        { status: 'qualified', on: '2027-04-02', sourceUrl: null },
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
        { status: 'filed', on: '2022-03-14', sourceUrl: null },
        { status: 'lost', on: '2022-11-08', sourceUrl: null },
      ],
      sourceUrl: null,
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

// Unclaimed, from a filing: Follow and "Claim this profile".
export const personUnclaimed: PersonViewModel = ready(unclaimedData);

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
        history: [{ status: 'committee_registered', on: '2027-02-15', sourceUrl: null }],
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
