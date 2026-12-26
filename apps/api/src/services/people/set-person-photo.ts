import { ApiError } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { enqueueOf, flagsOf } from '../../deps.ts';
import type { Deps } from '../../deps.ts';
import { candidateToolsOn } from '../help/candidate-tools.ts';
import { loadPersonDetail } from './get-person.ts';
import { personRowOf } from './person-row.ts';
import { personToolsState } from './tools-state.ts';

// E-PPL-07: the claimed owner's photo. The upload is consumed once and its derivative's key waits
// in `photo_pending_key` until J-media.process passes it; others see the current photo until then.
// A second upload before the first is processed replaces the pending key, and the worker
// discards the superseded one. The pending key never reaches a response (INV-41).

/** E-PPL-07: consumes the viewer's `person_photo` upload, sets the pending key and enqueues the job. */
export async function setPersonPhoto(
  deps: Deps,
  input: { viewerId: string; personId: string; uploadKey: string; now: Date },
): Promise<PersonDetail> {
  const { viewerId, now } = input;
  const flags = await flagsOf(deps).readAhead();
  const personId = await deps.db.transaction(async (tx) => {
    const person = await personRowOf(tx, input.personId, { lock: true });
    if (person.claimedBy !== viewerId) {
      throw new ApiError('forbidden');
    }
    if (!(await candidateToolsOn(flags, await personToolsState(tx, person.id, now)))) {
      throw new ApiError('candidate_tools_off');
    }
    // Not the viewer's, another purpose or kind, consumed, or its object gone: 422 (D-248, D-472).
    // index: uploads_key_key
    const consumed = await tx.execute<{ id: string }>(
      sql`update uploads set consumed_at = ${now.toISOString()}::timestamptz
          where key = ${input.uploadKey} and user_id = ${viewerId}::uuid
            and purpose = 'person_photo' and kind = 'photo'
            and consumed_at is null and object_deleted_at is null
          returning id`,
      'objects',
    );
    const upload = consumed[0];
    if (upload === undefined) {
      throw new ApiError('upload_invalid');
    }
    // index: people_pkey
    await tx.execute(
      sql`update people
          set photo_pending_key = 'people/' || ${person.id}::text || '/' || ${upload.id}::text || '/320.jpg'
          where id = ${person.id}::uuid`,
    );
    await enqueueOf(deps)(
      'media.process.image',
      { target: 'person_photo', personId: person.id, uploadId: upload.id },
      { tx },
    );
    return person.id;
  });
  const detail = await loadPersonDetail(deps, { idOrSlug: personId, viewerId, now });
  if (detail === null) {
    throw new ApiError('not_found');
  }
  return detail;
}
