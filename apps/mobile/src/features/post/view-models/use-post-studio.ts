import { LIMITS } from '@citizenrun/shared';
import { SLIDE_FONT_IDS, slideColorsFor, slidePlatesFor } from '@citizenrun/shared/slide';
import type { SlideBackgroundId, SlideFontId } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useMemo } from 'react';
import type { RefObject } from 'react';

import { slideImage } from '@/platform/slide-image';

import { loadSlideKit, slideKit } from '../data/slide-kit';

import { isTextSlide, textSlideSize } from './create.machine';
import type { CreateEvent, CreateState } from './create.machine';
import type { CreateMediaItem, PostStudio, StudioSlide } from './create.types';
import { slideProblem, slideTextLength } from './slide-draft';
import { slideInView, studioReducer } from './studio.machine';
import type { StudioEvent, StudioUi } from './studio.machine';

// SCR-create's studio: the editor's state for the screen, over the create machine's items.

/** The size and background of the first words of a new text slide. */
const FIRST_SCALE = 1.4;
const NEW_SLIDE: { background: SlideBackgroundId; font: SlideFontId } = {
  background: 'dawn',
  font: 'jakarta-bold',
};
/** The length from which a box's count is shown. */
const COUNT_FROM = 320;

const STAGES = { pick: 'start', crop: 'edit', details: 'details' } as const;

export type PostStudioInput = {
  state: CreateState;
  live: RefObject<CreateState>;
  ui: StudioUi;
  liveUi: RefObject<StudioUi>;
  showUi: (ui: StudioUi) => void;
  send: (event: CreateEvent) => CreateState;
  /** True while the slides' files are made: nothing may change them then. */
  busy: RefObject<boolean>;
  mayChoose: () => boolean;
  nextId: (kind: 'media' | 'box') => string;
  onAddPhotos: () => void;
  author: PostStudio['author'];
};

function slideOf(item: CreateMediaItem): StudioSlide {
  const { id, previewUri, width, height, crop, slide } = item;
  const boxes = slide?.boxes ?? [];
  const background = slide?.background ?? null;
  return background === null
    ? { id, kind: 'photo', previewUri, width, height, crop, boxes }
    : { id, kind: 'text', background, boxes };
}

/** The studio, the event runner behind it, and what must happen before "Next" may go on. */
export function usePostStudio(input: PostStudioInput): {
  studio: PostStudio;
  edit: (event: StudioEvent) => void;
  readyForNext: () => boolean;
} {
  const { state, live, ui, liveUi, showUi, send, busy, mayChoose, nextId, onAddPhotos, author } =
    input;

  const edit = useCallback(
    (event: StudioEvent) => {
      if (busy.current) return;
      const { media, ratio } = live.current;
      const doc = { media, ui: liveUi.current };
      const next = studioReducer(doc, event, (box) => slideKit()?.fitBox(box, ratio) ?? box);
      if (next.media !== media) send({ type: 'edited', media: next.media });
      showUi(next.ui);
    },
    [busy, live, liveUi, send, showUi],
  );

  // The faces draw the starters, so they load with the studio. The layout loads with the editor, and
  // fits what was written before it came.
  useEffect(() => {
    void slideImage.loadFonts(SLIDE_FONT_IDS);
  }, []);
  const editing = state.stage === 'crop';
  useEffect(() => {
    if (!editing) return undefined;
    let mounted = true;
    void loadSlideKit().then(() => {
      if (mounted) edit({ type: 'refit' });
    });
    return () => {
      mounted = false;
    };
  }, [edit, editing]);

  const onStartText = useCallback(
    (background: SlideBackgroundId, font: SlideFontId) => {
      if (busy.current || live.current.stage === 'details' || !mayChoose()) return;
      edit({ type: 'endTyping' });
      const item: CreateMediaItem = {
        id: nextId('media'),
        kind: 'photo',
        previewUri: '',
        ...textSlideSize(live.current.ratio),
        durationMs: null,
        crop: null,
        slide: { background, boxes: [] },
      };
      // The new slide comes into view (followMedia), and its box opens for typing.
      if (!send({ type: 'textAdded', item }).media.includes(item)) return;
      edit({ type: 'addBox', id: nextId('box'), font, scale: FIRST_SCALE });
    },
    [busy, edit, live, mayChoose, nextId, send],
  );

  const readyForNext = useCallback((): boolean => {
    if (busy.current) return false;
    edit({ type: 'leaveEditor' });
    for (const item of live.current.media) {
      const problem = item.slide == null ? null : slideProblem(item.slide);
      if (problem === null) continue;
      const notice = problem === 'empty' ? 'emptySlide' : problem;
      edit({ type: 'stopAt', slideId: item.id, notice });
      return false;
    }
    return true;
  }, [busy, edit, live]);

  const actions = useMemo(
    () =>
      ({
        onDismissUndo: () => {
          edit({ type: 'dismissUndo' });
        },
        onDismissNotice: () => {
          edit({ type: 'dismissNotice' });
          if (live.current.failure === 'too_many_photos') send({ type: 'clearFailure' });
        },
        onStartText,
        onAddTextSlide: () => {
          onStartText(NEW_SLIDE.background, NEW_SLIDE.font);
        },
        onAddPhotos: () => {
          edit({ type: 'endTyping' });
          onAddPhotos();
        },
        onSelectSlide: (id: string) => {
          edit({ type: 'viewSlide', id });
        },
        onMoveSlide: (id: string, to: number) => {
          edit({ type: 'moveSlide', id, to });
        },
        onRemoveSlide: (id: string) => {
          if (!busy.current) send({ type: 'removed', id });
        },
        onBackground: (background: SlideBackgroundId) => {
          edit({ type: 'background', background });
        },
        onAddBox: (font?: SlideFontId) => {
          edit({ type: 'addBox', id: nextId('box'), ...(font === undefined ? {} : { font }) });
        },
        onSelectBox: (id: string | null) => {
          edit({ type: 'selectBox', id });
        },
        onBoxChange: (id, patch) => {
          edit({ type: 'changeBox', id, patch });
        },
        onStartTyping: (id: string) => {
          edit({ type: 'startTyping', id });
        },
        onEndTyping: () => {
          edit({ type: 'endTyping' });
        },
        onRemoveBox: (id: string) => {
          edit({ type: 'removeBox', id });
        },
        onTogglePosition: () => {
          edit({ type: 'togglePosition' });
        },
        CaptureHost: slideImage.Host,
      }) satisfies Partial<PostStudio>,
    [busy, edit, live, nextId, onAddPhotos, onStartText, send],
  );
  const onUndo = useCallback(() => {
    edit({ type: 'undo' });
  }, [edit]);

  const { stage, media, failure } = state;
  const studio = useMemo<PostStudio>(() => {
    const video = media.find((item) => item.kind === 'video') ?? null;
    const viewed = slideInView({ media, ui });
    const background = viewed !== null && isTextSlide(viewed) ? viewed.slide?.background : null;
    const boxes = viewed?.slide?.boxes ?? [];
    const box = boxes.find((other) => other.id === ui.boxId) ?? null;
    const count = box === null ? 0 : slideTextLength(box.text);
    return {
      ...actions,
      author,
      stage: STAGES[stage],
      kind: video === null ? 'slides' : 'video',
      slides: video === null ? media.map(slideOf) : [],
      video,
      slideId: viewed?.id ?? null,
      boxId: box?.id ?? null,
      typingBoxId: ui.typingBoxId,
      positionOpen: ui.positionOpen,
      colorOptions: box === null ? [] : slideColorsFor(background ?? null, box.plate),
      plateOptions: viewed === null ? [] : slidePlatesFor(background ?? null),
      canAddBox: viewed !== null && boxes.length < LIMITS.slideBoxes,
      canAddSlide: stage !== 'details' && video === null && media.length < LIMITS.photosPerPost,
      textCount: count < COUNT_FROM ? null : { count, max: LIMITS.slideBoxChars },
      undo: ui.undo === null ? null : { kind: 'box', id: ui.undo.box.id, onUndo },
      notice: ui.notice ?? (failure === 'too_many_photos' ? 'slideLimit' : null),
    };
  }, [actions, author, failure, media, onUndo, stage, ui]);

  return { studio, edit, readyForNext };
}
