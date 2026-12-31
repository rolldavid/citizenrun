import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';

import type { BlockFlow } from '@/lib/view-models/common.types';
import { Dialog } from '@/ui/components/dialog';
import { Checkbox } from '@/ui/components/checkbox';
import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';
import { showToast } from '@/ui/components/toast';

import { useSafetyT } from './use-safety-t';

/**
 * The dialog that confirms a block. Its title asks about the account by its handle, its body says
 * what a block does, and the destructive action comes last. A block that went through closes the
 * dialog and is said once, in a toast; one that did not says so inside the dialog.
 */
export function BlockDialog({ flow }: { flow: BlockFlow }): JSX.Element {
  const t = useSafetyT();
  // The handle last asked about: a dialog that is closing keeps its question.
  const [handle, setHandle] = useState(flow.target?.handle ?? null);
  if (flow.target !== null && flow.target.handle !== handle) {
    setHandle(flow.target.handle);
  }

  // The words of the latest render, so the toast never says what an earlier render held.
  const done = useRef('');
  useEffect(() => {
    done.current = t('safety:block.done');
  });
  // One toast each time the status turns to done. A dialog first drawn over a block that is
  // already done says nothing.
  const status = useRef(flow.status);
  useEffect(() => {
    if (flow.status === 'done' && status.current !== 'done') {
      showToast({ kind: 'success', text: done.current });
    }
    status.current = flow.status;
  }, [flow.status]);

  const groups = flow.groups ?? null;
  const leave = groups?.leave ?? null;
  const leaveLabel = t('sealed:group.leave');
  return (
    <Dialog
      open={flow.target !== null}
      onClose={flow.onClose}
      size="sm"
      title={handle === null ? '' : t('safety:block.title', { handle })}
      body={t('safety:block.body')}
      actions={[
        {
          label: t('common:cancel'),
          variant: 'quiet',
          onPress: flow.onClose,
          testID: 'safety.block-cancel',
        },
        {
          label: t('safety:block.confirm'),
          variant: 'destructive',
          onPress: flow.onConfirm,
          busy: flow.status === 'sending',
          testID: 'safety.block-confirm',
        },
      ]}
      testID="safety.block-dialog"
    >
      {groups === null ? null : (
        <Text role="body" tone="secondary" testID="safety.block-groups">
          {t('sealed:group.blocked')}
        </Text>
      )}
      {leave === null ? null : (
        <Checkbox
          checked={leave.on}
          onChange={leave.onChange}
          label={leaveLabel}
          labelText={leaveLabel}
          disabled={flow.status === 'sending'}
          testID="safety.block-leave"
        />
      )}
      {flow.status === 'error' ? (
        <Notice kind="error" text={t('errors:generic')} testID="safety.block-error" />
      ) : null}
    </Dialog>
  );
}
