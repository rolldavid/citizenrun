import { getGetPersonQueryKey } from '@citizenrun/shared/api';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';

import { onDemand } from '@/lib/on-demand';

import type { PersonPhotoUpload } from '../view-models/person.types';

import type { PersonPhotoFlowResult } from './person-photo-flow';

/**
 * The picker, the preparing and the sending: only an owner's page asks for them, and it asks as it
 * opens, so that a press finds them there (D-448).
 */
const photoCode = onDemand(() => import('./person-photo-upload'));

const FAILED: PersonPhotoFlowResult = { kind: 'failed', failure: 'generic' };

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
  const { parts } = photoCode.useParts(id !== null);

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
    const run = ({
      uploadPersonPhoto,
    }: NonNullable<typeof parts>): Promise<PersonPhotoFlowResult> =>
      uploadPersonPhoto(id, {
        onProgress: ({ sentBytes, totalBytes }) => {
          if (mounted.current) setState({ status: 'uploading', sentBytes, totalBytes });
        },
        signal: abort.signal,
      });
    // The flow's first step is the picker, reached before anything is awaited (PM-upload). A press
    // that comes before the code asks for it once more.
    const flow = parts === null ? photoCode.load().then(run, () => FAILED) : run(parts);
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
  }, [client, id, parts, slug]);

  return { upload: state, choose };
}
