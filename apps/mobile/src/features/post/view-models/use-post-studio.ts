import { LIMITS } from '@citizenrun/shared';
import { isSlideSticker, slideColorsFor, slidePlatesFor } from '@citizenrun/shared/slide';
import type { SlideBackgroundId, SlideFontId, SlideStickerId } from '@citizenrun/shared/slide';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RefObject } from 'react';

import { slideImage } from '@/platform/slide-image';
import { storage } from '@/platform/storage';

import { loadSlideKit, slideKit } from '../data/slide-kit';

import { isTextSlide, textSlideSize } from './create.machine';
import type { CreateEvent, CreateState } from './create.machine';
import type { CreateMediaItem, PostStudio, StudioSlide } from './create.types';
import { slideProblem, slideTextLength, tagWords } from './slide-draft';
import type { ChosenTag, StudioBox } from './slide-draft';
import { roomFor, slideInView, studioReducer } from './studio.machine';
import type { StudioEvent, StudioUi } from './studio.machine';
import { useSlideFaces } from './use-slide-faces';

// SCR-create's studio: the editor's state for the screen, over the create machine's items.

/** The size and background of the first words of a new text slide. */
const FIRST_SCALE = 1.4;
const NEW_SLIDE: { background: SlideBackgroundId; font: SlideFontId } = {
  background: 'dawn',
  font: 'jakarta-bold',
};
/** The length from which a box's count is shown. */
const COUNT_FROM = 320;
/** How many of the emojis chosen last are kept: two rows of a narrow phone. */
const RECENT_EMOJIS = 14;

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
  followed: PostStudio['followed'];
  onMention: () => void;
  /** The tag of a search result or of one the author follows, for a sticker; null when the post can carry no more. */
  tagFor: (resultId: string) => ChosenTag | null;
  /** Whether the post can carry the tag a sticker comes back with. */
  hasRoomFor: (box: StudioBox) => boolean;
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
  const { state, live, ui, liveUi, showUi, send, busy, mayChoose, nextId, onAddPhotos } = input;
  const { author, followed, onMention, tagFor, hasRoomFor } = input;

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

  useSlideFaces();
  // The layout loads with the editor, and fits what was written before it came.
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

  const [recentEmojis, setRecentEmojis] = useState<readonly string[]>(
    () => storage.get('emoji.recent') ?? [],
  );
  const keepEmoji = useCallback((emoji: string) => {
    const kept = storage.get('emoji.recent') ?? [];
    const next = [emoji, ...kept.filter((one) => one !== emoji)].slice(0, RECENT_EMOJIS);
    storage.set('emoji.recent', next);
    setRecentEmojis(next);
  }, []);

  /** Puts a sticker near the middle of the slide in view, where it covers nothing. */
  const stick = useCallback(
    (sticker: SlideStickerId, text: string, tag?: ChosenTag) => {
      const { media, ratio } = live.current;
      const slide = slideInView({ media, ui: liveUi.current });
      const others = (slide?.slide?.boxes ?? []).filter((box) => box.text.trim() !== '');
      const at = slideKit()?.freeSpot({ sticker, text, scale: 1 }, others, ratio);
      edit({
        type: 'addSticker',
        id: nextId('box'),
        sticker,
        text,
        ...(at === undefined ? {} : { at }),
        ...(tag === undefined ? {} : { tag }),
      });
    },
    [edit, live, liveUi, nextId],
  );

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
        onAddSticker: (sticker: SlideStickerId, text: string) => {
          stick(sticker, text);
          if (sticker === 'emoji') keepEmoji(text);
        },
        onAddTagSticker: (resultId: string) => {
          const tag = tagFor(resultId);
          if (tag === null) return false;
          const sticker = tag.kind === 'office' ? 'place' : 'mention';
          stick(sticker, tagWords(tag), tag);
          return true;
        },
        onMention,
        onRaiseBox: (id: string) => {
          edit({ type: 'raiseBox', id });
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
    [busy, edit, keepEmoji, live, nextId, onAddPhotos, onMention, onStartText, send, stick, tagFor],
  );
  const onUndo = useCallback(() => {
    const removed = liveUi.current.undo?.box;
    // Its tag may have lost its place to another since.
    if (removed !== undefined && !hasRoomFor(removed)) edit({ type: 'dismissUndo' });
    else edit({ type: 'undo' });
  }, [edit, hasRoomFor, liveUi]);

  const { stage, media, failure } = state;
  const studio = useMemo<PostStudio>(() => {
    const video = media.find((item) => item.kind === 'video') ?? null;
    const viewed = slideInView({ media, ui });
    const background = viewed !== null && isTextSlide(viewed) ? viewed.slide?.background : null;
    const boxes = viewed?.slide?.boxes ?? [];
    const box = boxes.find((other) => other.id === ui.boxId) ?? null;
    const text = box === null || isSlideSticker(box) ? null : box;
    const count = text === null ? 0 : slideTextLength(text.text);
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
      colorOptions: text === null ? [] : slideColorsFor(background ?? null, text.plate),
      plateOptions: viewed === null ? [] : slidePlatesFor(background ?? null),
      canAddBox: viewed !== null && roomFor('text', boxes) > 0,
      canAddSticker: viewed !== null && roomFor('sticker', boxes) > 0,
      recentEmojis,
      followed,
      arrivedId: ui.arrivedId,
      canAddSlide: stage !== 'details' && video === null && media.length < LIMITS.photosPerPost,
      textCount: count < COUNT_FROM ? null : { count, max: LIMITS.slideBoxChars },
      undo:
        ui.undo === null
          ? null
          : {
              kind: isSlideSticker(ui.undo.box) ? 'sticker' : 'text',
              id: ui.undo.box.id,
              onUndo,
            },
      notice: ui.notice ?? (failure === 'too_many_photos' ? 'slideLimit' : null),
    };
  }, [actions, author, failure, followed, media, onUndo, recentEmojis, stage, ui]);

  return { studio, edit, readyForNext };
}
