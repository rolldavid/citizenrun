import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';

import { showToast } from '@/ui/components/toast';

import type { RoomToast } from '../view-models/room.types';

import { errorSentence, useInboxT } from './inbox-t';
import { wayOf } from './present-door';

type Said = { kind: 'info' | 'warning' | 'error'; text: string };

/** The words and the kind of a one-shot message of a thread. */
function toastOf(toast: RoomToast, t: TFunction): Said {
  switch (toast.kind) {
    case 'door':
      return { kind: 'info', text: wayOf(toast.state, false, t).sentence };
    case 'copied':
      return { kind: 'info', text: t('messages:room.copied') };
    case 'photoOnly':
      return { kind: 'warning', text: t('messages:photo.only') };
    case 'error':
      return { kind: 'error', text: errorSentence(toast.code, t) };
    case 'upload':
      switch (toast.copy) {
        case 'failed':
          return { kind: 'error', text: t('common:device.upload.failed') };
        case 'prepareFailed':
          return { kind: 'error', text: t('common:device.upload.prepareFailed') };
        case 'photoTooLarge':
          return { kind: 'error', text: t('common:device.upload.photoTooLarge') };
        case 'unsupportedFormat':
          return { kind: 'error', text: t('common:device.upload.unsupportedFormat') };
        case 'photosBlocked':
          return { kind: 'error', text: t('common:device.photos.blocked') };
        default:
          return assertNever(toast.copy);
      }
    default:
      return assertNever(toast);
  }
}

/** A one-shot message reaches the screen as a toast: each new one is shown once. */
export function useThreadToast(toast: RoomToast | null): void {
  const { t } = useInboxT();
  const seq = toast?.seq ?? null;
  const said = toast === null ? null : toastOf(toast, t);
  const kind = said?.kind ?? null;
  const text = said?.text ?? null;
  const shown = useRef<number | null>(null);
  useEffect(() => {
    if (seq === null || kind === null || text === null || shown.current === seq) return;
    shown.current = seq;
    showToast({ kind, text });
  }, [seq, kind, text]);
}
