import type { FlagState, OfficeSummary, PersonSummary, UserSummary } from '@citizenrun/shared';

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
};

export type CreateFailure =
  | 'too_many_photos'
  | 'photos_or_video'
  | 'photos_blocked'
  | 'camera_denied'
  | 'camera_blocked'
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
  | { kind: 'person'; person: PersonSummary }
  | { kind: 'user'; user: UserSummary };

/** A tag the person chose: `label` is the office title, the person's name or `@handle`. */
export type ChosenTag = { id: string; kind: 'office' | 'person' | 'user'; label: string };

export type CreateViewModel = {
  stage: 'pick' | 'crop' | 'details';
  presentation: 'screen' | 'dialog';
  capabilities: { capture: boolean; drop: boolean }; // upload.captureSupported, upload.dropSupported
  dragging: boolean; // upload.useFileDrop({ enabled, onDrop }).dragging
  picking: boolean;
  media: readonly CreateMediaItem[];
  ratio: 'square' | 'portrait';
  draftCaption: string; // storage 'draft:post', read once on mount
  tags: readonly ChosenTag[];
  tagPicker: {
    status: 'idle' | 'loading' | 'ready' | 'empty';
    results: readonly TagResult[];
    onQueryChange: (text: string) => void;
    onToggle: (id: string) => void;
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
  onBack: () => void; // with unsaved work it sets confirmDiscard (rule 7)
  onDiscard: () => void;
  onKeepEditing: () => void; // SCR-create: closes rule 7's question
  onAddMore: (() => void) | null; // SCR-create: C-MediaStrip's add cell; null with a video or 10 photos
  onOpenSettings: () => void; // SCR-create: links.openAppSettings(), the "Open settings" of photos_blocked and camera_blocked
};

/** The upload that outlives the screen; read by SCR-home. */
export type PostUploadViewModel =
  | null
  | { status: 'preparing'; fraction: number }
  | { status: 'uploading'; current: number; total: number; sentBytes: number; totalBytes: number }
  // SCR-create: onRetry is null when no retry can succeed (rule 9)
  | {
      status: 'failed';
      failure: CreateFailure;
      onRetry: (() => void) | null;
      onDiscard: () => void;
    };
