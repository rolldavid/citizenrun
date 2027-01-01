import { assertNever } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef } from 'react';

import { showToast } from '@/ui/components/toast';

import type { RoomToast } from '../view-models/room.types';

import { errorSentence, useInboxT } from './inbox-t';
import { noticeText } from './present-attachment';
import { wayOf } from './present-door';

type Said = { kind: 'info' | 'warning' | 'error'; text: string };

/** The words and the kind of a one-shot message of a thread. */
function toastOf(toast: RoomToast, t: TFunction): Said {
  switch (toast.kind) {
    case 'door':
      // A press on Join was answered with a discussion that nobody came into: it is told, never silent.
      return {
        kind: 'info',
        text: wayOf(toast.state, false, t).sentence ?? t('messages:outside.unavailable'),
      };
    case 'copied':
      return { kind: 'info', text: t('messages:room.copied') };
    case 'attachment':
      return { kind: 'warning', text: noticeText(toast.notice, t) };
    case 'notSaved':
      return { kind: 'error', text: t('messages:attachment.notSaved') };
    case 'unsendable':
      return { kind: 'error', text: t('sealed:sending.invalid') };
    case 'error':
      return { kind: 'error', text: errorSentence(toast.code, t) };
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
