import { containsLink, idTime, LIMITS, newId } from '@citizenrun/shared';
import type { FlagState } from '@citizenrun/shared';
import { isSlideSticker, postWords } from '@citizenrun/shared/slide';
import type { SlideDesign } from '@citizenrun/shared/slide';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { currentPath, goBack, navigateTo, replaceWith } from '@/lib/navigation';
import { useIsOnline } from '@/lib/view-models/query';
import { links } from '@/platform/links';
import { slideImage } from '@/platform/slide-image';
import { storage } from '@/platform/storage';
import { upload } from '@/platform/upload';
import type {
  CropRect,
  PickOutcome,
  PickedMedia,
  PickedPhoto,
  PrepareOutcome,
  PreparedFile,
} from '@/platform/upload';

import { nextPostDraft, postUpload, usePostUpload } from '../data/post-upload';
import type { PostUploadJob } from '../data/post-upload';
import { hasStudioStart, takeStudioStart } from '../data/studio-start';
import { useTagSearch } from '../data/tag-search';

import {
  createReducer,
  initialCreateState,
  isTextSlide,
  losesNothing,
  textSlideSize,
} from './create.machine';
import type { CreateEvent, CreateState } from './create.machine';
import type {
  ChosenTag,
  CreateMediaItem,
  CreateViewModel,
  PostStudioViewModel,
  TagResult,
} from './create.types';
import { slideForPost, slideProblem, tagsWith, withoutTag } from './slide-draft';
import type { StudioBox } from './slide-draft';
import { followMedia, initialStudioUi } from './studio.machine';
import type { StudioUi } from './studio.machine';
import { usePostStudio } from './use-post-studio';

/** How long after the last keystroke the caption's draft is written. */
export const DRAFT_SAVE_DELAY_MS = 500;

/** A switch as it reads before Me has loaded: nothing is offered until it has. */
const UNKNOWN_FLAG: FlagState = { enabled: true, message: null };

type PickSource = 'library' | 'camera';

/** One file "Next" made, with the design of the words drawn on it. */
type PreparedItem = { file: PreparedFile; slide: SlideDesign | null };
type PreparedOutcome =
  { kind: 'ready'; item: PreparedItem } | Exclude<PrepareOutcome, { kind: 'ready' }>;

/** The id of a post; once a post was sent under it, it stays (D-239). */
type PostId = { id: string; isUsed: boolean };
/** The server takes an id for 24 hours: one that waited half of that is made again. */
const ID_MAX_AGE_MS = 12 * 60 * 60 * 1000;

const NOT_DRAWN: PreparedOutcome = { kind: 'failed', code: 'upload.encode_failed' };

/** Draws a slide over its photo, or over its background, and encodes it as the post's photos are. */
async function prepareSlide(
  design: SlideDesign,
  photo: PreparedFile | null,
  signal: AbortSignal,
): Promise<PreparedOutcome> {
  try {
    const drawn = await slideImage.render(design, photo?.previewUri ?? null);
    if (drawn.kind === 'failed') return NOT_DRAWN;
    const { uri, width, height } = drawn.image;
    const source: PickedPhoto = {
      kind: 'photo',
      previewUri: uri,
      width,
      height,
      mimeType: 'image/png',
      fileSize: null,
    };
    try {
      const outcome = await upload.preparePhoto(source, { crop: null, signal });
      return outcome.kind === 'ready'
        ? { kind: 'ready', item: { file: outcome.file, slide: design } }
        : outcome;
    } finally {
      slideImage.release(drawn.image);
    }
  } finally {
    if (photo !== null) upload.release([photo]);
  }
}

/** One item as it is sent: a cropped photo, a photo with words drawn on it, or a text slide. */
async function prepareItem(
  item: CreateMediaItem,
  source: PickedPhoto | null,
  ratio: CreateState['ratio'],
  signal: AbortSignal,
): Promise<PreparedOutcome> {
  const design = item.slide == null ? null : slideForPost(item.slide, ratio);
  if (source === null) return design === null ? NOT_DRAWN : prepareSlide(design, null, signal);
  const photo = await upload.preparePhoto(source, { crop: cropRectFor(item, ratio), signal });
  if (photo.kind !== 'ready') return photo;
  return design === null
    ? { kind: 'ready', item: { file: photo.file, slide: null } }
    : prepareSlide(design, photo.file, signal);
}

/** The crop preparePhoto takes: the item's rectangle inside the image, or the centred crop of the ratio. */
export function cropRectFor(
  item: Pick<CreateMediaItem, 'width' | 'height' | 'crop'>,
  ratio: CreateState['ratio'],
): CropRect {
  const { width: w, height: h } = item;
  if (item.crop !== null) {
    const originX = Math.min(Math.max(0, Math.round(item.crop.x)), Math.max(0, w - 1));
    const originY = Math.min(Math.max(0, Math.round(item.crop.y)), Math.max(0, h - 1));
    return {
      originX,
      originY,
      width: Math.max(1, Math.min(Math.round(item.crop.width), w - originX)),
      height: Math.max(1, Math.min(Math.round(item.crop.height), h - originY)),
    };
  }
  const width = ratio === 'square' ? Math.min(w, h) : Math.min(w, (h * 4) / 5);
  const height = ratio === 'square' ? width : (width * 5) / 4;
  const roundedWidth = Math.round(width);
  const roundedHeight = Math.min(h, Math.round(height));
  return {
    originX: Math.round((w - roundedWidth) / 2),
    originY: Math.round((h - roundedHeight) / 2),
    width: roundedWidth,
    height: roundedHeight,
  };
}

function tagOf(result: TagResult): ChosenTag {
  switch (result.kind) {
    case 'office':
      return { id: result.office.id, kind: 'office', label: result.office.title };
    case 'person':
      return { id: result.person.id, kind: 'person', label: result.person.name };
    case 'user':
      return { id: result.user.id, kind: 'user', label: `@${result.user.handle}` };
    default:
      return result satisfies never;
  }
}

/** SCR-create: picking, cropping state, preparing the photos, and handing the post to the upload. */
export function useCreateViewModel(input: {
  presentation: 'screen' | 'dialog';
  onClose?: () => void;
  /** The post was handed over or discarded. A screen stays mounted behind Home: its owner starts a new one. */
  onEnded?: () => void;
  /** Whether the screen is the one in front, or the dialog is not behind another page. */
  inFront?: boolean;
}): PostStudioViewModel {
  const { presentation, inFront = true } = input;
  const { me } = useMe();
  const client = useQueryClient();
  const online = useIsOnline();
  const uploadState = usePostUpload().state;
  const uploadBusy = uploadState !== null;
  const search = useTagSearch();

  const [state, setState] = useState<CreateState>(initialCreateState);
  const live = useRef<CreateState>(initialCreateState);
  const [ui, setUi] = useState<StudioUi>(initialStudioUi);
  const liveUi = useRef<StudioUi>(initialStudioUi);
  const [picking, setPicking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  // The tags chosen by hand. The stickers on the slides bring theirs.
  const [chosen, setChosen] = useState<readonly ChosenTag[]>([]);
  const liveChosen = useRef<readonly ChosenTag[]>([]);
  const tags = useMemo(() => tagsWith(chosen, state.media), [chosen, state.media]);
  const [draftCaption, setDraftCaption] = useState(nextPostDraft);
  // A post that failed leaves its caption as the draft: a screen that was behind reads it on its return.
  // A dialog's fields are gone while it is behind, and what was typed in them is the draft.
  const [wasInFront, setWasInFront] = useState(inFront);
  if (inFront !== wasInFront) {
    setWasInFront(inFront);
    if (inFront && (state.stage === 'pick' || presentation === 'dialog')) {
      setDraftCaption(nextPostDraft());
    }
  }

  // The picked file of each item, by item id; the files "Next" prepared; the post's one id.
  const pickedById = useRef(new Map<string, PickedMedia>());
  const prepared = useRef<readonly PreparedItem[]>([]);
  const postId = useRef<PostId | null>(null);
  const serial = useRef(0);
  const handedOver = useRef(false);
  const mounted = useRef(true);
  const pickingNow = useRef(false);
  const preparingNow = useRef(false);
  /** The slides changed while their files were made: they are made once more. */
  const prepareAgain = useRef(false);
  /** Stops the work on the slides when the screen is left. */
  const preparation = useRef<AbortController | null>(null);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraft = useRef<string | null>(null);
  const onClose = useRef(input.onClose);
  const onEnded = useRef(input.onEnded);

  useEffect(() => {
    onClose.current = input.onClose;
    onEnded.current = input.onEnded;
  });

  const flags = useMemo(
    () => ({
      postingOpen: me?.flags.postingOpen ?? UNKNOWN_FLAG,
      uploadsOpen: me?.flags.uploadsOpen ?? UNKNOWN_FLAG,
      webVideoOpen: me?.flags.webVideoOpen ?? UNKNOWN_FLAG,
    }),
    [me],
  );
  const paused = !flags.postingOpen.enabled || !flags.uploadsOpen.enabled;

  /** The id of the post in the making: made when its first file is sent, and new when it is old. */
  const idOfPost = useCallback((): string => {
    const current = postId.current;
    if (current !== null && (current.isUsed || Date.now() - idTime(current.id) < ID_MAX_AGE_MS)) {
      return current.id;
    }
    const id = newId();
    postId.current = { id, isUsed: false };
    return id;
  }, []);

  const releasePrepared = useCallback(() => {
    const files = prepared.current.map((item) => item.file);
    prepared.current = [];
    if (files.length === 0) return;
    postUpload.stopAhead(files);
    upload.release(files);
  }, []);

  const releasePicked = useCallback((ids: readonly string[]) => {
    const items: PickedMedia[] = [];
    for (const id of ids) {
      const item = pickedById.current.get(id);
      if (item === undefined) continue;
      pickedById.current.delete(id);
      items.push(item);
    }
    if (items.length === 0) return;
    postUpload.stopAhead(items.filter((item) => item.kind === 'video'));
    upload.release(items);
  }, []);

  const choose = useCallback((next: readonly ChosenTag[]) => {
    liveChosen.current = next;
    setChosen(liveChosen.current);
  }, []);

  const showUi = useCallback((next: StudioUi) => {
    if (next === liveUi.current) return;
    liveUi.current = next;
    setUi(next);
  }, []);

  /** Runs one event through the machine; the picked files the new state no longer holds are released. */
  const send = useCallback(
    (event: CreateEvent): CreateState => {
      const before = live.current;
      const next = createReducer(before, event);
      if (next === before) return next;
      live.current = next;
      setState(next);
      showUi(followMedia(liveUi.current, before.media, next.media));
      const kept = new Set(next.media.map((item) => item.id));
      releasePicked([...pickedById.current.keys()].filter((id) => !kept.has(id)));
      // Prepared files hold the crops of the details stage only.
      if (before.stage === 'details' && next.stage !== 'details') releasePrepared();
      return next;
    },
    [releasePicked, releasePrepared, showUi],
  );

  const nextId = useCallback((kind: 'media' | 'box'): string => {
    serial.current += 1;
    return `${kind}-${String(serial.current)}`;
  }, []);

  const itemsOf = useCallback(
    (picked: readonly PickedMedia[]): CreateMediaItem[] => {
      return picked.map((item) => {
        const id = nextId('media');
        pickedById.current.set(id, item);
        return {
          id,
          kind: item.kind,
          previewUri: item.previewUri,
          width: item.width,
          height: item.height,
          durationMs: item.kind === 'video' ? item.durationMs : null,
          crop: null,
        };
      });
    },
    [nextId],
  );

  const handlePick = useCallback(
    (outcome: PickOutcome, mode: 'pick' | 'add', source: PickSource) => {
      if (!mounted.current || handedOver.current) {
        if (outcome.kind === 'picked') upload.release(outcome.items);
        return;
      }
      switch (outcome.kind) {
        case 'picked': {
          const items = itemsOf(outcome.items);
          const webVideoBlocked = !flags.webVideoOpen.enabled && !upload.videoCompressionSupported;
          send(
            mode === 'add'
              ? { type: 'added', items }
              : { type: 'picked', items, truncated: outcome.truncated, webVideoBlocked },
          );
          // A video has nothing to edit: it is on its way while its caption is written.
          const first = live.current.media[0];
          const source = first === undefined ? undefined : pickedById.current.get(first.id);
          if (source?.kind === 'video') postUpload.sendAhead([source], idOfPost());
          return;
        }
        case 'invalid_selection':
          send({ type: 'invalid', reason: outcome.reason });
          return;
        case 'denied':
          send({ type: 'denied', source, state: outcome.state });
          return;
        case 'failed':
          send({
            type: 'failure',
            failure: source === 'camera' ? 'camera_failed' : 'prepare_failed',
          });
          return;
        case 'cancelled':
        case 'unsupported':
          return;
        default:
          outcome satisfies never;
      }
    },
    [flags.webVideoOpen.enabled, idOfPost, itemsOf, send],
  );

  const handleDrop = useCallback(
    (outcome: PickOutcome) => {
      const { stage } = live.current;
      if (stage === 'pick') handlePick(outcome, 'pick', 'library');
      else if (stage === 'crop' && !preparingNow.current) handlePick(outcome, 'add', 'library');
      else if (outcome.kind === 'picked') upload.release(outcome.items);
    },
    [handlePick],
  );
  const { dragging } = upload.useFileDrop({
    // On the details too, where the files are let go: the browser would open them in the app's place.
    enabled: presentation === 'dialog',
    onDrop: handleDrop,
  });

  /** Whether choosing may start: Me is loaded, nothing is paused and the account is not suspended. */
  const mayChoose = useCallback((): boolean => {
    if (me === null || pickingNow.current || paused) return false;
    if (me.status === 'suspended') {
      send({ type: 'failure', failure: 'account_suspended' });
      return false;
    }
    return true;
  }, [me, paused, send]);

  const finishPicking = useCallback(() => {
    pickingNow.current = false;
    if (mounted.current) setPicking(false);
  }, []);

  const onChoose = useCallback(() => {
    if (!mayChoose()) return;
    pickingNow.current = true;
    setPicking(true);
    send({ type: 'clearFailure' });
    // Called inside the press: the web's file chooser needs the user's gesture.
    const pick = upload.pickPostMedia();
    void pick.then(
      (outcome) => {
        finishPicking();
        handlePick(outcome, 'pick', 'library');
      },
      () => {
        finishPicking();
        handlePick({ kind: 'failed', code: 'upload.picker_failed' }, 'pick', 'library');
      },
    );
  }, [finishPicking, handlePick, mayChoose, send]);

  const onCapture = useCallback(
    (mode: 'photo' | 'video') => {
      if (!upload.captureSupported || !mayChoose()) return;
      pickingNow.current = true;
      setPicking(true);
      send({ type: 'clearFailure' });
      // The camera is asked for only when the button is pressed.
      const run = async (): Promise<PickOutcome> => {
        let permission = await upload.getCameraPermission();
        if (permission === 'undetermined') permission = await upload.requestCameraPermission();
        if (permission !== 'granted') return { kind: 'denied', state: permission };
        return upload.capture(mode);
      };
      void run().then(
        (outcome) => {
          finishPicking();
          handlePick(outcome, 'pick', 'camera');
        },
        () => {
          finishPicking();
          handlePick({ kind: 'failed', code: 'upload.picker_failed' }, 'pick', 'camera');
        },
      );
    },
    [finishPicking, handlePick, mayChoose, send],
  );

  const hasVideo = state.media.some((item) => item.kind === 'video');
  const canAddMore =
    state.stage === 'crop' && !hasVideo && state.media.length < LIMITS.photosPerPost;
  const addMore = useCallback(() => {
    if (pickingNow.current || live.current.stage !== 'crop') return;
    pickingNow.current = true;
    setPicking(true);
    const pick = upload.pickPostMedia();
    void pick.then(
      (outcome) => {
        finishPicking();
        handlePick(outcome, 'add', 'library');
      },
      () => {
        finishPicking();
      },
    );
  }, [finishPicking, handlePick]);

  /** Makes the files of the slides as they stand, then shows the details. */
  const prepareSlides = useCallback(() => {
    if (live.current.stage === 'pick' || preparingNow.current) return;
    preparingNow.current = true;
    setPreparing(true);
    const prepare = async (): Promise<void> => {
      const current = live.current;
      const leaving = new AbortController();
      preparation.current = leaving;
      const { signal } = leaving;
      const isOver = (): boolean => signal.aborted || !mounted.current || handedOver.current;
      const items: PreparedItem[] = [];
      const releaseItems = (): void => {
        if (items.length > 0) upload.release(items.map((item) => item.file));
      };
      for (const item of current.media) {
        if (signal.aborted) break;
        const source = pickedById.current.get(item.id);
        const photo = source?.kind === 'photo' ? source : null;
        if (photo === null && !isTextSlide(item)) continue;
        const outcome = await prepareItem(item, photo, current.ratio, signal);
        if (outcome.kind === 'ready') {
          items.push(outcome.item);
          continue;
        }
        releaseItems();
        if (isOver()) return;
        if (outcome.kind === 'rejected') {
          send({
            type: 'prepareRefused',
            reason:
              outcome.reason === 'photo_too_large' || outcome.reason === 'unsupported_format'
                ? outcome.reason
                : 'prepare_failed',
          });
        } else if (outcome.kind === 'failed') {
          send({ type: 'prepareRefused', reason: 'prepare_failed' });
        }
        return;
      }
      if (isOver()) {
        releaseItems();
        return;
      }
      releasePrepared();
      prepared.current = items;
      send({ type: 'prepared' });
      if (live.current.stage === 'details') {
        postUpload.sendAhead(
          items.map((item) => item.file),
          idOfPost(),
        );
      }
    };
    /** What an event changed while the files were made asks for it once more. */
    const isAsked = (): boolean => {
      const asked = prepareAgain.current;
      prepareAgain.current = false;
      return asked && mounted.current;
    };
    const run = async (): Promise<void> => {
      await prepare();
      if (isAsked()) await run();
    };
    void run().finally(() => {
      preparingNow.current = false;
      if (mounted.current) setPreparing(false);
    });
  }, [idOfPost, releasePrepared, send]);

  const { results } = search;
  const tagFor = useCallback(
    (resultId: string): ChosenTag | null => {
      const found = results.find((result) => tagOf(result).id === resultId);
      if (found === undefined) return null;
      const now = tagsWith(liveChosen.current, live.current.media);
      const has = now.some((tag) => tag.id === resultId);
      return has || now.length < LIMITS.tagsPerPost ? tagOf(found) : null;
    },
    [results],
  );
  const hasRoomFor = useCallback((box: StudioBox): boolean => {
    const tag = isSlideSticker(box) ? box.tag : undefined;
    const now = tagsWith(liveChosen.current, live.current.media);
    return (
      tag === undefined ||
      now.length < LIMITS.tagsPerPost ||
      now.some((other) => other.id === tag.id)
    );
  }, []);

  const author = useMemo(
    () => (me === null ? null : { name: me.name, handle: me.handle, avatar: me.avatar }),
    [me],
  );
  const { studio, edit, readyForNext } = usePostStudio({
    state,
    live,
    ui,
    liveUi,
    showUi,
    send,
    busy: preparingNow,
    mayChoose,
    nextId,
    onAddPhotos: addMore,
    author,
    tagFor,
    hasRoomFor,
  });
  const onNext = useCallback(() => {
    if (live.current.stage === 'crop' && readyForNext()) prepareSlides();
  }, [prepareSlides, readyForNext]);

  const writeDraft = useCallback((text: string) => {
    storage.set('draft:post', { text, savedAt: new Date().toISOString() });
  }, []);

  const cancelDraftTimer = useCallback(() => {
    if (draftTimer.current !== null) clearTimeout(draftTimer.current);
    draftTimer.current = null;
  }, []);

  /** Writes a draft whose timer has not fired yet. */
  const flushDraft = useCallback(() => {
    const text = pendingDraft.current;
    cancelDraftTimer();
    pendingDraft.current = null;
    if (text !== null) writeDraft(text);
  }, [cancelDraftTimer, writeDraft]);

  useEffect(() => {
    if (!inFront) flushDraft();
  }, [inFront, flushDraft]);

  const onCaptionChange = useCallback(
    (text: string) => {
      cancelDraftTimer();
      pendingDraft.current = text;
      draftTimer.current = setTimeout(() => {
        draftTimer.current = null;
        pendingDraft.current = null;
        writeDraft(text);
      }, DRAFT_SAVE_DELAY_MS);
    },
    [cancelDraftTimer, writeDraft],
  );

  const leave = useCallback(() => {
    if (presentation === 'screen') {
      goBack('/');
    } else {
      onClose.current?.();
    }
  }, [presentation]);

  const startUpload = useCallback(
    (caption: string | null, typed: string) => {
      const current = live.current;
      const picked = [...pickedById.current.values()];
      const video = current.media.find((item) => item.kind === 'video');
      const videoSource = video === undefined ? undefined : pickedById.current.get(video.id);
      let media: PostUploadJob['media'];
      if (videoSource !== undefined && videoSource.kind === 'video') {
        media = { kind: 'video', item: videoSource };
      } else {
        if (prepared.current.length === 0) return;
        media = {
          kind: 'photos',
          files: prepared.current.map((item) => item.file),
          slides: prepared.current.map((item) => item.slide),
        };
      }
      // Written before the upload begins, which takes the draft as its own.
      flushDraft();
      // One id per post, kept for every retry (D-239).
      const id = idOfPost();
      postId.current = { id, isUsed: true };
      const started = postUpload.start(
        {
          postId: id,
          caption,
          tags: tags.map((tag) => ({ targetType: tag.kind, targetId: tag.id })),
          media,
          picked,
          making: {
            media: current.media,
            ratio: current.ratio,
            slideId: liveUi.current.slideId,
            tags: liveChosen.current,
            caption: typed,
            picked: new Map(pickedById.current),
            serial: serial.current,
          },
        },
        client,
      );
      if (!started) return;
      // The controller owns the files from here: this screen never releases them.
      handedOver.current = true;
      pickedById.current.clear();
      prepared.current = [];
      if (presentation === 'screen') {
        replaceWith('/');
      } else {
        onClose.current?.();
        // The dialog opens with no URL change: over Home it only closes, since pushing Home again
        // would leave a second, hidden Home in the stack.
        if (currentPath() !== '/') navigateTo('/');
      }
      onEnded.current?.();
    },
    [client, flushDraft, idOfPost, presentation, tags],
  );

  const onPost = useCallback(
    (caption: string) => {
      if (me === null || uploadBusy || !online || paused || handedOver.current) return;
      if (live.current.stage !== 'details' || preparingNow.current) return;
      if (me.status === 'suspended') {
        send({ type: 'failure', failure: 'account_suspended' });
        return;
      }
      const trimmed = caption.trim();
      const text = trimmed === '' ? null : trimmed;
      // L-text-gate step 2, mirrored: a new account's caption and slides may not hold a link.
      const words = postWords(
        text,
        prepared.current.map((item) => item.slide),
      );
      if (words !== null && Date.now() < Date.parse(me.newAccountUntil) && containsLink(words)) {
        send({ type: 'failure', failure: 'links_not_allowed' });
        return;
      }
      startUpload(text, caption);
    },
    [me, online, paused, send, startUpload, uploadBusy],
  );

  /** Ends this post: what it holds is let go, and the person leaves. */
  const end = useCallback(() => {
    // Slides still being made for the details are not made any more.
    preparation.current?.abort();
    releasePrepared();
    releasePicked([...pickedById.current.keys()]);
    live.current = initialCreateState;
    setState(initialCreateState);
    showUi(initialStudioUi);
    // A refused post that waits for the place opens in it: the person stays here.
    if (!postUpload.isWantedBack() && !hasStudioStart()) leave();
    onEnded.current?.();
  }, [leave, releasePicked, releasePrepared, showUi]);

  const onDiscard = useCallback(() => {
    cancelDraftTimer();
    pendingDraft.current = null;
    storage.remove('draft:post');
    end();
  }, [cancelDraftTimer, end]);

  const tagged = tags.length > 0;
  const onLeave = useCallback(() => {
    const { stage, media } = live.current;
    if (stage === 'pick') {
      leave();
    } else if (!tagged && losesNothing(media)) {
      // A caption written on the way stays as the draft, as it does on the first stage.
      flushDraft();
      end();
    } else {
      // Typing and the selection stay as they are under the question.
      send({ type: 'askDiscard' });
    }
  }, [end, flushDraft, leave, send, tagged]);

  const onBack = useCallback(() => {
    const { stage, media } = live.current;
    if (stage !== 'details' || media.some((item) => item.kind === 'video')) {
      onLeave();
      return;
    }
    // The files that are made again for the details are not needed any more.
    preparation.current?.abort();
    edit({ type: 'leaveEditor' });
    send({ type: 'back' });
  }, [edit, onLeave, send]);

  useEffect(() => {
    mounted.current = true;
    const picks = pickedById.current;
    return () => {
      mounted.current = false;
      preparation.current?.abort();
      // Leaving without posting keeps the draft and releases what was picked and prepared.
      flushDraft();
      if (!handedOver.current) {
        releasePrepared();
        releasePicked([...picks.keys()]);
      }
    };
  }, [flushDraft, releasePicked, releasePrepared]);

  /** Opens the refused post that "Edit" asked for, on its details, with everything as it was (rule 9). */
  const takeBack = useCallback(() => {
    const job = postUpload.takeBack();
    if (job === null) return;
    const { making, media } = job;
    postId.current = { id: job.postId, isUsed: true };
    serial.current = making.serial;
    for (const [id, item] of making.picked) pickedById.current.set(id, item);
    prepared.current =
      media.kind === 'photos'
        ? media.files.map((file, index) => ({ file, slide: media.slides?.[index] ?? null }))
        : [];
    live.current = {
      ...initialCreateState,
      stage: 'details',
      media: making.media,
      ratio: making.ratio,
    };
    setState(live.current);
    showUi({ ...initialStudioUi, slideId: making.slideId });
    choose(making.tags);
    setDraftCaption(making.caption);
    if (making.caption !== '') writeDraft(making.caption);
  }, [choose, showUi, writeDraft]);

  /** Opens the slide something else of the app made for this post. */
  const takeStart = useCallback(() => {
    const start = takeStudioStart();
    if (start === null) return;
    const item: CreateMediaItem = {
      id: nextId('media'),
      kind: 'photo',
      previewUri: '',
      ...textSlideSize(live.current.ratio),
      durationMs: null,
      crop: null,
      slide: {
        background: start.background,
        boxes: start.layers.map((layer) => ({ ...layer, id: nextId('box') })),
      },
    };
    send({ type: 'textAdded', item });
    if (start.tag !== null) choose([start.tag]);
  }, [choose, nextId, send]);

  // Before the first paint, so the start is not seen on the way to the details.
  useLayoutEffect(() => {
    const refused = postUpload.isWantedBack();
    if (!inFront || (!refused && !hasStudioStart())) return;
    if (live.current.stage !== 'pick') send({ type: 'askDiscard' });
    // Something was made on this screen and taken away again: a caption may be left of it.
    else if (serial.current > 0) onEnded.current?.();
    else if (refused) takeBack();
    else takeStart();
  }, [inFront, send, takeBack, takeStart]);

  /** Takes a tag off, and off the slides every sticker that brought it. */
  const untag = useCallback(
    (id: string) => {
      choose(liveChosen.current.filter((tag) => tag.id !== id));
      const { media, stage } = live.current;
      const without = withoutTag(media, id);
      if (without === media) return;
      send({ type: 'untagged', media: without });
      if (stage !== 'details') return;
      // The files were drawn with the sticker on them.
      prepareAgain.current = preparingNow.current;
      preparation.current?.abort();
      const bare = without.find(
        (item) => item.slide != null && slideProblem(item.slide) === 'empty',
      );
      if (bare === undefined) {
        prepareSlides();
        return;
      }
      prepareAgain.current = false;
      send({ type: 'back' });
      showUi({ ...liveUi.current, slideId: bare.id, notice: 'emptySlide' });
    },
    [choose, prepareSlides, send, showUi],
  );

  const onToggle = useCallback(
    (id: string) => {
      const now = tagsWith(liveChosen.current, live.current.media);
      if (now.some((tag) => tag.id === id)) {
        untag(id);
        return;
      }
      const tag = tagFor(id);
      if (tag !== null) choose([...liveChosen.current, tag]);
    },
    [choose, tagFor, untag],
  );

  const onRatioChange = useCallback(
    (ratio: CreateState['ratio']) => {
      if (preparingNow.current) return;
      send({ type: 'ratio', ratio });
      edit({ type: 'refit' });
    },
    [edit, send],
  );
  const onCropChange = useCallback<CreateViewModel['onCropChange']>(
    (mediaId, crop) => {
      if (preparingNow.current) return;
      send({ type: 'crop', id: mediaId, rect: crop });
    },
    [send],
  );
  const onRemoveMedia = useCallback(
    (mediaId: string) => {
      if (preparingNow.current) return;
      send({ type: 'removed', id: mediaId });
    },
    [send],
  );
  const onKeepEditing = useCallback(() => {
    postUpload.leaveIt();
    takeStudioStart();
    send({ type: 'keepEditing' });
  }, [send]);
  const onOpenSettings = useCallback(() => {
    void links.openAppSettings();
  }, []);

  return {
    stage: state.stage,
    presentation,
    capabilities: { capture: upload.captureSupported, drop: upload.dropSupported },
    dragging,
    picking,
    media: state.media,
    ratio: state.ratio,
    draftCaption,
    tags,
    tagPicker: {
      status: search.status,
      results: search.results,
      onQueryChange: search.onQueryChange,
      onToggle,
    },
    failure: state.failure,
    preparing,
    confirmDiscard: state.confirmDiscard,
    uploadBusy,
    flags,
    onChoose,
    onCapture,
    onRatioChange,
    onCropChange,
    onRemoveMedia,
    onNext,
    onCaptionChange,
    onPost,
    losesNothing: !tagged && losesNothing(state.media),
    onBack,
    onLeave,
    onDiscard,
    onKeepEditing,
    onAddMore: canAddMore ? addMore : null,
    onOpenSettings,
    studio,
  };
}
