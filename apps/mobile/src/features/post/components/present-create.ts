import type { TFunction } from '@citizenrun/shared';

import type {
  CreateFailure,
  CreateMediaItem,
  CreateViewModel,
  TagResult,
} from '@/features/post/view-models/create.types';
import type { MediaStripProps } from '@/ui/components/media-strip';
import type { TagPickerProps } from '@/ui/components/tag-picker';
import { officeRowLine } from '@/ui/present/office-row-parts';
import { uploadFailureText } from '@/ui/present/upload-failure';

/** A handle as it is written. */
const AT = '@';

type Flags = CreateViewModel['flags'];

/** True while nothing can be posted: posting or uploads are switched off. */
export function isPaused(flags: Flags): boolean {
  return !flags.postingOpen.enabled || !flags.uploadsOpen.enabled;
}

/** The switch whose sentence the banner reads, if any stands. */
function pausedCode(
  vm: Pick<CreateViewModel, 'flags' | 'capabilities'>,
): 'posting_paused' | 'uploads_paused' | 'web_video_paused' | null {
  const { flags } = vm;
  if (!flags.postingOpen.enabled) return 'posting_paused';
  if (!flags.uploadsOpen.enabled) return 'uploads_paused';
  // Video is prepared in the browser on the web alone, so its switch is said there alone.
  if (!flags.webVideoOpen.enabled && vm.capabilities.drop) return 'web_video_paused';
  return null;
}

/**
 * The paused banner's sentence: the message the switch was given, else the sentence of its error
 * code. Null while everything is open.
 */
export function pausedBannerText(
  vm: Pick<CreateViewModel, 'flags' | 'capabilities'>,
  t: TFunction,
): string | null {
  const code = pausedCode(vm);
  switch (code) {
    case null:
      return null;
    case 'posting_paused':
      return vm.flags.postingOpen.message ?? t('errors:posting_paused');
    case 'uploads_paused':
      return vm.flags.uploadsOpen.message ?? t('errors:uploads_paused');
    case 'web_video_paused':
      return vm.flags.webVideoOpen.message ?? t('errors:web_video_paused');
  }
}

/** What a failure's notice offers besides its sentence. */
export type FailureAction = 'openSettings' | 'allow' | null;

export type FailureNotice = { kind: 'info' | 'error'; text: string; action: FailureAction };

function actionOf(failure: CreateFailure): FailureAction {
  if (failure === 'photos_blocked' || failure === 'camera_blocked') {
    return 'openSettings';
  }
  return failure === 'camera_denied' ? 'allow' : null;
}

/**
 * The notice of the screen's failure. Keeping the first ten photos is told, not a failure. A
 * refusal the paused banner already says in the same words is not said twice.
 */
export function presentFailure(
  vm: Pick<CreateViewModel, 'failure' | 'flags' | 'capabilities'>,
  t: TFunction,
): FailureNotice | null {
  const { failure } = vm;
  if (failure === null || failure === pausedCode(vm)) {
    return null;
  }
  return {
    kind: failure === 'too_many_photos' ? 'info' : 'error',
    text: uploadFailureText(failure, t),
    action: actionOf(failure),
  };
}

/** The "Choose" button of the pick stage: its label says why when it cannot be pressed. */
export function presentChoose(
  vm: Pick<CreateViewModel, 'flags' | 'picking'>,
  t: TFunction,
): { label: string; disabled: boolean; busy: boolean } {
  if (isPaused(vm.flags)) {
    return { label: t('post:create.paused'), disabled: true, busy: false };
  }
  return { label: t('post:create.choose'), disabled: false, busy: vm.picking };
}

/** The "Post" button: its label says why when it cannot be pressed. */
export function presentPost(
  vm: Pick<CreateViewModel, 'flags' | 'uploadBusy'>,
  t: TFunction,
): { label: string; disabled: boolean } {
  if (isPaused(vm.flags)) {
    return { label: t('post:create.paused'), disabled: true };
  }
  if (vm.uploadBusy) {
    return { label: t('post:create.uploadBusy'), disabled: true };
  }
  return { label: t('post:create.post'), disabled: false };
}

/** The strip's cells: each photo named by its place among the photos chosen. */
export function presentStrip(
  media: readonly CreateMediaItem[],
  selectedId: string,
  t: TFunction,
): Pick<MediaStripProps, 'items' | 'addLabel' | 'removeLabel'> {
  const count = media.length;
  const selected = Math.max(
    0,
    media.findIndex((item) => item.id === selectedId),
  );
  return {
    items: media.map((item, index) => ({
      id: item.id,
      uri: item.previewUri,
      label: t('post:create.stripItem', { index: index + 1, count }),
    })),
    addLabel: t('post:create.stripAdd'),
    removeLabel: t('post:create.stripRemove', { index: selected + 1 }),
  };
}

/**
 * The photo the cropper shows: the one chosen while it is still among the photos, else the one
 * that took its place (the next, or the previous when the last was removed), else the first.
 */
export function selectedMedia(
  media: readonly CreateMediaItem[],
  chosen: { id: string; index: number } | null,
): { id: string; index: number } | null {
  if (media.length === 0) {
    return null;
  }
  if (chosen !== null) {
    const index = media.findIndex((item) => item.id === chosen.id);
    if (index >= 0) {
      return { id: chosen.id, index };
    }
  }
  const index = Math.min(chosen?.index ?? 0, media.length - 1);
  const item = media[index];
  return item === undefined ? null : { id: item.id, index };
}

/** What the tag row says at its end: how many tags are chosen, or nothing. */
export function tagRowValue(tags: CreateViewModel['tags'], t: TFunction): string | null {
  return tags.length === 0 ? null : t('post:create.tagCount', { count: tags.length });
}

/** The words of one row of the tag picker; its leading picture is the screen's to draw. */
export function presentTagResult(
  result: TagResult,
  t: TFunction,
  ctx: { locale: string; now: Date },
): Pick<TagPickerProps['results'][number], 'id' | 'kind' | 'title' | 'subtitle'> {
  switch (result.kind) {
    case 'office':
      return {
        id: result.office.id,
        kind: 'office',
        title: result.office.title,
        subtitle: officeRowLine(result.office, t, ctx),
      };
    case 'person':
      return { id: result.person.id, kind: 'person', title: result.person.name, subtitle: null };
    case 'user': {
      const handle = AT + result.user.handle;
      const { name } = result.user;
      return {
        id: result.user.id,
        kind: 'user',
        title: name ?? handle,
        subtitle: name === null ? null : handle,
      };
    }
  }
}
