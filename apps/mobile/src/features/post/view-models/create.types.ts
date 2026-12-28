import type {
  FlagState,
  Media,
  OfficeSummary,
  PersonSummary,
  UserSummary,
} from '@citizenrun/shared';
import type {
  SlideBackgroundId,
  SlideBox,
  SlideFontId,
  SlidePlate,
  SlideStickerId,
  SlideToneId,
} from '@citizenrun/shared/slide';
import type { ComponentType } from 'react';

import type { PersonOffice } from '@/lib/view-models/common.types';
import type { PickedMedia } from '@/platform/upload';

import type { ChosenTag, SlideDraft, StudioBox } from './slide-draft';
import type { StudioNotice } from './studio.machine';

// SCR-create
export type CreateMediaItem = {
  id: string;
  kind: 'photo' | 'video';
  previewUri: string;
  width: number;
  height: number;
  durationMs: number | null;
  // SCR-create: source pixels; C-Cropper's initialCrop. null until the cropper reports one, and the
  // centred crop of the ratio is then used
  crop: { x: number; y: number; width: number; height: number } | null;
  // The words on a photo, or the whole of a text slide: a 'photo' with an empty previewUri whose slide
  // has a background (D-1084). Absent or null when the item carries no words
  slide?: SlideDraft | null;
};

export type CreateFailure =
  | 'too_many_photos'
  | 'photos_or_video'
  | 'photos_blocked'
  | 'camera_denied'
  | 'camera_blocked'
  | 'camera_failed' // the camera did not open, as on a device without one
  | 'unsupported_format'
  | 'photo_too_large'
  | 'video_too_long'
  | 'video_too_large'
  | 'prepare_failed'
  | 'upload_failed'
  | 'posting_paused'
  | 'uploads_paused'
  | 'web_video_paused'
  | 'daily_limit_reached'
  | 'links_not_allowed'
  | 'tag_not_allowed'
  | 'account_suspended'
  | 'rate_limited'
  | 'generic';

/** One result of the tag picker's search, in the view-model's order: offices, people, accounts. */
export type TagResult =
  | { kind: 'office'; office: OfficeSummary }
  | { kind: 'person'; person: PersonSummary; office?: PersonOffice }
  | { kind: 'user'; user: UserSummary };

export type { ChosenTag } from './slide-draft';

export type CreateViewModel = {
  stage: 'pick' | 'crop' | 'details';
  presentation: 'screen' | 'dialog';
  capabilities: { capture: boolean; drop: boolean }; // upload.captureSupported, upload.dropSupported
  dragging: boolean; // upload.useFileDrop({ enabled, onDrop }).dragging
  picking: boolean;
  media: readonly CreateMediaItem[];
  ratio: 'square' | 'portrait';
  draftCaption: string; // storage 'draft:post', read on mount and when the screen comes back to the front with nothing made
  tags: readonly ChosenTag[]; // chosen by hand, and those the stickers on the slides bring
  tagPicker: {
    status: 'idle' | 'loading' | 'ready' | 'empty';
    results: readonly TagResult[];
    onQueryChange: (text: string) => void;
    onToggle: (id: string) => void; // taking a tag off takes its stickers off the slides too
  };
  failure: CreateFailure | null;
  preparing: boolean; // SCR-create: "Next" is busy while the photos are prepared
  confirmDiscard: boolean; // SCR-create: rule 7's question is open
  uploadBusy: boolean; // SCR-create: an earlier post is still being sent, or stands failed in Home's row (rule 11)
  flags: { postingOpen: FlagState; uploadsOpen: FlagState; webVideoOpen: FlagState }; // Me.flags
  onChoose: () => void; // upload.pickPostMedia()
  onCapture: (mode: 'photo' | 'video') => void;
  onRatioChange: (ratio: 'square' | 'portrait') => void;
  onCropChange: (
    mediaId: string,
    crop: { x: number; y: number; width: number; height: number },
  ) => void;
  onRemoveMedia: (mediaId: string) => void;
  onNext: () => void;
  onCaptionChange: (text: string) => void; // only to save the draft
  onPost: (caption: string) => void;
  losesNothing: boolean; // SCR-create: leaving now would lose nothing, and asks nothing (rule 7)
  onBack: () => void; // one stage back; from the first editing stage, and from a video, it is onLeave
  onLeave: () => void; // SCR-create: out of the post, from any stage; with work it sets confirmDiscard (rule 7)
  onDiscard: () => void;
  onKeepEditing: () => void; // SCR-create: closes rule 7's question
  onAddMore: (() => void) | null; // SCR-create: C-MediaStrip's add cell; null with a video or 10 photos
  onOpenSettings: () => void; // SCR-create: links.openAppSettings(), the "Open settings" of photos_blocked and camera_blocked
};

/** One slide of the studio, back to front in `boxes`. */
export type StudioSlide =
  | {
      id: string;
      kind: 'photo';
      previewUri: string;
      width: number;
      height: number;
      crop: CreateMediaItem['crop'];
      boxes: readonly StudioBox[];
    }
  | { id: string; kind: 'text'; background: SlideBackgroundId; boxes: readonly StudioBox[] };

/**
 * The studio's half of Create (D-1084, D-1089). A photo is still cropped through `onCropChange` and
 * the shape set through `onRatioChange`, by the slide's id. Nothing changes a slide while `preparing`.
 */
export type PostStudio = {
  author: { name: string | null; handle: string | null; avatar: Media | null } | null; // null until Me has loaded
  stage: 'start' | 'edit' | 'details';
  kind: 'slides' | 'video';
  slides: readonly StudioSlide[]; // the first is the post's preview image
  video: CreateMediaItem | null;
  slideId: string | null; // the slide in view
  boxId: string | null; // the selected box
  typingBoxId: string | null;
  positionOpen: boolean;
  colorOptions: readonly SlideToneId[]; // of the selected box; empty without one
  plateOptions: readonly SlidePlate[];
  canAddBox: boolean; // a slide is in view and holds fewer than 8 texts
  canAddSticker: boolean; // a slide is in view and holds fewer than 10 stickers
  recentEmojis: readonly string[]; // those chosen last on this device, the newest first
  followed: readonly TagResult[]; // whom the author follows, asked for by the first onMention
  arrivedId: string | null; // the sticker that was just put on the slide
  canAddSlide: boolean; // fewer than 10 slides, and no video
  textCount: { count: number; max: number } | null; // the selected box's, from 320 characters
  undo: { kind: 'text' | 'sticker'; id: string; onUndo: () => void } | null; // id: what was removed
  notice: StudioNotice | null; // emptySlide speaks of the slide in view
  onDismissUndo: () => void; // when the toast goes
  onDismissNotice: () => void;
  onStartText: (background: SlideBackgroundId, font: SlideFontId) => void; // a new text slide, open for typing
  onAddTextSlide: () => void;
  onAddPhotos: () => void;
  onSelectSlide: (id: string) => void;
  onMoveSlide: (id: string, toIndex: number) => void;
  onRemoveSlide: (id: string) => void;
  onBackground: (id: SlideBackgroundId) => void;
  onAddBox: (font?: SlideFontId) => void;
  // In the middle of the slide in view
  onAddSticker: (sticker: SlideStickerId, text: string) => void;
  // A sticker that names a result of the tag search or one of `followed`, and the post's tag with it. False when it cannot be
  onAddTagSticker: (resultId: string) => boolean;
  onMention: () => void; // the search for a person opens
  onRaiseBox: (id: string) => void; // over the others on its slide
  onSelectBox: (id: string | null) => void;
  // Once at the end of a gesture. The box is brought into range, given a color that reads, and fitted
  onBoxChange: (id: string, patch: Partial<SlideBox>) => void;
  onStartTyping: (id: string) => void;
  onEndTyping: () => void; // drops a box left empty
  onRemoveBox: (id: string) => void;
  onTogglePosition: () => void;
  // Draws the slides on phones: mount it on every stage, first in the screen, behind its opaque ground
  CaptureHost: ComponentType;
};

/** What useCreateViewModel returns: Create as it was, and the studio. */
export type PostStudioViewModel = CreateViewModel & { studio: PostStudio };

/** What Create was holding when a post was sent: a refused post opens again from it (rule 9). */
export type PostInMaking = {
  media: readonly CreateMediaItem[];
  ratio: 'square' | 'portrait';
  slideId: string | null; // the slide in view
  tags: readonly ChosenTag[]; // those chosen by hand
  caption: string; // as typed
  picked: ReadonlyMap<string, PickedMedia>; // the picked file of each item, by the item's id
  serial: number; // the last number an id was made with
};

/** The upload that outlives the screen; read by SCR-home. */
export type PostUploadViewModel =
  | null
  | { status: 'preparing'; fraction: number; onDiscard: () => void }
  | {
      status: 'uploading';
      current: number;
      total: number;
      sentBytes: number;
      totalBytes: number;
      onDiscard: () => void;
    }
  // The post was made and the server is finishing it; onDiscard asks, since the post is deleted
  | { status: 'finishing'; onDiscard: () => void }
  // SCR-create rule 9: onRetry is null when no retry can succeed, and onEdit when a change of the
  // post cannot help. onEdit asks for the post back: Create takes it as it opens
  | {
      status: 'failed';
      failure: CreateFailure;
      onRetry: (() => void) | null;
      onEdit: (() => void) | null;
      onDiscard: () => void;
    };
