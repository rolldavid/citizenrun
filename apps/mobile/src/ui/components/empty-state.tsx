import { useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { TextInstance, ViewStyle } from 'react-native';

import { useFocusOnMount } from '@/ui/focus';
import { size, space } from '@/ui/tokens';

import { Button } from './button';
import { EmptyChair } from './empty-chair';
import { Text } from './text';

export type EmptyStateProps = {
  /**
   * Default 'empty'. 'error': the same layout, and the button reads "Try again" whatever
   * `action.label` holds.
   */
  kind?: 'empty' | 'error';
  /** Default 'chair'. 'none' drops the drawing: inside a sheet, a side panel or the right column. */
  art?: 'chair' | 'none';
  /** One sentence. */
  title: string;
  /** One line. */
  body?: string;
  /** The next step: the one button. */
  action?: {
    label: string;
    onPress?: () => void;
    href?: string;
    /** Default 'primary'. */
    variant?: 'primary' | 'secondary';
    testID: string;
  };
  /**
   * Default 2. 1 on a screen with no title of its own: the title is then the screen's heading and
   * takes focus when it mounts.
   */
  headingLevel?: 1 | 2;
  /**
   * Default false. True: it fills the pane, the column or the list it stands in and is centered in
   * it both ways. A state that is the whole screen stands in a C-Screen of width 'center' instead.
   */
  fill?: boolean;
  testID?: string;
};

// Centered in its column.
const ROOT: ViewStyle = { alignItems: 'center', paddingVertical: space.x6 };
// Centered both ways: it takes the height it is given and stands in the middle of it.
const ROOT_FILL: ViewStyle = { ...ROOT, flexGrow: 1, justifyContent: 'center' };
const ART: ViewStyle = { marginBottom: space.x6 };
// Short lines, so the words and the drawing over them read as one thing.
const BODY: ViewStyle = { marginTop: space.x2, maxWidth: size.emptyLine };
const ACTION: ViewStyle = { marginTop: space.x6 };

/**
 * C-EmptyState: says what belongs here and offers the next step; also the generic error. The empty
 * chair, one sentence, one line and one button at most, centered in its column or pane. The chair's
 * seat is its only accent.
 */
export function EmptyState({
  kind = 'empty',
  art = 'chair',
  title,
  body,
  action,
  headingLevel = 2,
  fill = false,
  testID,
}: EmptyStateProps): JSX.Element {
  const { t } = useTranslation('common');
  const titleRef = useRef<TextInstance>(null);
  // Only a level 1 title is handed the ref, so nothing takes focus at level 2.
  useFocusOnMount(titleRef);
  return (
    <View style={fill ? ROOT_FILL : ROOT} testID={testID}>
      {art === 'chair' ? (
        <View style={ART}>
          <EmptyChair size={size.drawingEmpty} />
        </View>
      ) : null}
      <Text
        role="title"
        align="center"
        heading={headingLevel}
        {...(headingLevel === 1 ? { ref: titleRef } : {})}
      >
        {title}
      </Text>
      {body === undefined ? null : (
        <View style={BODY}>
          <Text role="body" tone="secondary" align="center">
            {body}
          </Text>
        </View>
      )}
      {action === undefined ? null : (
        <View style={ACTION}>
          <Button
            variant={action.variant ?? 'primary'}
            label={kind === 'error' ? t('ui.retry') : action.label}
            testID={action.testID}
            {...(action.onPress === undefined ? {} : { onPress: action.onPress })}
            {...(action.href === undefined ? {} : { href: action.href })}
          />
        </View>
      )}
    </View>
  );
}
