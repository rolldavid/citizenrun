import { containsLink, LIMITS, newId } from '@citizenrun/shared';
import type { FlagState } from '@citizenrun/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { useMe } from '@/features/system';
import { currentPath, goBack, navigateTo, replaceWith } from '@/lib/navigation';
import { useIsOnline } from '@/lib/view-models/query';
import { links } from '@/platform/links';
import { storage } from '@/platform/storage';
import { upload } from '@/platform/upload';
import type {
  CropRect,
  PickOutcome,
  PickedMedia,
  PickedPhoto,
  PreparedFile,
} from '@/platform/upload';

import { postUpload, usePostUpload } from '../data/post-upload';
import type { PostUploadJob } from '../data/post-upload';
import { useTagSearch } from '../data/tag-search';

import { createReducer, initialCreateState } from './create.machine';
import type { CreateEvent, CreateState } from './create.machine';
import type { ChosenTag, CreateMediaItem, CreateViewModel, TagResult } from './create.types';

/** How long after the last keystroke the caption's draft is written. */
export const DRAFT_SAVE_DELAY_MS = 500;

/** A switch as it reads before Me has loaded: nothing is offered until it has. */
const UNKNOWN_FLAG: FlagState = { enabled: true, message: null };

type PickSource = 'library' | 'camera';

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
}): CreateViewModel {
  const { presentation } = input;
  const { me } = useMe();
  const client = useQueryClient();
  const online = useIsOnline();
  const uploadState = usePostUpload().state;
  const uploadBusy = uploadState !== null;
  const search = useTagSearch();

  const [state, setState] = useState<CreateState>(initialCreateState);
  const live = useRef<CreateState>(initialCreateState);
  const [picking, setPicking] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const [tags, setTags] = useState<readonly ChosenTag[]>([]);
  const [draftCaption] = useState(() => storage.get('draft:post')?.text ?? '');

  // The picked file of each item, by item id; the files "Next" prepared; the post's one id.
  const pickedById = useRef(new Map<string, PickedMedia>());
  const prepared = useRef<readonly PreparedFile[]>([]);
  const postId = useRef<string | null>(null);
  const serial = useRef(0);
  const handedOver = useRef(false);
  const mounted = useRef(true);
  const pickingNow = useRef(false);
  const preparingNow = useRef(false);
  const draftTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingDraft = useRef<string | null>(null);
  const onClose = useRef(input.onClose);

  useEffect(() => {
    onClose.current = input.onClose;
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

  const releasePrepared = useCallback(() => {
    const files = prepared.current;
    prepared.current = [];
    if (files.length > 0) upload.release(files);
  }, []);

  const releasePicked = useCallback((ids: readonly string[]) => {
    const items: PickedMedia[] = [];
    for (const id of ids) {
      const item = pickedById.current.get(id);
      if (item === undefined) continue;
      pickedById.current.delete(id);
      items.push(item);
    }
    if (items.length > 0) upload.release(items);
  }, []);

  /** Runs one event through the machine; the picked files the new state no longer holds are released. */
  const send = useCallback(
    (event: CreateEvent): CreateState => {
      const before = live.current;
      const next = createReducer(before, event);
      if (next === before) return next;
      live.current = next;
      setState(next);
      const kept = new Set(next.media.map((item) => item.id));
      releasePicked([...pickedById.current.keys()].filter((id) => !kept.has(id)));
      // Prepared files hold the crops of the details stage only.
      if (before.stage === 'details' && next.stage !== 'details') releasePrepared();
      return next;
    },
    [releasePicked, releasePrepared],
  );

  const itemsOf = useCallback((picked: readonly PickedMedia[]): CreateMediaItem[] => {
    return picked.map((item) => {
      serial.current += 1;
      const id = `media-${String(serial.current)}`;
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
  }, []);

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
          return;
        }
        case 'invalid_selection':
          send({ type: 'invalid', reason: outcome.reason });
          return;
        case 'denied':
          send({ type: 'denied', source, state: outcome.state });
          return;
        case 'failed':
          send({ type: 'failure', failure: 'prepare_failed' });
          return;
        case 'cancelled':
        case 'unsupported':
          return;
        default:
          outcome satisfies never;
      }
    },
    [flags.webVideoOpen.enabled, itemsOf, send],
  );

  const handleDrop = useCallback(
    (outcome: PickOutcome) => {
      if (live.current.stage === 'pick') handlePick(outcome, 'pick', 'library');
      else if (outcome.kind === 'picked') upload.release(outcome.items);
    },
    [handlePick],
  );
  const { dragging } = upload.useFileDrop({
    enabled: presentation === 'dialog' && state.stage === 'pick',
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
    if (pickingNow.current) return;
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

  const onNext = useCallback(() => {
    const current = live.current;
    if (current.stage !== 'crop' || preparingNow.current) return;
    preparingNow.current = true;
    setPreparing(true);
    const prepare = async (): Promise<void> => {
      const files: PreparedFile[] = [];
      for (const item of current.media) {
        const source = pickedById.current.get(item.id);
        if (source === undefined || source.kind !== 'photo') continue;
        const photo: PickedPhoto = source;
        const outcome = await upload.preparePhoto(photo, {
          crop: cropRectFor(item, current.ratio),
        });
        if (outcome.kind === 'ready') {
          files.push(outcome.file);
          continue;
        }
        if (files.length > 0) upload.release(files);
        if (!mounted.current) return;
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
      if (!mounted.current || handedOver.current) {
        if (files.length > 0) upload.release(files);
        return;
      }
      releasePrepared();
      prepared.current = files;
      send({ type: 'prepared' });
    };
    void prepare().finally(() => {
      preparingNow.current = false;
      if (mounted.current) setPreparing(false);
    });
  }, [releasePrepared, send]);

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
    (caption: string | null) => {
      const current = live.current;
      const picked = [...pickedById.current.values()];
      const video = current.media.find((item) => item.kind === 'video');
      const videoSource = video === undefined ? undefined : pickedById.current.get(video.id);
      let media: PostUploadJob['media'];
      if (videoSource !== undefined && videoSource.kind === 'video') {
        media = { kind: 'video', item: videoSource };
      } else {
        if (prepared.current.length === 0) return;
        media = { kind: 'photos', files: prepared.current };
      }
      // One id per post, kept for every retry (D-239).
      postId.current ??= newId();
      const started = postUpload.start(
        {
          postId: postId.current,
          caption,
          tags: tags.map((tag) => ({ targetType: tag.kind, targetId: tag.id })),
          media,
          picked,
        },
        client,
      );
      if (!started) return;
      // The controller owns the files from here: this screen never releases them.
      handedOver.current = true;
      pickedById.current.clear();
      prepared.current = [];
      flushDraft();
      if (presentation === 'screen') {
        replaceWith('/');
      } else {
        onClose.current?.();
        // The dialog opens with no URL change: over Home it only closes, since pushing Home again
        // would leave a second, hidden Home in the stack.
        if (currentPath() !== '/') navigateTo('/');
      }
    },
    [client, flushDraft, presentation, tags],
  );

  const onPost = useCallback(
    (caption: string) => {
      if (me === null || uploadBusy || !online || paused || handedOver.current) return;
      if (live.current.stage !== 'details') return;
      if (me.status === 'suspended') {
        send({ type: 'failure', failure: 'account_suspended' });
        return;
      }
      const trimmed = caption.trim();
      const text = trimmed === '' ? null : trimmed;
      // L-text-gate step 2, mirrored: a new account's caption may not hold a link.
      if (text !== null && Date.now() < Date.parse(me.newAccountUntil) && containsLink(text)) {
        send({ type: 'failure', failure: 'links_not_allowed' });
        return;
      }
      startUpload(text);
    },
    [me, online, paused, send, startUpload, uploadBusy],
  );

  const onBack = useCallback(() => {
    if (live.current.stage === 'pick') {
      leave();
      return;
    }
    send({ type: 'back' });
  }, [leave, send]);

  const onDiscard = useCallback(() => {
    cancelDraftTimer();
    pendingDraft.current = null;
    releasePrepared();
    releasePicked([...pickedById.current.keys()]);
    storage.remove('draft:post');
    live.current = initialCreateState;
    setState(initialCreateState);
    leave();
  }, [cancelDraftTimer, leave, releasePicked, releasePrepared]);

  useEffect(() => {
    mounted.current = true;
    const picks = pickedById.current;
    return () => {
      mounted.current = false;
      // Leaving without posting keeps the draft and releases what was picked and prepared.
      flushDraft();
      if (!handedOver.current) {
        releasePrepared();
        releasePicked([...picks.keys()]);
      }
    };
  }, [flushDraft, releasePicked, releasePrepared]);

  const { results } = search;
  const onToggle = useCallback(
    (id: string) => {
      setTags((chosen) => {
        if (chosen.some((tag) => tag.id === id)) return chosen.filter((tag) => tag.id !== id);
        if (chosen.length >= LIMITS.tagsPerPost) return chosen;
        const found = results.find((result) => tagOf(result).id === id);
        return found === undefined ? chosen : [...chosen, tagOf(found)];
      });
    },
    [results],
  );

  const onRatioChange = useCallback(
    (ratio: CreateState['ratio']) => {
      send({ type: 'ratio', ratio });
    },
    [send],
  );
  const onCropChange = useCallback<CreateViewModel['onCropChange']>(
    (mediaId, crop) => {
      send({ type: 'crop', id: mediaId, rect: crop });
    },
    [send],
  );
  const onRemoveMedia = useCallback(
    (mediaId: string) => {
      send({ type: 'removed', id: mediaId });
    },
    [send],
  );
  const onKeepEditing = useCallback(() => {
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
    onBack,
    onDiscard,
    onKeepEditing,
    onAddMore: canAddMore ? addMore : null,
    onOpenSettings,
  };
}
