import type { FlagState, OfficeSummary, PersonSummary } from '@citizenrun/shared';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import type {
  ChosenTag,
  CreateFailure,
  CreateMediaItem,
  CreateViewModel,
  TagResult,
} from './create.types';

// SCR-create's states. The pictures and the clip are the synthetic test patterns in the web app's
// public folder; every office, account and caption is invented.

const OPEN: FlagState = { enabled: true, message: null };

const PHOTO_FILES = [
  { name: 'photo-4x5', width: 1080, height: 1350 },
  { name: 'photo-1x1', width: 1080, height: 1080 },
  { name: 'photo-16x9', width: 1280, height: 720 },
  { name: 'photo-9x16', width: 720, height: 1280 },
] as const;

function photo(index: number): CreateMediaItem {
  const file = PHOTO_FILES[index % PHOTO_FILES.length] ?? PHOTO_FILES[0];
  return {
    id: `media-${String(index + 1)}`,
    kind: 'photo',
    previewUri: `/dev-fixtures/${file.name}.jpg`,
    width: file.width,
    height: file.height,
    durationMs: null,
    crop: null,
  };
}

const CLIP: CreateMediaItem = {
  id: 'media-1',
  kind: 'video',
  previewUri: '/dev-fixtures/clip-9x16.webm',
  width: 720,
  height: 1280,
  durationMs: 4000,
  crop: null,
};

const ONE_PHOTO = [photo(0)];
const THREE_PHOTOS = [photo(0), photo(1), photo(2)];
const FOUR_PHOTOS = [photo(0), photo(1), photo(2), photo(3)];

/** A caption of 140 characters. */
const CAPTION_140 =
  'A fixture caption for the create screen. It reads like a short note about a town meeting and stops at one hundred forty characters in total.';

const COUNCIL = fixtureOfficeSummary({
  id: '01890000-0000-7000-8000-000000000911',
  slug: 'zz-fixture-city-city-council-ward-3',
  title: 'City Council, Ward 3',
});
const TREASURER = fixtureOfficeSummary();
const BELL = fixtureUser({
  id: '01890000-0000-7000-8000-000000000702',
  handle: 'test_bell',
  name: 'Bell Fixture',
  avatar: null,
});
const DIAZ = fixtureUser({
  id: '01890000-0000-7000-8000-000000000704',
  handle: 'test_diaz',
  name: 'Diaz Fixture',
  avatar: null,
});

const RESULTS: readonly TagResult[] = [
  { kind: 'office', office: TREASURER },
  { kind: 'office', office: COUNCIL },
  { kind: 'user', user: BELL },
  { kind: 'user', user: DIAZ },
];

// Two filed candidates, invented and the same as the office page's, defined again here since
// fixture files are not shared across features.
function candidate(id: string, name: string, claimed: boolean): PersonSummary {
  return {
    id,
    slug: name.toLowerCase().replaceAll(' ', '-'),
    name,
    party: null,
    partyLabel: {
      kind: 'unknown',
      key: null,
      name: null,
      lines: [],
      sourceUrl: null,
      asOf: null,
      stale: false,
      conflict: false,
    },
    photo: null,
    photoCredit: null,
    claimed,
    rosterOnly: false,
    retiredAt: null,
    viewer: { following: false },
  };
}

const LEE = candidate('01890000-0000-7000-8000-000000000921', 'Fixture Candidate Lee', true);
const ORTIZ = candidate('01890000-0000-7000-8000-000000000922', 'Fixture Candidate Ortiz', false);

/** One office, the two people, one account: the picker's order. */
const PEOPLE_RESULTS: readonly TagResult[] = [
  { kind: 'office', office: TREASURER },
  { kind: 'person', person: LEE },
  { kind: 'person', person: ORTIZ },
  { kind: 'user', user: BELL },
];

const THREE_TAGS: readonly ChosenTag[] = [
  { id: TREASURER.id, kind: 'office', label: TREASURER.title },
  { id: COUNCIL.id, kind: 'office', label: COUNCIL.title },
  { id: BELL.id, kind: 'user', label: '@test_bell' },
];

const FIVE_TAGS: readonly ChosenTag[] = [
  ...THREE_TAGS,
  { id: DIAZ.id, kind: 'user', label: '@test_diaz' },
  { id: '01890000-0000-7000-8000-000000000912', kind: 'office', label: 'School Board, Seat 4' },
];

function create(overrides: Partial<CreateViewModel> = {}): CreateViewModel {
  return {
    stage: 'pick',
    presentation: 'screen',
    capabilities: { capture: true, drop: false },
    dragging: false,
    picking: false,
    media: [],
    ratio: 'portrait',
    draftCaption: '',
    tags: [],
    tagPicker: { status: 'idle', results: [], onQueryChange: noop, onToggle: noop },
    failure: null,
    preparing: false,
    confirmDiscard: false,
    uploadBusy: false,
    flags: { postingOpen: OPEN, uploadsOpen: OPEN, webVideoOpen: OPEN },
    onChoose: noop,
    onCapture: noop,
    onRatioChange: noop,
    onCropChange: noop,
    onRemoveMedia: noop,
    onNext: noop,
    onCaptionChange: noop,
    onPost: noop,
    onBack: noop,
    onDiscard: noop,
    onKeepEditing: noop,
    onAddMore: null,
    onOpenSettings: noop,
    ...overrides,
  };
}

function crop(
  media: readonly CreateMediaItem[],
  overrides: Partial<CreateViewModel> = {},
): CreateViewModel {
  return create({ stage: 'crop', media, onAddMore: media.length < 10 ? noop : null, ...overrides });
}

function details(overrides: Partial<CreateViewModel> = {}): CreateViewModel {
  return create({ stage: 'details', media: THREE_PHOTOS, draftCaption: CAPTION_140, ...overrides });
}

function failed(failure: CreateFailure, base: CreateViewModel): CreateViewModel {
  return { ...base, failure };
}

export const createPick = create() satisfies CreateViewModel;

export const createPickDialog = create({
  presentation: 'dialog',
  capabilities: { capture: false, drop: true },
}) satisfies CreateViewModel;

export const createPickDragging = create({
  presentation: 'dialog',
  capabilities: { capture: false, drop: true },
  dragging: true,
}) satisfies CreateViewModel;

export const createPicking = create({ picking: true }) satisfies CreateViewModel;

export const createCropOne = crop(ONE_PHOTO) satisfies CreateViewModel;

export const createCropMany = crop(FOUR_PHOTOS) satisfies CreateViewModel;

export const createCropPreparing = crop(FOUR_PHOTOS, { preparing: true }) satisfies CreateViewModel;

export const createDetails = details() satisfies CreateViewModel;

export const createDetailsVideo = details({
  media: [CLIP],
  draftCaption: '',
}) satisfies CreateViewModel;

export const createDetailsTags = details({ tags: THREE_TAGS }) satisfies CreateViewModel;

export const createTagPicker = details({
  tagPicker: { status: 'ready', results: RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies CreateViewModel;

export const createTagPickerPeople = details({
  tagPicker: { status: 'ready', results: PEOPLE_RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies CreateViewModel;

export const createTagPickerPersonChosen = details({
  tags: [{ id: LEE.id, kind: 'person', label: LEE.name }],
  tagPicker: { status: 'ready', results: PEOPLE_RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies CreateViewModel;

export const createTagPickerLoading = details({
  tagPicker: { status: 'loading', results: [], onQueryChange: noop, onToggle: noop },
}) satisfies CreateViewModel;

export const createTagPickerEmpty = details({
  tagPicker: { status: 'empty', results: [], onQueryChange: noop, onToggle: noop },
}) satisfies CreateViewModel;

export const createTagLimit = details({
  tags: FIVE_TAGS,
  tagPicker: { status: 'ready', results: RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies CreateViewModel;

/** An office's facts when no source gives any of them. */
const UNKNOWN_FACTS = {
  completeness: null,
  partisan: null,
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
  paySort: { cents: null, basis: null },
  hoursPerWeek: null,
  fitsDayJob: null,
  fullTime: null,
  filingFeeCents: null,
  ease: null,
  easeConfidence: null,
  impact: null,
  opportunity: null,
  overall: null,
  nextElection: null,
  filingDeadline: null,
  filingStatus: 'dates_not_known',
  headlineIssueId: null,
  issues: [],
  openSeat: null,
  lastResult: null,
  fieldMeta: {},
} satisfies Partial<OfficeSummary>;

// The picker's rows for offices nobody has any fact of.
export const createAllUnknown = details({
  tagPicker: {
    status: 'ready',
    results: PEOPLE_RESULTS.map((result) =>
      result.kind === 'office'
        ? { ...result, office: { ...result.office, ...UNKNOWN_FACTS } }
        : result,
    ),
    onQueryChange: noop,
    onToggle: noop,
  },
}) satisfies CreateViewModel;

/** The office with its name, its places and its known pay at their longest. */
function longOffice(office: OfficeSummary): OfficeSummary {
  return {
    ...office,
    title: LONG_TEXT.officeTitle,
    jurisdiction: { ...office.jurisdiction, name: LONG_TEXT.placeName },
    district: { ...office.district, name: LONG_TEXT.placeName },
    payAnnualCents: LONG_NUMBERS.moneyCents,
    payAmountCents: LONG_NUMBERS.moneyCents,
  };
}

const LONG_RESULTS: readonly TagResult[] = PEOPLE_RESULTS.map((result) => {
  switch (result.kind) {
    case 'office':
      return { kind: 'office', office: longOffice(result.office) };
    case 'person':
      return { kind: 'person', person: { ...result.person, name: LONG_TEXT.personName } };
    case 'user':
      return {
        kind: 'user',
        user: { ...result.user, name: LONG_TEXT.personName, handle: LONG_TEXT.handle },
      };
  }
});

const LONG_TAGS: readonly ChosenTag[] = [
  { id: TREASURER.id, kind: 'office', label: LONG_TEXT.officeTitle },
  { id: LEE.id, kind: 'person', label: LONG_TEXT.personName },
  { id: BELL.id, kind: 'user', label: `@${LONG_TEXT.handle}` },
];

// The picker, where the names are drawn, over the details stage with a long caption.
export const createLongText = details({
  draftCaption: LONG_TEXT.caption,
  tags: LONG_TAGS,
  tagPicker: { status: 'ready', results: LONG_RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies CreateViewModel;

// The same post with the picker closed: the caption in its field.
export const createDetailsLongCaption = details({
  draftCaption: LONG_TEXT.caption,
  tags: LONG_TAGS,
}) satisfies CreateViewModel;

// The switch's message is fixture text.
export const createPaused = create({
  flags: {
    postingOpen: { enabled: false, message: 'Posting is paused for maintenance.' },
    uploadsOpen: OPEN,
    webVideoOpen: OPEN,
  },
}) satisfies CreateViewModel;

export const createWebVideoPaused = create({
  presentation: 'dialog',
  capabilities: { capture: false, drop: true },
  flags: { postingOpen: OPEN, uploadsOpen: OPEN, webVideoOpen: { enabled: false, message: null } },
  failure: 'web_video_paused',
}) satisfies CreateViewModel;

export const createUploadBusy = details({ uploadBusy: true }) satisfies CreateViewModel;

export const createDiscard = crop(FOUR_PHOTOS, { confirmDiscard: true }) satisfies CreateViewModel;

export const createDialogDetails = details({
  presentation: 'dialog',
  capabilities: { capture: false, drop: true },
}) satisfies CreateViewModel;

export const createFailedTooManyPhotos = failed(
  'too_many_photos',
  crop(
    [...FOUR_PHOTOS, ...FOUR_PHOTOS, photo(0), photo(1)].map((item, index) => ({
      ...item,
      id: `media-${String(index + 1)}`,
    })),
  ),
) satisfies CreateViewModel;

export const createFailedPhotosOrVideo = failed(
  'photos_or_video',
  create(),
) satisfies CreateViewModel;

export const createFailedPhotosBlocked = failed(
  'photos_blocked',
  create(),
) satisfies CreateViewModel;

export const createFailedCameraDenied = failed('camera_denied', create()) satisfies CreateViewModel;

export const createFailedCameraBlocked = failed(
  'camera_blocked',
  create(),
) satisfies CreateViewModel;

export const createFailedUnsupportedFormat = failed(
  'unsupported_format',
  crop(THREE_PHOTOS),
) satisfies CreateViewModel;

export const createFailedPhotoTooLarge = failed(
  'photo_too_large',
  crop(THREE_PHOTOS),
) satisfies CreateViewModel;

export const createFailedVideoTooLong = failed(
  'video_too_long',
  create(),
) satisfies CreateViewModel;

export const createFailedPrepareFailed = failed(
  'prepare_failed',
  crop(THREE_PHOTOS),
) satisfies CreateViewModel;

export const createFailedLinksNotAllowed = failed(
  'links_not_allowed',
  details(),
) satisfies CreateViewModel;

export const createFailedAccountSuspended = failed(
  'account_suspended',
  create(),
) satisfies CreateViewModel;
