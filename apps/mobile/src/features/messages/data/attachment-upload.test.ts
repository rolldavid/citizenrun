import { FILE_MAX_BYTES } from '@citizenrun/shared/rooms';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { endSession } from '@/lib/session-generation';
import { upload } from '@/platform/upload';
import type { PickedFile, PickedPhoto, PickedVideo, SendOutcome } from '@/platform/upload';
import { apiError, configureTestApiClient, installApiStub, json } from '@/test/api-stub';
import type { ApiStub, StubReply } from '@/test/api-stub';
import { queryClientFake } from '@/test/platform/query-client';
import { uploadFake } from '@/test/platform/upload';

import { createAttachmentUpload, fileTypeOf } from './attachment-upload';
import type { AttachmentNotice, AttachmentUpload, AttachmentWay } from './attachment-upload';
import { localFileOf, noteSent, releaseLocalFile } from './local-files';

const UPLOADS = '/v1/uploads';
const PHOTO: PickedPhoto = {
  kind: 'photo',
  previewUri: 'blob:photo',
  width: 1200,
  height: 900,
  mimeType: 'image/jpeg',
  fileSize: 2_000,
};
const VIDEO: PickedVideo = {
  kind: 'video',
  previewUri: 'blob:video',
  width: 720,
  height: 1280,
  durationMs: 32_000,
  mimeType: 'video/mp4',
  fileSize: 900_000,
};
const FILE: PickedFile = {
  kind: 'file',
  previewUri: 'blob:file',
  name: 'Meeting agenda.pdf',
  mimeType: 'application/pdf',
  fileSize: 184_000,
};

let stub: ApiStub;
let notices: AttachmentNotice[];
let end: () => void;

function ticket(n: number): StubReply {
  return json(201, {
    uploadId: `01890000-0000-7000-8000-00000000520${String(n)}`,
    key: `incoming/fixture/${String(n)}`,
    method: 'POST',
    url: 'http://store.test/upload',
    fields: {},
    headers: {},
    maxBytes: 100_000_000,
    expiresAt: '2026-11-16T12:10:00.000Z',
  });
}
function answer(reply: (callIndex: number) => StubReply = ticket): void {
  stub.use([{ method: 'POST', path: UPLOADS, reply: (_request, at) => reply(at) }]);
}
const asked = (): unknown[] => stub.requests.map(({ body }) => body);
const releases = (): number =>
  uploadFake.calls.filter((call) => 'op' in call && call.op === 'release').length;
const settle = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

function bar(way: AttachmentWay = 'room'): AttachmentUpload {
  const attachment = createAttachmentUpload(way);
  attachment.tell((notice) => {
    notices.push(notice);
  });
  end = attachment.begin();
  return attachment;
}
const photos = (...items: (PickedPhoto | PickedVideo)[]) =>
  ({ kind: 'picked', truncated: false, items }) as const;
const file = (more: Partial<PickedFile> = {}) =>
  ({ kind: 'picked', item: { ...FILE, ...more } }) as const;

beforeEach(() => {
  vi.useFakeTimers();
  stub = installApiStub([]);
  configureTestApiClient();
  notices = [];
  answer();
});
afterEach(() => {
  end();
  queryClientFake.setOnline(true);
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('what is chosen goes up while it stands in the bar', () => {
  it('a photo, a video and a file, each from its own picker', async () => {
    const attachment = bar();
    uploadFake.scriptPick(photos(PHOTO));
    attachment.pick('photo');
    // The picker is asked in the press itself, before anything is waited for.
    expect(uploadFake.calls.at(-1)).toMatchObject({ op: 'pickAvatarPhoto' });
    await settle();
    expect(attachment.get()).toMatchObject({ kind: 'photo', status: 'ready', size: 2_000 });
    uploadFake.scriptPickVideo(photos(VIDEO));
    attachment.pick('video');
    await settle();
    expect(attachment.get()).toMatchObject({
      kind: 'video',
      status: 'ready',
      durationMs: 32_000,
    });
    uploadFake.scriptPickFile(file());
    attachment.pick('file');
    await settle();
    expect(attachment.get()).toMatchObject({
      kind: 'file',
      status: 'ready',
      name: 'Meeting agenda.pdf',
      contentType: 'application/pdf',
      size: 184_000,
      previewUri: null,
    });
    expect(asked()).toEqual([
      { kind: 'photo', purpose: 'chat', contentType: 'image/jpeg', size: 2_000 },
      { kind: 'video', purpose: 'chat', contentType: 'video/mp4', size: 900_000 },
      { kind: 'file', purpose: 'chat', contentType: 'application/pdf', size: 184_000 },
    ]);
  });

  it('a photo between two people keeps its own kind of upload, a file does not', async () => {
    const attachment = bar('direct');
    attachment.take(photos(PHOTO));
    await settle();
    attachment.take(file());
    await settle();
    expect(asked()).toMatchObject([{ purpose: 'message' }, { purpose: 'chat' }]);
  });

  it('one goes with a message: more than one is said, and another takes its place', async () => {
    const attachment = bar();
    attachment.take(photos(PHOTO, { ...PHOTO, previewUri: 'blob:other' }));
    await settle();
    expect(notices).toEqual(['onlyOne']);
    const before = releases();
    attachment.take(file());
    await settle();
    expect(releases()).toBe(before + 1);
    expect(attachment.get()?.kind).toBe('file');
  });

  it('says why nothing could be chosen, and nothing where nobody chose', async () => {
    const attachment = bar();
    attachment.take({ kind: 'cancelled' });
    attachment.take({ kind: 'denied', state: 'blocked' });
    attachment.take({ kind: 'failed', code: 'upload.failed' } as never);
    await settle();
    expect(notices).toEqual(['photosBlocked', 'unreadable']);
    expect(attachment.get()).toBeNull();
  });
});

describe('what cannot be sent is known before anything goes up', () => {
  it.each([
    ['too large', { fileSize: FILE_MAX_BYTES + 1 }, 'tooLarge'],
    ['of another kind', { name: 'setup.exe', mimeType: 'application/x-msdownload' }, 'fileType'],
    ['empty', { fileSize: 0 }, 'unreadable'],
  ] as const)('a file that is %s', async (_name, more, problem) => {
    const attachment = bar();
    attachment.take(file(more));
    await settle();
    expect(attachment.get()).toMatchObject({ status: 'refused', problem });
    expect(asked()).toEqual([]);
    attachment.takeOff();
    expect(attachment.get()).toBeNull();
  });

  it('a video that is too long', async () => {
    vi.spyOn(upload, 'prepareVideo').mockResolvedValue({
      kind: 'rejected',
      reason: 'video_too_long',
    });
    const attachment = bar();
    attachment.take(photos(VIDEO));
    await settle();
    expect(attachment.get()).toMatchObject({ status: 'refused', problem: 'tooLong' });
    expect(asked()).toEqual([]);
  });

  it('a file is known by the ending of its name, else by what the device says', () => {
    expect(fileTypeOf({ name: 'Notes.CSV', mimeType: 'application/vnd.ms-excel' })).toBe(
      'text/csv',
    );
    expect(fileTypeOf({ name: 'Notes', mimeType: 'text/plain' })).toBe('text/plain');
    expect(fileTypeOf({ name: 'notes.zip', mimeType: null })).toBeNull();
  });
});

describe('a connection that is lost', () => {
  it('is waited for, and it goes on by itself', async () => {
    queryClientFake.setOnline(false);
    const attachment = bar();
    attachment.take(file());
    await settle(60_000);
    expect(attachment.get()).toMatchObject({ status: 'waiting', problem: null });
    expect(asked()).toEqual([]);
    queryClientFake.setOnline(true);
    await settle();
    expect(attachment.get()?.status).toBe('ready');
  });

  it('while it goes up: a few tries, then a way to try again', async () => {
    const send = vi.spyOn(upload, 'send').mockResolvedValue({ kind: 'failed' } as SendOutcome);
    const attachment = bar();
    attachment.take(file());
    await settle();
    expect(attachment.get()?.status).toBe('waiting');
    await settle(20_000);
    expect(send).toHaveBeenCalledTimes(4);
    expect(attachment.get()).toMatchObject({ status: 'failed', problem: null });
    send.mockRestore();
    attachment.retry();
    await settle();
    expect(attachment.get()?.status).toBe('ready');
  });

  it('a busy server is asked again when it says so, and its refusal is told', async () => {
    answer((at) =>
      at === 0
        ? apiError(503, 'unavailable', { retryAfterSeconds: 2 })
        : apiError(503, 'uploads_paused'),
    );
    const attachment = bar();
    attachment.take(file());
    await settle();
    expect(attachment.get()?.status).toBe('uploading');
    await settle(2_000);
    expect(attachment.get()).toMatchObject({ status: 'failed', problem: 'uploads_paused' });
  });

  it('what a room does not take cannot be tried again', async () => {
    answer(() => apiError(422, 'attachment_not_allowed'));
    const attachment = bar();
    attachment.take(file());
    await settle();
    expect(attachment.get()?.status).toBe('refused');
    attachment.retry();
    await settle();
    expect(asked()).toHaveLength(1);
  });
});

describe('stopping, sending and leaving', () => {
  it('is stopped with one press, goes on with another, and is taken off once it stands', async () => {
    let signal: AbortSignal | null = null;
    const send = vi.spyOn(upload, 'send').mockImplementation((_file, _ticket, options) => {
      signal = options.signal;
      options.onProgress({ sentBytes: 46_000, totalBytes: 184_000 });
      return new Promise(() => undefined);
    });
    const attachment = bar();
    attachment.take(file());
    await settle();
    expect(attachment.get()).toMatchObject({ status: 'uploading', progress: 0.25 });
    attachment.takeOff();
    expect(signal).toMatchObject({ aborted: true });
    expect(attachment.get()).toMatchObject({ status: 'stopped', name: 'Meeting agenda.pdf' });
    expect(attachment.handOff('m1')).toBeNull();
    send.mockRestore();
    attachment.retry();
    await settle();
    expect(attachment.get()?.status).toBe('ready');
    attachment.takeOff();
    expect(attachment.get()).toBeNull();
  });

  it('is handed to one message, which keeps it on the device until others were sent', async () => {
    const attachment = bar();
    attachment.take(file());
    expect(attachment.handOff('m1')).toBeNull();
    await settle();
    expect(attachment.handOff('m1')).toMatchObject({
      kind: 'file',
      name: 'Meeting agenda.pdf',
      uploadId: '01890000-0000-7000-8000-000000005200',
      uploadKey: 'incoming/fixture/0',
    });
    expect(attachment.get()).toBeNull();
    expect(attachment.handOff('m1')).toBeNull();
    expect(localFileOf('m1')).toMatchObject({ uri: 'blob:file', size: 184_000 });
    noteSent('m1');
    for (let n = 2; n <= 7; n += 1) {
      attachment.take(file());
      await settle();
      attachment.handOff(`m${String(n)}`);
      noteSent(`m${String(n)}`);
    }
    expect(localFileOf('m1')).toBeNull();
    expect(localFileOf('m2')).not.toBeNull();
    releaseLocalFile('m2');
    expect(localFileOf('m2')).toBeNull();
  });

  it('goes with the session: nothing is sent by itself, and nothing stays', async () => {
    const attachment = bar();
    attachment.take(file());
    await settle();
    attachment.handOff('kept');
    queryClientFake.setOnline(false);
    attachment.take(file());
    await settle();
    expect(attachment.get()?.status).toBe('waiting');
    endSession();
    expect(attachment.get()).toBeNull();
    expect(localFileOf('kept')).toBeNull();
    queryClientFake.setOnline(true);
    await settle(60_000);
    expect(asked()).toHaveLength(1);
  });

  it('goes with the bar, also when the picker answers after that', async () => {
    const attachment = bar();
    uploadFake.scriptPickFile(file());
    attachment.pick('file');
    end();
    await settle();
    expect(attachment.get()).toBeNull();
    expect(releases()).toBe(1);
    expect(asked()).toEqual([]);
  });
});

describe('what is chosen for a private chat', () => {
  it('is made ready, and nothing of it is asked or sent', async () => {
    const attachment = bar('private');
    attachment.take(photos(PHOTO));
    await settle();
    // Written anew, as every photo is: without its place and its camera.
    expect(uploadFake.calls.some((call) => 'op' in call && call.op === 'preparePhoto')).toBe(true);
    expect(attachment.get()).toMatchObject({ kind: 'photo', status: 'ready', size: 2_000 });
    expect(attachment.handOff('m1')).toBeNull();
    expect(attachment.handOver('m1')).toMatchObject({ kind: 'photo', contentType: 'image/jpeg' });
    expect(attachment.get()).toBeNull();
    expect(stub.requests).toEqual([]);
  });

  it('may be a file of any type, also of one without a name for it', async () => {
    const attachment = bar('private');
    uploadFake.scriptPickFile(file({ name: 'setup.exe', mimeType: null }));
    attachment.pick('file');
    await settle();
    expect(attachment.get()).toMatchObject({
      status: 'ready',
      contentType: 'application/octet-stream',
    });
    attachment.take(file({ name: 'plan.dwg', mimeType: 'image/vnd.dwg' }));
    await settle();
    expect(attachment.handOver('m2')).toMatchObject({ contentType: 'image/vnd.dwg' });
    expect(stub.requests).toEqual([]);
  });

  it('is refused where it is too large, and waits for no connection', async () => {
    queryClientFake.setOnline(false);
    const attachment = bar('private');
    attachment.take(file({ fileSize: 26 * 1024 * 1024 }));
    await settle();
    expect(attachment.get()).toMatchObject({ status: 'refused', problem: 'tooLarge' });
    expect(attachment.handOver('m3')).toBeNull();
    attachment.take(file());
    await settle();
    expect(attachment.get()).toMatchObject({ status: 'ready' });
  });

  it('has a name only where it is a file: that of a photo or a video tells its day', async () => {
    const attachment = bar('private');
    attachment.take(photos(PHOTO));
    await settle();
    expect(attachment.handOver('m4')).toMatchObject({ kind: 'photo', name: null });
    attachment.take(photos(VIDEO));
    await settle();
    expect(attachment.handOver('m5')).toMatchObject({ kind: 'video', name: null });
    attachment.take(file());
    await settle();
    expect(attachment.handOver('m6')).toMatchObject({ name: 'Meeting agenda.pdf' });
  });

  it('a video is emptied of what it tells, and has a still made here', async () => {
    uploadFake.scriptStill({
      kind: 'photo',
      contentType: 'image/jpeg',
      size: 900,
      width: 320,
      height: 180,
      durationMs: null,
      previewUri: 'fixture://still',
    });
    const attachment = bar('private');
    attachment.take(photos(VIDEO));
    await settle();
    expect(uploadFake.calls).toContainEqual({ op: 'plainVideo', kind: 'video', size: null });
    expect(attachment.handOver('m7')?.still).toEqual({ uri: 'fixture://still', size: 900 });
    // An ordinary one is the server's to look at.
    const other = bar('room');
    const before = uploadFake.calls.length;
    other.take(photos(VIDEO));
    await settle();
    const ops = uploadFake.calls.slice(before).map((call) => ('op' in call ? call.op : null));
    expect(ops).not.toContain('plainVideo');
    expect(ops).not.toContain('stillOf');
  });

  it('one that cannot be emptied is not sent as a video', async () => {
    uploadFake.scriptVideoRejection('not_plain');
    const attachment = bar('private');
    attachment.take(photos(VIDEO));
    await settle();
    expect(attachment.get()).toMatchObject({ status: 'refused', problem: 'notPlain' });
    expect(attachment.handOver('m8')).toBeNull();
  });

  it('leaves no copy of the picker behind, which an ordinary one does not touch', async () => {
    const attachment = bar('private');
    attachment.take(photos(PHOTO));
    await settle();
    attachment.takeOff();
    const source = { previewUri: PHOTO.previewUri, withPicked: true };
    expect(uploadFake.released()).toContainEqual(source);
    const before = uploadFake.released().length;
    const other = bar('room');
    other.take(photos(PHOTO));
    await settle();
    other.takeOff();
    expect(uploadFake.released().slice(before)).toContainEqual({ ...source, withPicked: false });
  });
});
