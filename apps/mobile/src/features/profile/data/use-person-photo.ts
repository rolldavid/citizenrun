import type { PersonDetail } from '@citizenrun/shared';
import { createUpload, getGetPersonQueryKey, setPersonPhoto } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { upload } from '@/platform/upload';

import type { PersonPhotoUpload } from '../view-models/person.types';

import { isPersonDetail } from './person-cache';
import { runPersonPhotoFlow } from './person-photo-flow';
import type { PersonPhotoFlowDeps } from './person-photo-flow';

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

/** The owner's "Change photo" (PM-upload with purpose person_photo, E-UPL-01, E-PPL-07). */
export function usePersonPhoto(person: { id: string; slug: string } | null): {
  upload: PersonPhotoUpload;
  choose: () => void;
} {
  const client = useQueryClient();
  const [state, setState] = useState<PersonPhotoUpload>({ status: 'idle' });
  const running = useRef(false);
  const mounted = useRef(true);
  const controller = useRef<AbortController | null>(null);
  const id = person?.id ?? null;
  const slug = person?.slug ?? null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
      controller.current = null;
    };
  }, []);

  const choose = useCallback(() => {
    if (id === null || slug === null || running.current) return;
    running.current = true;
    const abort = new AbortController();
    controller.current = abort;
    // The flow's first step is the picker, reached before anything is awaited (PM-upload).
    const flow = runPersonPhotoFlow(DEPS, id, {
      onProgress: ({ sentBytes, totalBytes }) => {
        if (mounted.current) setState({ status: 'uploading', sentBytes, totalBytes });
      },
      signal: abort.signal,
    });
    setState({ status: 'idle' });
    void flow.then((result) => {
      running.current = false;
      if (controller.current === abort) controller.current = null;
      if (result.kind === 'done') {
        // viewer.photoPending is now true; the photo everyone sees is unchanged until a review.
        client.setQueryData(getGetPersonQueryKey(slug), result.person);
      }
      if (!mounted.current) return;
      setState(
        result.kind === 'failed'
          ? { status: 'failed', failure: result.failure }
          : { status: 'idle' },
      );
    });
  }, [client, id, slug]);

  return { upload: state, choose };
}
