import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { Sheet } from '@/ui/components/sheet';
import { SheetHead } from '@/ui/components/sheet-head';
import { Text } from '@/ui/components/text';
import { space } from '@/ui/tokens';

import type { BrowserKeep } from '../view-models/sealed.types';

import { useSealedT } from './use-sealed-t';

const CHOICES: ViewStyle = { gap: space.x4, paddingBottom: space.x2 };
const CHOICE: ViewStyle = { gap: space.x2 };

export type KeepQuestionProps = {
  open: boolean;
  onKeep: (keep: BrowserKeep) => void;
  /** Nothing is chosen, and no private chat opens. */
  onClose: () => void;
};

/** Asked once in a browser, before its first private chat. Neither answer is suggested. */
export function KeepQuestion({ open, onKeep, onClose }: KeepQuestionProps): JSX.Element {
  const { t } = useSealedT();
  const title = t('sealed:keep.title');
  const choice = (keep: BrowserKeep, label: string, helper: string): JSX.Element => (
    <View style={CHOICE}>
      <Button
        variant="secondary"
        size="lg"
        fullWidth={true}
        label={label}
        onPress={() => {
          onKeep(keep);
        }}
        testID={`sealed.keep-${keep}`}
      />
      <Text role="caption" tone="secondary">
        {helper}
      </Text>
    </View>
  );
  return (
    <Sheet open={open} onClose={onClose} label={title} testID="sealed.keep-sheet">
      <SheetHead
        title={title}
        takesFocus={false}
        onBack={null}
        onClose={onClose}
        testID="sealed.keep-sheet"
      />
      <View style={CHOICES}>
        {choice('trusted', t('sealed:keep.here'), t('sealed:keep.hereBody'))}
        {choice('session', t('sealed:keep.now'), t('sealed:keep.nowBody'))}
      </View>
    </Sheet>
  );
}
