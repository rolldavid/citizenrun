import type { ReactElement } from 'react';
import { View } from 'react-native';

import { Button } from '@/ui/components/button';

import { useActivityT } from './use-activity-t';

export type ClaimActionButtonProps = { status: 'idle' | 'sent'; onPress: () => void };

/** "This is me" on a claim prompt: opens the person page's claim dialog; reads "Sent for review" once the claim is pending (D-798). */
export function ClaimActionButton({ status, onPress }: ClaimActionButtonProps): ReactElement {
  const { t } = useActivityT();
  const sent = status === 'sent';
  return (
    // A box of the button's own size: the row places the box, at the end under a pinned notice,
    // and the button, which keeps to the start of whatever holds it, fills it.
    <View>
      <Button
        variant="secondary"
        size="sm"
        // A button that cannot be pressed says why in its label.
        label={sent ? t('activity:claim.sent') : t('activity:claim.action')}
        disabled={sent}
        onPress={onPress}
        testID="activity.claim-action"
      />
    </View>
  );
}
