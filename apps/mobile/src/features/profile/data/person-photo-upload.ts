import type { PersonDetail } from '@citizenrun/shared';
import { createUpload, setPersonPhoto } from '@citizenrun/shared/api';

import { upload } from '@/platform/upload';

import { isPersonDetail } from './person-cache';
import { runPersonPhotoFlow } from './person-photo-flow';
import type { PersonPhotoFlowDeps, PersonPhotoFlowResult } from './person-photo-flow';

const DEPS: PersonPhotoFlowDeps = {
  upload,
  createUpload: (body) => createUpload(body),
  // The answer is E-PPL-01's PersonDetail, the response's schema.
  setPersonPhoto: (personId, uploadKey) =>
    setPersonPhoto(personId, { uploadKey }).then((answer: unknown): PersonDetail => {
      if (!isPersonDetail(answer)) throw new TypeError('E-PPL-07 answered no person');
      return answer;
    }),
};

/** Runs the owner's change of photo with the device's picker and the API. */
export function uploadPersonPhoto(
  personId: string,
  opts: Parameters<typeof runPersonPhotoFlow>[2],
): Promise<PersonPhotoFlowResult> {
  return runPersonPhotoFlow(DEPS, personId, opts);
}
