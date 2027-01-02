import type { TFunction } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';

import { Dialog } from '@/ui/components/dialog';
import { Notice } from '@/ui/components/notice';
import { showToast } from '@/ui/components/toast';

import type { AccountReport } from '../view-models/sealed.types';

import { useSealedT } from './use-sealed-t';

/** A private group whose name nobody has signed yet has none to ask by. */
function titleOf(asked: AccountReport['target'], t: TFunction): string {
  if (asked === null) return '';
  return asked.name === ''
    ? t('sealed:report.report')
    : t('sealed:report.title', { name: asked.name });
}

/**
 * The one question before somebody of a private chat, or a private group, is reported: what is told
 * and what is not. No reason is asked for and nothing that was written goes with it.
 */
export function ReportDialog({ report }: { report: AccountReport }): JSX.Element {
  const { t } = useSealedT();
  const { target, status, onClose, onConfirm } = report;
  // A dialog that is closing keeps its question.
  const [asked, setAsked] = useState(target);
  if (target !== null && target !== asked) setAsked(target);
  const isGroup = asked?.kind === 'group';
  const name = asked?.name ?? '';

  const done = useRef('');
  useEffect(() => {
    done.current = isGroup ? t('sealed:report.doneGroup') : t('sealed:report.done');
  });
  const last = useRef(status);
  useEffect(() => {
    if (status === 'done' && last.current !== 'done') {
      showToast({ kind: 'success', text: done.current });
    }
    last.current = status;
  }, [status]);

  return (
    <Dialog
      open={target !== null}
      onClose={onClose}
      size="sm"
      title={titleOf(asked, t)}
      body={isGroup ? t('sealed:report.bodyGroup') : t('sealed:report.body', { name })}
      dismissible={status !== 'sending'}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: onClose,
          disabled: status === 'sending',
          testID: 'sealed.report-cancel',
        },
        {
          label: isGroup ? t('sealed:report.confirmGroup') : t('sealed:report.confirm'),
          variant: 'destructive',
          onPress: onConfirm,
          busy: status === 'sending',
          testID: 'sealed.report-confirm',
        },
      ]}
      testID="sealed.report-dialog"
    >
      {status === 'error' ? (
        <Notice kind="error" text={t('sealed:report.failed')} testID="sealed.report-error" />
      ) : null}
    </Dialog>
  );
}
