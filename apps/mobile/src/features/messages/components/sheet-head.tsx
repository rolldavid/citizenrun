import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Text } from '@/ui/components/text';
import { useCountedHeading, useFocusOnMount } from '@/ui/focus';
import { size, space } from '@/ui/tokens';

import { useInboxT } from './inbox-t';

const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1,
  minHeight: size.target,
  marginBottom: space.x2,
};
// The arrow's drawing starts where the words of the sheet do.
const BACK: ViewStyle = { marginLeft: -space.x3 };
const TITLE: ViewStyle = { flex: 1, minWidth: 0 };

/** A step that is come to has the focus on its title, so it is said. */
function CameTo({ title }: { title: string }): JSX.Element {
  const ref = useRef<TextInstance>(null);
  useFocusOnMount(ref);
  return (
    <Text ref={ref} role="title" heading={2} numberOfLines={1}>
      {title}
    </Text>
  );
}

/** The first step, and one whose field takes the focus. */
function Standing({ title }: { title: string }): JSX.Element {
  const ref = useRef<TextInstance>(null);
  useCountedHeading(ref);
  return (
    <Text ref={ref} role="title" heading={2} numberOfLines={1}>
      {title}
    </Text>
  );
}

/** The head of a sheet with steps: the way back, what this step is, and the way out. */
export function SheetHead({
  title,
  takesFocus,
  onBack,
  onClose,
  closeLabel,
  testID,
}: {
  title: string;
  takesFocus: boolean;
  onBack: (() => void) | null;
  onClose: () => void;
  /** Default "Cancel". */
  closeLabel?: string;
  testID: string;
}): JSX.Element {
  const { t } = useInboxT();
  return (
    <View style={HEAD}>
      {onBack === null ? null : (
        <View style={BACK}>
          <IconButton
            icon="back"
            label={t('common:ui.nav.back')}
            onPress={onBack}
            testID={`${testID}-back`}
          />
        </View>
      )}
      <View style={TITLE}>
        {takesFocus ? <CameTo key={title} title={title} /> : <Standing title={title} />}
      </View>
      <Button
        variant="quiet"
        size="sm"
        label={closeLabel ?? t('common:cancel')}
        onPress={onClose}
        testID={`${testID}-cancel`}
      />
    </View>
  );
}
