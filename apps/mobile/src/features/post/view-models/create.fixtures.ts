import { LIMITS } from '@citizenrun/shared';
import type { FlagState, OfficeSummary, PersonSummary } from '@citizenrun/shared';
import { isSlideSticker, slideColorsFor, slidePlatesFor } from '@citizenrun/shared/slide';
import type { SlideBackgroundId, SlideBox } from '@citizenrun/shared/slide';

import { fixtureOfficeSummary } from '@/lib/view-models/__fixtures__/civic';
import { noop } from '@/lib/view-models/__fixtures__/common';
import { LONG_NUMBERS, LONG_TEXT } from '@/lib/view-models/__fixtures__/long-text';
import { fixtureUser } from '@/lib/view-models/__fixtures__/social';

import { losesNothing } from './create.machine';
import type {
  ChosenTag,
  CreateFailure,
  CreateMediaItem,
  PostStudio,
  PostStudioViewModel,
  StudioSlide,
  TagResult,
} from './create.types';
import { newStudioBox, slideTextLength } from './slide-draft';
import type { StudioBox } from './slide-draft';
import { roomFor } from './studio.machine';

// SCR-create's states. The pictures and the clip are the synthetic test patterns in the web app's
// public folder; every office, account and caption is invented.

const OPEN: FlagState = { enabled: true, message: null };

const PHOTO_FILES = [
  { name: 'photo-4x5', width: 1080, height: 1350 },
  { name: 'photo-1x1', width: 1080, height: 1080 },
  { name: 'photo-16x9', width: 1280, height: 720 },
  { name: 'photo-9x16', width: 720, height: 1280 },
] as const;

function boxesOf(
  slide: string,
  background: SlideBackgroundId | null,
  boxes: readonly Partial<SlideBox>[],
): readonly StudioBox[] {
  return boxes.map((box, index) =>
    newStudioBox(`${slide}-box-${String(index + 1)}`, background, box),
  );
}

function photo(index: number, boxes: readonly Partial<SlideBox>[] = []): StudioSlide {
  const file = PHOTO_FILES[index % PHOTO_FILES.length] ?? PHOTO_FILES[0];
  const id = `media-${String(index + 1)}`;
  return {
    id,
    kind: 'photo',
    previewUri: `/dev-fixtures/${file.name}.jpg`,
    width: file.width,
    height: file.height,
    crop: null,
    boxes: boxesOf(id, null, boxes),
  };
}

function words(
  index: number,
  background: SlideBackgroundId,
  boxes: readonly Partial<SlideBox>[] = [],
): StudioSlide {
  const id = `media-${String(index + 1)}`;
  return { id, kind: 'text', background, boxes: boxesOf(id, background, boxes) };
}

const CLIP: CreateMediaItem = {
  id: 'media-1',
  kind: 'video',
  previewUri: '/dev-fixtures/clip-9x16.webm',
  width: 720,
  height: 1280,
  durationMs: 42_000,
  crop: null,
};

/** The words of a text slide in four voices. */
const TOWN_HALL: readonly Partial<SlideBox>[] = [
  { text: 'TOWN HALL', font: 'anton', y: 0.33, scale: 2.7 },
  { text: 'Thursday at 7', font: 'instrument-serif', y: 0.5, scale: 1.7 },
  {
    text: 'Fixture Library, Room B',
    tone: 'sun',
    plate: 'fill',
    y: 0.655,
    scale: 0.72,
    rotation: -4,
  },
  {
    text: 'bring a neighbor!',
    font: 'caveat-brush',
    tone: 'sun',
    x: 0.63,
    y: 0.82,
    scale: 1.25,
    rotation: -7,
  },
];
/** Words over a photo, on two plates. */
const ON_PHOTO: readonly Partial<SlideBox>[] = [
  {
    text: 'Who decides what is in the fixture tanks?',
    font: 'zilla-slab',
    plate: 'veil',
    y: 0.7,
    scale: 1.05,
  },
  {
    text: 'The board meets on the 12th',
    tone: 'sun',
    plate: 'fill',
    y: 0.88,
    scale: 0.62,
    rotation: -3,
  },
];

const ONE_PHOTO = [photo(0)];
const THREE_PHOTOS = [photo(0), photo(1), photo(2)];
const FOUR_PHOTOS = [photo(0), photo(1), photo(2), photo(3)];
/** Two photos, one with words, a third, and a text slide. */
const MIXED = [photo(0, ON_PHOTO), photo(1), photo(2), words(3, 'dusk', TOWN_HALL)];
const TEN_SLIDES = [
  ...FOUR_PHOTOS,
  ...[4, 5, 6, 7, 8].map((index) => photo(index)),
  words(9, 'dawn', [{ text: 'Vote Tuesday', font: 'zilla-slab', scale: 2.4, wrap: 760 }]),
];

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

const FOLLOWED: readonly TagResult[] = [
  { kind: 'user', user: BELL },
  { kind: 'person', person: LEE },
  { kind: 'user', user: DIAZ },
];

const TWO_TAGS: readonly ChosenTag[] = [
  { id: COUNCIL.id, kind: 'office', label: COUNCIL.title },
  { id: LEE.id, kind: 'person', label: LEE.name },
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

/** What the create machine holds of a slide. */
function itemOf(slide: StudioSlide): CreateMediaItem {
  return slide.kind === 'photo'
    ? {
        id: slide.id,
        kind: 'photo',
        previewUri: slide.previewUri,
        width: slide.width,
        height: slide.height,
        durationMs: null,
        crop: slide.crop,
        slide: slide.boxes.length === 0 ? null : { background: null, boxes: slide.boxes },
      }
    : {
        id: slide.id,
        kind: 'photo',
        previewUri: '',
        width: 1080,
        height: 1350,
        durationMs: null,
        crop: null,
        slide: { background: slide.background, boxes: slide.boxes },
      };
}

/** Nothing draws a slide as a file in a fixture. */
function CaptureHost(): null {
  return null;
}

type View = Partial<
  Pick<PostStudio, 'slideId' | 'boxId' | 'typingBoxId' | 'positionOpen' | 'notice'>
> & { undone?: string };

/** The studio's half, worked out of the slides and of what is selected as the hook does. */
function studio(
  stage: PostStudio['stage'],
  slides: readonly StudioSlide[],
  video: CreateMediaItem | null,
  { undone, ...view }: View = {},
): PostStudio {
  const viewed = slides.find((slide) => slide.id === view.slideId) ?? slides[0] ?? null;
  const background = viewed?.kind === 'text' ? viewed.background : null;
  const box = viewed?.boxes.find((one) => one.id === view.boxId) ?? null;
  const text = box === null || isSlideSticker(box) ? null : box;
  const count = text === null ? 0 : slideTextLength(text.text);
  return {
    author: { name: BELL.name, handle: BELL.handle, avatar: null },
    stage,
    kind: video === null ? 'slides' : 'video',
    slides,
    video,
    slideId: viewed?.id ?? null,
    boxId: box?.id ?? null,
    typingBoxId: view.typingBoxId ?? null,
    positionOpen: view.positionOpen ?? false,
    colorOptions: text === null ? [] : slideColorsFor(background, text.plate),
    plateOptions: viewed === null ? [] : slidePlatesFor(background),
    canAddBox: viewed !== null && roomFor('text', viewed.boxes) > 0,
    canAddSticker: viewed !== null && roomFor('sticker', viewed.boxes) > 0,
    recentEmojis: [],
    followed: FOLLOWED,
    arrivedId: null,
    canAddSlide: stage !== 'details' && video === null && slides.length < LIMITS.photosPerPost,
    textCount: count < 320 ? null : { count, max: LIMITS.slideBoxChars },
    undo: undone === undefined ? null : { kind: 'text', id: undone, onUndo: noop },
    notice: view.notice ?? null,
    onDismissUndo: noop,
    onDismissNotice: noop,
    onStartText: noop,
    onAddTextSlide: noop,
    onAddPhotos: noop,
    onSelectSlide: noop,
    onMoveSlide: noop,
    onRemoveSlide: noop,
    onBackground: noop,
    onAddBox: noop,
    onAddSticker: noop,
    onAddTagSticker: () => true,
    onMention: noop,
    onRaiseBox: noop,
    onSelectBox: noop,
    onBoxChange: noop,
    onStartTyping: noop,
    onEndTyping: noop,
    onRemoveBox: noop,
    onTogglePosition: noop,
    CaptureHost,
  };
}

type Overrides = Partial<Omit<PostStudioViewModel, 'studio' | 'media' | 'stage'>>;

function create(
  stage: PostStudio['stage'] = 'start',
  media: { slides?: readonly StudioSlide[]; video?: CreateMediaItem } = {},
  overrides: Overrides = {},
  view: View = {},
): PostStudioViewModel {
  const { slides = [], video = null } = media;
  return {
    stage: stage === 'start' ? 'pick' : stage === 'edit' ? 'crop' : 'details',
    presentation: 'screen',
    capabilities: { capture: true, drop: false },
    dragging: false,
    picking: false,
    media: video === null ? slides.map(itemOf) : [video],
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
    losesNothing: video === null && losesNothing(slides.map(itemOf)),
    onBack: noop,
    onLeave: noop,
    onDiscard: noop,
    onKeepEditing: noop,
    onAddMore: stage === 'edit' && slides.length < LIMITS.photosPerPost ? noop : null,
    onOpenSettings: noop,
    ...overrides,
    studio: studio(stage, slides, video, view),
  };
}

function edit(
  slides: readonly StudioSlide[],
  view: View = {},
  overrides: Overrides = {},
): PostStudioViewModel {
  return create('edit', { slides }, overrides, view);
}

/** The mixed post on its text slide. */
function townHall(view: View = {}, overrides: Overrides = {}): PostStudioViewModel {
  return edit(MIXED, { slideId: 'media-4', ...view }, overrides);
}

function details(overrides: Overrides = {}): PostStudioViewModel {
  return create('details', { slides: THREE_PHOTOS }, { draftCaption: CAPTION_140, ...overrides });
}

function failed(failure: CreateFailure, base: PostStudioViewModel): PostStudioViewModel {
  return { ...base, failure };
}

const DIALOG = { presentation: 'dialog', capabilities: { capture: false, drop: true } } as const;

export const createStart = create() satisfies PostStudioViewModel;

export const createStartDialog = create('start', {}, DIALOG) satisfies PostStudioViewModel;

export const createStartDragging = create(
  'start',
  {},
  { ...DIALOG, dragging: true },
) satisfies PostStudioViewModel;

export const createPicking = create('start', {}, { picking: true }) satisfies PostStudioViewModel;

/** A starter was pressed: its slide with an empty box, open for typing. */
export const createTextNew = edit([words(0, 'dawn', [{ scale: 1.4 }])], {
  boxId: 'media-1-box-1',
  typingBoxId: 'media-1-box-1',
}) satisfies PostStudioViewModel;

export const createTextIdle = townHall() satisfies PostStudioViewModel;

export const createTextSelected = townHall({
  boxId: 'media-4-box-3',
}) satisfies PostStudioViewModel;

export const createTextTyping = townHall({
  boxId: 'media-4-box-2',
  typingBoxId: 'media-4-box-2',
}) satisfies PostStudioViewModel;

/** On its way across the slide, on both middle lines: its still is create-stills.fixtures.ts's. */
export const createTextSnapped = townHall({
  boxId: 'media-4-box-2',
}) satisfies PostStudioViewModel;

export const createTurning = townHall({ boxId: 'media-4-box-3' }) satisfies PostStudioViewModel;

export const createBin = townHall({ boxId: 'media-4-box-4' }) satisfies PostStudioViewModel;

/** The app's stickers, one that names a place with its tag, and an emoji, among the words. */
const STICKERED: StudioSlide = {
  ...words(0, 'cobalt', [{ font: 'anton', scale: 2.4, y: 0.42, text: 'TOWN HALL' }]),
  boxes: [
    ...words(0, 'cobalt', [{ font: 'anton', scale: 2.4, y: 0.42, text: 'TOWN HALL' }]).boxes,
    { id: 'sticker-1', sticker: 'vote', text: 'Vote', x: 0.24, y: 0.2, scale: 1, rotation: -8 },
    {
      id: 'sticker-2',
      sticker: 'emoji',
      text: '\u{1F389}',
      x: 0.78,
      y: 0.22,
      scale: 1,
      rotation: 10,
    },
    {
      id: 'sticker-3',
      sticker: 'place',
      text: 'City Council, Ward 3',
      x: 0.5,
      y: 0.64,
      scale: 1,
      rotation: 0,
    },
    {
      id: 'sticker-4',
      sticker: 'sparkles',
      text: 'Sparkles',
      x: 0.8,
      y: 0.82,
      scale: 0.9,
      rotation: 0,
    },
  ],
};

export const createStickers = edit([STICKERED]) satisfies PostStudioViewModel;

export const createStickerSelected = edit([STICKERED], {
  boxId: 'sticker-1',
}) satisfies PostStudioViewModel;

/** The tray is open: its still is create-stills.fixtures.ts's. */
export const createStickerTray = edit([STICKERED]) satisfies PostStudioViewModel;

export const createTextPosition = townHall({
  boxId: 'media-4-box-4',
  positionOpen: true,
}) satisfies PostStudioViewModel;

export const createTextLong = edit(
  [
    words(0, 'sky', [
      {
        font: 'instrument-serif',
        align: 'left',
        text: 'The board votes on the new fixture rate on the 12th. If it passes, a household that uses 6,000 gallons a month pays about nine dollars more. The meeting is open, the agenda is posted at the library, and anyone can speak for three minutes. I will be there with the numbers and I would like company. 🚰✍️',
      },
    ]),
  ],
  { boxId: 'media-1-box-1' },
) satisfies PostStudioViewModel;

/** The smallest size on a margin line, the largest one on its side, and a narrow column. */
export const createTextEdge = edit(
  [
    words(0, 'ink', [
      {
        text: 'Filing closes Friday',
        tone: 'sun',
        font: 'space-mono',
        scale: 0.6,
        align: 'left',
        x: 0.262,
        y: 0.0725,
      },
      { text: 'Run.', font: 'anton', tone: 'coral', scale: 4, x: 0.74, y: 0.52, rotation: -90 },
      {
        text: 'Three seats on the fixture board have nobody on the ballot yet 🗳️',
        font: 'zilla-slab',
        scale: 1.1,
        x: 0.42,
        y: 0.8,
        align: 'left',
        wrap: 700,
      },
    ]),
  ],
  { boxId: 'media-1-box-1' },
) satisfies PostStudioViewModel;

/** The most a box holds: the count is in the color of a limit. */
export const createTextFull = edit(
  [
    words(0, 'white', [
      { text: 'A fixture sentence of forty characters. '.repeat(10).slice(0, 400), scale: 0.6 },
    ]),
  ],
  { boxId: 'media-1-box-1', notice: 'textFull' },
) satisfies PostStudioViewModel;

/** Eight texts on one slide: no more can be added. */
export const createBoxLimit = edit([
  words(
    0,
    'cobalt',
    ['One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight'].map((text, index) => ({
      text,
      y: 0.12 + index * 0.108,
    })),
  ),
]) satisfies PostStudioViewModel;

export const createEmptySlideNotice = edit([photo(0), words(1, 'lilac')], {
  slideId: 'media-2',
  notice: 'emptySlide',
}) satisfies PostStudioViewModel;

export const createTextRemovedToast = townHall({
  undone: 'media-4-box-9',
}) satisfies PostStudioViewModel;

export const createPhotoOne = edit(ONE_PHOTO) satisfies PostStudioViewModel;

export const createPhotoMany = edit(MIXED, { slideId: 'media-3' }) satisfies PostStudioViewModel;

/** A thumbnail under the finger: its still is create-stills.fixtures.ts's. */
export const createStripDragging = edit(MIXED, {
  slideId: 'media-3',
}) satisfies PostStudioViewModel;

export const createStripFull = edit(TEN_SLIDES, {
  slideId: 'media-10',
}) satisfies PostStudioViewModel;

export const createPhotoText = edit(MIXED, {
  slideId: 'media-1',
  boxId: 'media-1-box-1',
}) satisfies PostStudioViewModel;

export const createSquare = edit(
  MIXED,
  { slideId: 'media-2' },
  { ratio: 'square' },
) satisfies PostStudioViewModel;

export const createPreparing = townHall({}, { preparing: true }) satisfies PostStudioViewModel;

export const createDetails = create(
  'details',
  { slides: MIXED },
  { draftCaption: CAPTION_140, tags: TWO_TAGS },
  { slideId: 'media-4' },
) satisfies PostStudioViewModel;

export const createDetailsVideo = create('details', { video: CLIP }) satisfies PostStudioViewModel;

export const createDetailsTags = details({ tags: THREE_TAGS }) satisfies PostStudioViewModel;

export const createTagPicker = details({
  tagPicker: { status: 'ready', results: RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies PostStudioViewModel;

export const createTagPickerPeople = details({
  tagPicker: { status: 'ready', results: PEOPLE_RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies PostStudioViewModel;

export const createTagPickerPersonChosen = details({
  tags: [{ id: LEE.id, kind: 'person', label: LEE.name }],
  tagPicker: { status: 'ready', results: PEOPLE_RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies PostStudioViewModel;

export const createTagPickerLoading = details({
  tagPicker: { status: 'loading', results: [], onQueryChange: noop, onToggle: noop },
}) satisfies PostStudioViewModel;

export const createTagPickerEmpty = details({
  tagPicker: { status: 'empty', results: [], onQueryChange: noop, onToggle: noop },
}) satisfies PostStudioViewModel;

export const createTagLimit = details({
  tags: FIVE_TAGS,
  tagPicker: { status: 'ready', results: RESULTS, onQueryChange: noop, onToggle: noop },
}) satisfies PostStudioViewModel;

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
}) satisfies PostStudioViewModel;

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
}) satisfies PostStudioViewModel;

// The same post with the picker closed: the caption in its field.
export const createDetailsLongCaption = details({
  draftCaption: LONG_TEXT.caption,
  tags: LONG_TAGS,
}) satisfies PostStudioViewModel;

// The switch's message is fixture text.
export const createPaused = create(
  'start',
  {},
  {
    flags: {
      postingOpen: { enabled: false, message: 'Posting is paused for maintenance.' },
      uploadsOpen: OPEN,
      webVideoOpen: OPEN,
    },
  },
) satisfies PostStudioViewModel;

export const createWebVideoPaused = create(
  'start',
  {},
  {
    ...DIALOG,
    flags: {
      postingOpen: OPEN,
      uploadsOpen: OPEN,
      webVideoOpen: { enabled: false, message: null },
    },
    failure: 'web_video_paused',
  },
) satisfies PostStudioViewModel;

export const createUploadBusy = details({ uploadBusy: true }) satisfies PostStudioViewModel;

export const createDiscard = townHall({}, { confirmDiscard: true }) satisfies PostStudioViewModel;

export const createDialogDetails = details(DIALOG) satisfies PostStudioViewModel;

export const createFailedTooManyPhotos = failed(
  'too_many_photos',
  edit(TEN_SLIDES, { notice: 'slideLimit' }),
) satisfies PostStudioViewModel;

export const createFailedPhotosOrVideo = failed(
  'photos_or_video',
  create(),
) satisfies PostStudioViewModel;

export const createFailedPhotosBlocked = failed(
  'photos_blocked',
  create(),
) satisfies PostStudioViewModel;

export const createFailedCameraDenied = failed(
  'camera_denied',
  create(),
) satisfies PostStudioViewModel;

export const createFailedCameraBlocked = failed(
  'camera_blocked',
  create(),
) satisfies PostStudioViewModel;

export const createFailedCameraFailed = failed(
  'camera_failed',
  create(),
) satisfies PostStudioViewModel;

export const createFailedUnsupportedFormat = failed(
  'unsupported_format',
  edit(THREE_PHOTOS),
) satisfies PostStudioViewModel;

export const createFailedPhotoTooLarge = failed(
  'photo_too_large',
  edit(THREE_PHOTOS),
) satisfies PostStudioViewModel;

export const createFailedVideoTooLong = failed(
  'video_too_long',
  create(),
) satisfies PostStudioViewModel;

export const createFailedPrepareFailed = failed(
  'prepare_failed',
  edit(THREE_PHOTOS),
) satisfies PostStudioViewModel;

export const createFailedLinksNotAllowed = failed(
  'links_not_allowed',
  details(),
) satisfies PostStudioViewModel;

export const createFailedAccountSuspended = failed(
  'account_suspended',
  create(),
) satisfies PostStudioViewModel;
