import { assertNever } from '@citizenrun/shared';
import type { ErrorCode, UploadTicket } from '@citizenrun/shared';
import type { SlideDesign } from '@citizenrun/shared/slide';
import { getGetPostQueryKey } from '@citizenrun/shared/api';
import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';

import { requestNudge } from '@/features/nudges';
import { getSessionPresence, subscribeSessionPresence } from '@/lib/session-state';
import { failureCode } from '@/lib/view-models/query';
import type { ApiFailure } from '@/lib/view-models/query';
import { storage } from '@/platform/storage';
import type { DraftText } from '@/platform/storage';
import { upload } from '@/platform/upload';
import type { PickedMedia, PickedVideo, PreparedFile } from '@/platform/upload';
import { playHaptic } from '@/ui/haptic';

import type { CreateFailure, PostUploadViewModel } from '../view-models/create.types';

import { requestPostTicket, sendCreatePost } from './post-requests';
import type { PostTagInput } from './post-requests';
import { postUploadState, setState } from './post-upload-state';

// The upload that outlives Create (SCR-create rules 3, 4 and 9; PM-upload-post-media). Module-level
// state, alive for the app's lifetime. Nothing of a job is logged: the caption and the words of slides
// live only in the job and the draft, and no file, URI or key reaches a log or an error report.

export type PostUploadJob = {
  postId: string; // newId(), made once by the create view-model and kept for every retry (D-239)
  caption: string | null;
  tags: readonly PostTagInput[];
  media:
    | {
        kind: 'photos';
        files: readonly PreparedFile[];
        // The design of the words drawn on each file, by its place; null, or no list, for none (D-1084)
        slides?: readonly (SlideDesign | null)[];
      }
    | { kind: 'video'; item: PickedVideo };
  picked: readonly PickedMedia[]; // released when the job ends
};

type Running = {
  job: PostUploadJob;
  client: QueryClient;
  abort: AbortController;
  files: PreparedFile[] | null; // null until a video is prepared
  keys: (string | null)[]; // the key of each file the bucket took
  tickets: (UploadTicket | null)[]; // a ticket kept for a retry after a network failure
  busy: boolean; // a phase is running; a second retry does nothing
  draft: DraftText | null; // the caption's draft as it stood when the job began
};

type Step = { kind: 'next' } | { kind: 'stop' };

const NEXT: Step = { kind: 'next' };
const STOP: Step = { kind: 'stop' };

let running: Running | null = null;
let presenceSubscription: (() => void) | null = null;

function preparedFilesOf(current: Running): readonly PreparedFile[] {
  if (current.files !== null) return current.files;
  return current.job.media.kind === 'photos' ? current.job.media.files : [];
}

/** Frees every picked item and prepared file of the job. */
function releaseAll(current: Running): void {
  upload.release([...current.job.picked, ...preparedFilesOf(current)]);
}

/** Whether the caption's draft on the device is still the job's own, and not one written since. */
function holdsDraft(current: Running): boolean {
  const draft = storage.get('draft:post');
  return (
    draft !== null && draft.text === current.draft?.text && draft.savedAt === current.draft.savedAt
  );
}

function removeDraft(current: Running): void {
  if (holdsDraft(current)) storage.remove('draft:post');
}

/** The draft of the next post's caption: that of a post being sent stays its own until the post ends. */
export function nextPostDraft(): string {
  if (running !== null && holdsDraft(running)) return '';
  return storage.get('draft:post')?.text ?? '';
}

/** Ends the job: aborts what runs, releases its files and removes the caption's draft. */
function discard(current: Running): void {
  if (running !== current) return;
  current.abort.abort();
  running = null;
  releaseAll(current);
  removeDraft(current);
  setState(null);
}

function fail(current: Running, failure: CreateFailure, canRetry: boolean): Step {
  current.busy = false;
  if (running !== current) return STOP;
  setState({
    status: 'failed',
    failure,
    onRetry: canRetry
      ? () => {
          resume(current);
        }
      : null,
    onDiscard: () => {
      discard(current);
    },
  });
  return STOP;
}

/** The job was discarded, or its request aborted: nothing more is done or shown. */
function quietStop(current: Running): Step {
  current.busy = false;
  return STOP;
}

function isLive(current: Running): boolean {
  return running === current && !current.abort.signal.aborted;
}

async function prepareVideo(current: Running, item: PickedVideo): Promise<Step> {
  setState({ status: 'preparing', fraction: 0 });
  const outcome = await upload.prepareVideo(item, {
    onProgress: (fraction) => {
      if (isLive(current)) setState({ status: 'preparing', fraction });
    },
    signal: current.abort.signal,
  });
  if (!isLive(current)) return quietStop(current);
  switch (outcome.kind) {
    case 'ready':
      current.files = [outcome.file];
      current.keys = [null];
      current.tickets = [null];
      return NEXT;
    case 'rejected':
      return fail(current, outcome.reason, false);
    case 'failed':
      return fail(current, 'prepare_failed', true);
    case 'cancelled':
      return quietStop(current);
    default:
      return assertNever(outcome);
  }
}

/** E-UPL-01's refusals that no retry can change, with the failure each shows. */
const TICKET_REFUSALS: ReadonlyMap<ErrorCode, CreateFailure> = new Map([
  ['uploads_paused', 'uploads_paused'],
  ['web_video_paused', 'web_video_paused'],
  ['daily_limit_reached', 'daily_limit_reached'],
  ['account_suspended', 'account_suspended'],
]);

/** E-POST-01's refusals that no retry can change, with the failure each shows. */
const POST_REFUSALS: ReadonlyMap<ErrorCode, CreateFailure> = new Map([
  ['posting_paused', 'posting_paused'],
  ['daily_limit_reached', 'daily_limit_reached'],
  ['links_not_allowed', 'links_not_allowed'],
  ['tag_not_allowed', 'tag_not_allowed'],
  ['tag_target_not_found', 'tag_not_allowed'],
  ['account_suspended', 'account_suspended'],
]);

/** The failure of a refused or failed E-UPL-01, with whether a retry can succeed. */
function ticketFailure(
  failure: ApiFailure,
  file: PreparedFile,
): { failure: CreateFailure; canRetry: boolean } | null {
  if (failure.kind === 'aborted') return null;
  const code: ErrorCode = failureCode(failure);
  const refused = TICKET_REFUSALS.get(code);
  if (refused !== undefined) return { failure: refused, canRetry: false };
  if (code === 'upload_too_large') {
    return {
      failure: file.kind === 'photo' ? 'photo_too_large' : 'video_too_large',
      canRetry: false,
    };
  }
  if (code === 'rate_limited') return { failure: 'rate_limited', canRetry: true };
  if (code === 'unavailable' || code === 'internal') {
    return { failure: 'upload_failed', canRetry: true };
  }
  return { failure: 'generic', canRetry: false };
}

function progressOf(
  files: readonly PreparedFile[],
  index: number,
  sentOfCurrent: number,
): PostUploadViewModel {
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0);
  const doneBytes = files.slice(0, index).reduce((sum, file) => sum + file.size, 0);
  return {
    status: 'uploading',
    current: index + 1,
    total: files.length,
    sentBytes: doneBytes + sentOfCurrent,
    totalBytes,
  };
}

function isUnexpired(ticket: UploadTicket): boolean {
  return Date.now() < Date.parse(ticket.expiresAt);
}

/** Sends one file under its ticket, renewing an expired ticket once (PM-upload's caller rule). */
async function sendFile(
  current: Running,
  files: readonly PreparedFile[],
  index: number,
): Promise<Step> {
  const file = files[index];
  if (file === undefined) return fail(current, 'generic', false);
  let renewed = false;
  setState(progressOf(files, index, 0));
  for (;;) {
    let ticket = current.tickets[index] ?? null;
    current.tickets[index] = null;
    if (ticket === null || !isUnexpired(ticket)) {
      const answer = await requestPostTicket(file);
      if (!isLive(current)) return quietStop(current);
      if (!answer.ok) {
        const refusal = ticketFailure(answer.failure, file);
        if (refusal === null) return quietStop(current);
        return fail(current, refusal.failure, refusal.canRetry);
      }
      ticket = answer.value;
    }
    setState(progressOf(files, index, 0));
    const sent = await upload.send(file, ticket, {
      onProgress: (progress) => {
        if (isLive(current)) setState(progressOf(files, index, progress.sentBytes));
      },
      signal: current.abort.signal,
    });
    if (!isLive(current)) return quietStop(current);
    switch (sent.kind) {
      case 'sent':
        current.keys[index] = sent.key;
        return NEXT;
      case 'expired':
        if (renewed) return fail(current, 'upload_failed', true);
        renewed = true;
        continue;
      case 'refused':
        return fail(current, 'upload_failed', true);
      case 'failed':
        // A network failure retries with the same ticket while it lasts.
        current.tickets[index] = ticket;
        return fail(current, 'upload_failed', true);
      case 'cancelled':
        return quietStop(current);
      default:
        return assertNever(sent);
    }
  }
}

function succeed(current: Running): void {
  current.busy = false;
  if (running !== current) return;
  running = null;
  postUploadState.recordPost(current.job.postId);
  removeDraft(current);
  releaseAll(current);
  setState(null);
}

/** The failure of a refused or failed E-POST-01, with whether a retry can succeed. */
function createFailure(
  current: Running,
  failure: ApiFailure,
): { failure: CreateFailure; canRetry: boolean } | null {
  if (failure.kind === 'aborted') return null;
  if (failure.kind === 'network') return { failure: 'generic', canRetry: true };
  const { code } = failure;
  const refused = POST_REFUSALS.get(code);
  if (refused !== undefined) return { failure: refused, canRetry: false };
  if (code === 'upload_invalid') {
    // The retry sends every file again with new tickets.
    current.keys = current.keys.map(() => null);
    current.tickets = current.tickets.map(() => null);
    return { failure: 'upload_failed', canRetry: true };
  }
  if (code === 'rate_limited') return { failure: 'rate_limited', canRetry: true };
  if (code === 'unavailable' || code === 'internal') {
    // The retry repeats E-POST-01 with the same id, which the API answers once (D-239).
    return { failure: 'generic', canRetry: true };
  }
  return { failure: 'generic', canRetry: false };
}

async function createPost(current: Running, files: readonly PreparedFile[]): Promise<void> {
  const keys = current.keys.filter((key): key is string => key !== null);
  if (keys.length !== files.length) {
    fail(current, 'upload_failed', true);
    return;
  }
  const { media } = current.job;
  const slides = media.kind === 'photos' ? (media.slides ?? []) : [];
  setState(progressOf(files, files.length - 1, files[files.length - 1]?.size ?? 0));
  const answer = await sendCreatePost({
    id: current.job.postId,
    caption: current.job.caption,
    media: keys.map((uploadKey, index) => ({ uploadKey, slide: slides[index] ?? null })),
    tags: current.job.tags,
  });
  if (!isLive(current)) {
    quietStop(current);
    return;
  }
  if (answer.ok) {
    // E-POST-01's 201, or the 200 of a repeat of the same id: the one publication's first answer here.
    // A published post is felt once, here (DS-haptics).
    playHaptic('success');
    requestNudge('after_post', '/create');
    current.client.setQueryData(getGetPostQueryKey(current.job.postId), answer.value);
    succeed(current);
    return;
  }
  const refusal = createFailure(current, answer.failure);
  if (refusal === null) {
    quietStop(current);
    return;
  }
  fail(current, refusal.failure, refusal.canRetry);
}

/** Runs the job from the step that has not finished: prepare, send each file, create. */
async function run(current: Running): Promise<void> {
  if (current.busy || running !== current) return;
  current.busy = true;
  const { media } = current.job;
  if (media.kind === 'video' && current.files === null) {
    const prepared = await prepareVideo(current, media.item);
    if (prepared.kind === 'stop') return;
  }
  const files = preparedFilesOf(current);
  if (files.length === 0) {
    fail(current, 'generic', false);
    return;
  }
  for (let index = 0; index < files.length; index += 1) {
    if (current.keys[index] !== null && current.keys[index] !== undefined) continue;
    const step = await sendFile(current, files, index);
    if (step.kind === 'stop') return;
  }
  await createPost(current, files);
}

function resume(current: Running): void {
  void run(current);
}

function onPresenceChange(): void {
  if (getSessionPresence() !== 'absent') return;
  // A logout ends the job and forgets the session's posts.
  if (running !== null) discard(running);
  postUploadState.clearRecent();
}

export const postUpload: {
  start: (job: PostUploadJob, client: QueryClient) => boolean; // false (and nothing starts) while a job exists
  getState: () => PostUploadViewModel;
  subscribe: (listener: () => void) => () => void;
  recentPostIds: () => readonly string[]; // posts this session created, newest first
  postedSeq: () => number;
  forgetPost: (postId: string) => void;
  resetForTests: () => void;
} = {
  start: (job, client) => {
    if (running !== null) return false;
    presenceSubscription ??= subscribeSessionPresence(onPresenceChange);
    const files = job.media.kind === 'photos' ? job.media.files : null;
    const count = files?.length ?? 1;
    const current: Running = {
      job,
      client,
      abort: new AbortController(),
      files: files === null ? null : [...files],
      keys: Array.from({ length: count }, () => null),
      tickets: Array.from({ length: count }, () => null),
      busy: false,
      draft: storage.get('draft:post'),
    };
    running = current;
    // The first phase sets the row's state before its first await, so the row shows at once.
    resume(current);
    return true;
  },
  getState: postUploadState.getState,
  subscribe: postUploadState.subscribe,
  recentPostIds: postUploadState.recentPostIds,
  postedSeq: postUploadState.postedSeq,
  forgetPost: postUploadState.forgetPost,
  resetForTests: () => {
    if (running !== null) running.abort.abort();
    running = null;
    postUploadState.resetForTests();
    presenceSubscription?.();
    presenceSubscription = null;
  },
};

/** The upload row's state, the posts this session created (newest first) and the count of posts made. */
export function usePostUpload(): {
  state: PostUploadViewModel;
  recentPostIds: readonly string[];
  postedSeq: number;
} {
  const current = useSyncExternalStore(
    postUpload.subscribe,
    postUpload.getState,
    postUpload.getState,
  );
  const recentPostIds = useSyncExternalStore(
    postUpload.subscribe,
    postUpload.recentPostIds,
    postUpload.recentPostIds,
  );
  const postedSeq = useSyncExternalStore(
    postUpload.subscribe,
    postUpload.postedSeq,
    postUpload.postedSeq,
  );
  return { state: current, recentPostIds, postedSeq };
}
