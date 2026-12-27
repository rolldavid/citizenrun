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
import type { PickedMedia, PickedVideo, PreparedFile, PrepareOutcome } from '@/platform/upload';
import { playHaptic } from '@/ui/haptic';

import type { CreateFailure, PostInMaking, PostUploadViewModel } from '../view-models/create.types';

import { loadFirstPicture } from './load-pictures';
import { announceFile, discardFile, requestPostTicket, sendCreatePost } from './post-requests';
import type { PostTagInput } from './post-requests';
import { postUploadState, setState } from './post-upload-state';
import { forgetWithdrawals, keepPost, withdrawPost } from './post-withdrawals';
import { sendAhead } from './send-ahead';
import type { Ahead, AheadSource } from './send-ahead';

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
  making: PostInMaking; // what Create opens again from, if the post is refused
};

type Running = {
  job: PostUploadJob;
  client: QueryClient;
  abort: AbortController;
  files: PreparedFile[] | null; // null until a video is prepared
  keys: (string | null)[]; // the key of each file the bucket took
  uploadIds: (string | null)[]; // the upload of each file the bucket took
  tickets: (UploadTicket | null)[]; // a ticket kept for a retry after a network failure
  ahead: (Ahead | null)[]; // each file as it was sent while the caption was written
  busy: boolean; // a phase is running; a second retry does nothing
  draft: DraftText | null; // the caption's draft as it stood when the job began
  mayExist: boolean; // E-POST-01 made the post, or its answer was lost: it may be on the server
  isWithdrawn: boolean; // discarded while a request ran
  session: number; // the session it was started in
  isWanted: boolean; // "Edit" was pressed: Create takes the post back as it opens
  onDiscard: () => void;
};

type Step = { kind: 'next' } | { kind: 'stop' };

const NEXT: Step = { kind: 'next' };
const STOP: Step = { kind: 'stop' };

let running: Running | null = null;
let session = 0; // raised by one at each sign-out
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

/** Stops the files that were sent ahead and have not arrived. */
function stopAhead(current: Running): void {
  for (const ahead of current.ahead) ahead?.stop();
  current.ahead = current.ahead.map(() => null);
}

/** Throws away what the bucket took of a post that was not made. */
function discardSent(current: Running): void {
  for (const uploadId of current.uploadIds) {
    if (uploadId !== null) void discardFile(uploadId);
  }
}

/** Ends the job: aborts what runs, releases its files and removes the caption's draft. */
function end(current: Running): void {
  current.abort.abort();
  stopAhead(current);
  running = null;
  releaseAll(current);
  removeDraft(current);
  setState(null);
}

/**
 * The person's own discard. A post that may have been made is deleted, now or when E-POST-01 has
 * answered; else the files the bucket took are thrown away.
 */
function discard(current: Running): void {
  if (running !== current) return;
  end(current);
  if (current.busy) current.isWithdrawn = true;
  else if (current.mayExist) withdrawPost(current.job.postId);
  else discardSent(current);
}

/** The refusals that a change of the post, or another day, can answer (rule 9). */
const EDITABLE: ReadonlySet<CreateFailure> = new Set<CreateFailure>([
  'links_not_allowed',
  'tag_not_allowed',
  'daily_limit_reached',
]);

function fail(
  current: Running,
  failure: CreateFailure,
  canRetry: boolean,
  canEdit = EDITABLE.has(failure),
): Step {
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
    onEdit: canEdit
      ? () => {
          current.isWanted = true;
        }
      : null,
    onDiscard: current.onDiscard,
  });
  return STOP;
}

/** The job was discarded, or its request aborted: nothing more is done or shown. */
function quietStop(current: Running): Step {
  current.busy = false;
  // What was sent until then goes too, unless a post may hold it. After a sign-out it is the sweep's.
  if (current.isWithdrawn && !current.mayExist && current.session === session) discardSent(current);
  return STOP;
}

function isLive(current: Running): boolean {
  return running === current && !current.abort.signal.aborted;
}

async function prepareVideo(current: Running, item: PickedVideo): Promise<Step> {
  const { onDiscard } = current;
  const ahead = current.ahead[0] ?? null;
  const show = (fraction: number): void => {
    if (isLive(current)) setState({ status: 'preparing', fraction, onDiscard });
  };
  show(ahead?.fraction() ?? 0);
  let outcome: PrepareOutcome;
  if (ahead === null) {
    outcome = await upload.prepareVideo(item, {
      onProgress: show,
      signal: current.abort.signal,
    });
  } else {
    const unwatch = ahead.watch(() => {
      show(ahead.fraction());
    });
    outcome = await ahead.prepared;
    unwatch();
    // A retry prepares the video itself.
    if (outcome.kind !== 'ready') current.ahead[0] = null;
  }
  if (!isLive(current)) return quietStop(current);
  switch (outcome.kind) {
    case 'ready':
      current.files = [outcome.file];
      current.keys = [null];
      current.uploadIds = [null];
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
  { onDiscard }: Running,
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
    onDiscard,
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
  const ahead = current.ahead[index] ?? null;
  setState(progressOf(current, files, index, ahead?.sentBytes() ?? 0));
  if (ahead !== null) {
    const unwatch = ahead.watch(() => {
      if (isLive(current)) setState(progressOf(current, files, index, ahead.sentBytes()));
    });
    const key = await ahead.sent;
    unwatch();
    if (!isLive(current)) return quietStop(current);
    current.ahead[index] = null;
    if (key !== null) {
      current.keys[index] = key;
      current.uploadIds[index] = ahead.uploadId();
      return NEXT;
    }
    // It did not arrive: it is sent here, as if for the first time.
    setState(progressOf(current, files, index, 0));
  }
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
    setState(progressOf(current, files, index, 0));
    const sent = await upload.send(file, ticket, {
      onProgress: (progress) => {
        if (isLive(current)) setState(progressOf(current, files, index, progress.sentBytes));
      },
      signal: current.abort.signal,
    });
    if (!isLive(current)) return quietStop(current);
    switch (sent.kind) {
      case 'sent':
        current.keys[index] = sent.key;
        current.uploadIds[index] = ticket.uploadId;
        // The files after it take their time; the post comes at once after the last.
        if (index < files.length - 1) void announceFile(ticket.uploadId, current.job.postId);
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

/** Whether the server said no to the post: any other failure may have come after it was made. */
function isRefusal(failure: ApiFailure): boolean {
  return failure.kind === 'api' && failure.code !== 'unavailable' && failure.code !== 'internal';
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
    current.uploadIds = current.uploadIds.map(() => null);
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
  setState(progressOf(current, files, files.length - 1, files[files.length - 1]?.size ?? 0));
  const answer = await sendCreatePost({
    id: current.job.postId,
    caption: current.job.caption,
    media: keys.map((uploadKey, index) => ({ uploadKey, slide: slides[index] ?? null })),
    tags: current.job.tags,
  });
  // Once in doubt it stays so: a later refusal says nothing of a request whose answer was lost.
  if (answer.ok || !isRefusal(answer.failure)) current.mayExist = true;
  // Live in its first answer: it enters the feed with its picture there.
  if (answer.ok && answer.value.status === 'live' && isLive(current)) {
    await loadFirstPicture(answer.value);
  }
  if (!isLive(current)) {
    // After a sign-out it is no longer this session's to delete.
    if (current.isWithdrawn && current.mayExist && current.session === session) {
      withdrawPost(current.job.postId);
    }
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
  // Whatever it was that the server would not take, a change of the post may answer it, or a new try.
  const notTaken = answer.failure.kind === 'api' && answer.failure.code === 'invalid_request';
  const { failure, canRetry } = refusal;
  fail(current, failure, notTaken || canRetry, notTaken || EDITABLE.has(failure));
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
  // A logout ends the job and forgets the session's posts, those to delete with them.
  session += 1;
  forgetWithdrawals();
  if (running !== null) end(running);
  sendAhead.stopAll();
  postUploadState.clearRecent();
}

function followSession(): void {
  presenceSubscription ??= subscribeSessionPresence(onPresenceChange);
}

export const postUpload: {
  sendAhead: (sources: readonly AheadSource[], postId: string) => void; // while the caption is still being written
  stopAhead: (sources: readonly AheadSource[]) => void; // before the files are released
  start: (job: PostUploadJob, client: QueryClient) => boolean; // false (and nothing starts) while a job exists
  getState: () => PostUploadViewModel;
  subscribe: (listener: () => void) => () => void;
  recentPostIds: () => readonly string[]; // posts this session created, newest first
  postedSeq: () => number;
  forgetPost: (postId: string) => void;
  isWantedBack: () => boolean; // "Edit" was pressed on a refused post that Create has not taken yet
  takeBack: () => PostUploadJob | null; // the refused post with its files, which are Create's again
  leaveIt: () => void; // Create keeps what it holds: the refused post stays in Home's row
  resetForTests: () => void;
} = {
  sendAhead: (sources, postId) => {
    followSession();
    sendAhead.start(sources, postId);
  },
  stopAhead: sendAhead.stop,
  start: (job, client) => {
    if (running !== null) return false;
    followSession();
    keepPost(job.postId);
    const files = job.media.kind === 'photos' ? job.media.files : null;
    const count = files?.length ?? 1;
    const sources = job.media.kind === 'photos' ? job.media.files : [job.media.item];
    const current: Running = {
      job,
      client,
      abort: new AbortController(),
      files: files === null ? null : [...files],
      keys: Array.from({ length: count }, () => null),
      uploadIds: Array.from({ length: count }, () => null),
      tickets: Array.from({ length: count }, () => null),
      ahead: sources.map((source) => sendAhead.take(source)),
      busy: false,
      draft: storage.get('draft:post'),
      mayExist: false,
      isWanted: false,
      isWithdrawn: false,
      session,
      onDiscard: () => {
        discard(current);
      },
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
  isWantedBack: () => running?.isWanted === true,
  takeBack: () => {
    const current = running;
    if (current?.isWanted !== true) return null;
    running = null;
    stopAhead(current);
    // The refused post took none of its files: they are sent again.
    discardSent(current);
    const { job } = current;
    if (job.media.kind === 'video') {
      // The file made to be sent is made again; the web sends the picked one itself.
      const kept = new Set(job.picked.map((item) => item.previewUri));
      const made = preparedFilesOf(current).filter((file) => !kept.has(file.previewUri));
      if (made.length > 0) upload.release(made);
    }
    setState(null);
    return job;
  },
  leaveIt: () => {
    if (running !== null) running.isWanted = false;
  },
  resetForTests: () => {
    if (running !== null) running.abort.abort();
    running = null;
    sendAhead.resetForTests();
    forgetWithdrawals();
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
