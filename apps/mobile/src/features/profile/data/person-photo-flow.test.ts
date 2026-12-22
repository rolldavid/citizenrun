import { ApiError } from '@citizenrun/shared';
import type { CreateUploadBody, PersonDetail, UploadTicket } from '@citizenrun/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { PickedPhoto, PreparedFile } from '@/platform/upload/types';
import { upload, uploadFake } from '@/test/platform/upload';

import { personOfficeholder } from '../view-models/person.fixtures';

import { runPersonPhotoFlow } from './person-photo-flow';
import type { PersonPhotoFlowDeps } from './person-photo-flow';

const PERSON: PersonDetail = (() => {
  if (personOfficeholder.status !== 'ready') throw new Error('the fixture is not a ready state');
  return personOfficeholder.data.person;
})();

const SENT_KEY = 'incoming/u/x.jpg';

function picked(width: number, height: number): PickedPhoto {
  return {
    kind: 'photo',
    previewUri: 'file:///fixture/picked.jpg',
    width,
    height,
    mimeType: 'image/jpeg',
    fileSize: 2_000_000,
  };
}

const FILE: PreparedFile = {
  kind: 'photo',
  contentType: 'image/jpeg',
  size: 812345,
  width: 1080,
  height: 1080,
  durationMs: null,
  previewUri: 'file:///fixture/prepared.jpg',
};

function ticket(n: number): UploadTicket {
  return {
    uploadId: `01890000-0000-7000-8000-00000000770${String(n)}`,
    key: SENT_KEY,
    method: 'PUT',
    url: 'https://store.example.test/fixture',
    fields: {},
    headers: {},
    maxBytes: 5_000_000,
    expiresAt: '2027-04-10T15:05:00.000Z',
  };
}

type Recorded = {
  tickets: CreateUploadBody[];
  attached: [string, string][];
};

function deps(
  options: {
    createUpload?: (body: CreateUploadBody) => Promise<UploadTicket>;
    setPersonPhoto?: (personId: string, uploadKey: string) => Promise<PersonDetail>;
  } = {},
): PersonPhotoFlowDeps & { recorded: Recorded } {
  const recorded: Recorded = { tickets: [], attached: [] };
  return {
    recorded,
    upload,
    createUpload: (body) => {
      recorded.tickets.push(body);
      return options.createUpload?.(body) ?? Promise.resolve(ticket(recorded.tickets.length));
    },
    setPersonPhoto: (personId, uploadKey) => {
      recorded.attached.push([personId, uploadKey]);
      return options.setPersonPhoto?.(personId, uploadKey) ?? Promise.resolve(PERSON);
    },
  };
}

function run(flowDeps: PersonPhotoFlowDeps) {
  return runPersonPhotoFlow(flowDeps, 'p1', {
    onProgress: () => undefined,
    signal: new AbortController().signal,
  });
}

function pickPhoto(item: PickedPhoto): void {
  uploadFake.scriptPick({ kind: 'picked', items: [item], truncated: false });
}

afterEach(() => {
  vi.restoreAllMocks();
  uploadFake.reset();
});

describe('runPersonPhotoFlow', () => {
  it('crops the centred square of a landscape photo', async () => {
    const prepare = vi.spyOn(upload, 'preparePhoto');
    pickPhoto(picked(4000, 3000));
    await run(deps());
    expect(prepare).toHaveBeenCalledWith(expect.anything(), {
      crop: { originX: 500, originY: 0, width: 3000, height: 3000 },
    });
  });

  it('crops the centred square of a portrait photo', async () => {
    const prepare = vi.spyOn(upload, 'preparePhoto');
    pickPhoto(picked(3000, 4001));
    await run(deps());
    expect(prepare).toHaveBeenCalledWith(expect.anything(), {
      crop: { originX: 0, originY: 500, width: 3000, height: 3000 },
    });
  });

  it('asks for a person_photo ticket with the prepared size', async () => {
    pickPhoto(picked(1200, 1200));
    uploadFake.scriptPrepare({ kind: 'ready', file: FILE });
    const flow = deps();
    await run(flow);
    expect(flow.recorded.tickets).toEqual([
      { kind: 'photo', purpose: 'person_photo', contentType: 'image/jpeg', size: 812345 },
    ]);
  });

  it('attaches the sent key', async () => {
    pickPhoto(picked(1200, 1200));
    uploadFake.scriptSend({ kind: 'sent', key: SENT_KEY });
    const flow = deps();
    const result = await run(flow);
    expect(flow.recorded.attached).toEqual([['p1', SENT_KEY]]);
    expect(result).toEqual({ kind: 'done', person: PERSON });
  });

  it('a cancelled pick does nothing', async () => {
    uploadFake.scriptPick({ kind: 'cancelled' });
    const flow = deps();
    expect(await run(flow)).toEqual({ kind: 'cancelled' });
    expect(flow.recorded.tickets).toEqual([]);
  });

  it('a blocked library gives photos_blocked', async () => {
    uploadFake.scriptPick({ kind: 'denied', state: 'blocked' });
    expect(await run(deps())).toEqual({ kind: 'failed', failure: 'photos_blocked' });
  });

  it('maps prepare refusals', async () => {
    pickPhoto(picked(1200, 1200));
    uploadFake.scriptPrepare({ kind: 'rejected', reason: 'photo_too_large' });
    expect(await run(deps())).toEqual({ kind: 'failed', failure: 'photo_too_large' });

    pickPhoto(picked(1200, 1200));
    uploadFake.scriptPrepare({ kind: 'rejected', reason: 'unsupported_format' });
    expect(await run(deps())).toEqual({ kind: 'failed', failure: 'unsupported_format' });

    pickPhoto(picked(1200, 1200));
    uploadFake.scriptPrepare({ kind: 'failed', code: 'upload.decode_failed' });
    expect(await run(deps())).toEqual({ kind: 'failed', failure: 'prepare_failed' });
  });

  it('a 429 ticket gives rate_limited', async () => {
    pickPhoto(picked(1200, 1200));
    const flow = deps({ createUpload: () => Promise.reject(new ApiError('daily_limit_reached')) });
    expect(await run(flow)).toEqual({ kind: 'failed', failure: 'rate_limited' });
  });

  it('an expired ticket is renewed once', async () => {
    pickPhoto(picked(1200, 1200));
    uploadFake.scriptSend({ kind: 'expired' });
    uploadFake.scriptSend({ kind: 'sent', key: SENT_KEY });
    const flow = deps();
    const result = await run(flow);
    expect(flow.recorded.tickets).toHaveLength(2);
    expect(result).toEqual({ kind: 'done', person: PERSON });
  });

  it('a second expiry gives upload_failed', async () => {
    pickPhoto(picked(1200, 1200));
    uploadFake.scriptSend({ kind: 'expired' });
    uploadFake.scriptSend({ kind: 'expired' });
    const flow = deps();
    expect(await run(flow)).toEqual({ kind: 'failed', failure: 'upload_failed' });
    expect(flow.recorded.tickets).toHaveLength(2);
    expect(flow.recorded.attached).toEqual([]);
  });

  it('a refused send gives upload_failed', async () => {
    pickPhoto(picked(1200, 1200));
    uploadFake.scriptSend({ kind: 'refused', status: 403 });
    const flow = deps();
    expect(await run(flow)).toEqual({ kind: 'failed', failure: 'upload_failed' });
    expect(flow.recorded.attached).toEqual([]);
  });

  it('an attach refusal gives generic', async () => {
    pickPhoto(picked(1200, 1200));
    const flow = deps({ setPersonPhoto: () => Promise.reject(new ApiError('upload_invalid')) });
    expect(await run(flow)).toEqual({ kind: 'failed', failure: 'generic' });
  });

  it('always releases what it made', async () => {
    const release = vi.spyOn(upload, 'release');
    const item = picked(1200, 1200);
    uploadFake.scriptPrepare({ kind: 'ready', file: FILE });

    pickPhoto(item);
    expect((await run(deps())).kind).toBe('done');
    expect(release.mock.calls).toEqual([[[item, FILE]]]);

    release.mockClear();
    pickPhoto(item);
    uploadFake.scriptSend({ kind: 'failed', code: 'upload.network' });
    expect(await run(deps())).toEqual({ kind: 'failed', failure: 'upload_failed' });
    expect(release.mock.calls).toEqual([[[item, FILE]]]);

    release.mockClear();
    pickPhoto(item);
    const refused = deps({ setPersonPhoto: () => Promise.reject(new ApiError('upload_invalid')) });
    expect(await run(refused)).toEqual({ kind: 'failed', failure: 'generic' });
    expect(release.mock.calls).toEqual([[[item, FILE]]]);
  });
});
