import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Button } from './button';
import { useDoneStamp, WidthLock } from './width-lock';

export type FollowButtonProps = {
  following: boolean;
  onToggle: () => void;
  /** The standard height (default) or the small one, for a row. */
  size?: 'md' | 'sm';
  /** Default true. False: "Following" stands without its check, where the room beside it is scarce. */
  checked?: boolean;
  /**
   * Default 'quiet': an outline button that turns solid once following. 'lead': the main button of a
   * page's header, solid until it is pressed and an outline button once following.
   */
  emphasis?: 'quiet' | 'lead';
  /** Default false: as wide as the wider of its two labels. True: as wide as what holds it. */
  fullWidth?: boolean;
  /** The name the accessible label follows: "Follow Dana Okafor". */
  subject: string;
  /** The person or office followed: the done state stamps once for each press on it. */
  itemKey: string;
  testID: string;
};

// As wide as the wider of its two labels, wherever it stands.
const HUGS: ViewStyle = { alignSelf: 'flex-start' };
const FILLS: ViewStyle = { alignSelf: 'stretch' };

function FollowControl({
  following,
  onToggle,
  size = 'md',
  checked = true,
  emphasis = 'quiet',
  fullWidth = false,
  subject,
  testID,
}: FollowButtonProps): JSX.Element {
  const { t } = useTranslation('common');
  const stamp = useDoneStamp(following);
  const follow = t('ui.actions.follow');
  const done = t('ui.actions.following');
  // The haptic marks the commitment, never its undoing (MO-follow).
  const turning = following
    ? { accessibilityHint: t('ui.actions.unfollowHint') }
    : { haptic: 'medium' as const };
  return (
    <View style={fullWidth ? FILLS : HUGS}>
      <WidthLock
        size={size}
        twin={following ? { label: follow, done: false } : { label: done, done: checked }}
      >
        <Animated.View style={stamp}>
          <Button
            variant={following === (emphasis === 'lead') ? 'secondary' : 'primary'}
            size={size}
            label={following ? done : follow}
            done={following && checked}
            accessibilityLabel={
              following
                ? t('ui.actions.followingSubject', { name: subject })
                : t('ui.actions.followSubject', { name: subject })
            }
            selected={following}
            fullWidth={true}
            onPress={onToggle}
            testID={testID}
            {...turning}
          />
        </Animated.View>
      </WidthLock>
    </View>
  );
}

/**
 * C-FollowButton: Follow outside the action row. An outline button, and the ink button with the
 * check once following, at one width in both states so the row beside it never shifts. Turning on
 * stamps once (MO-follow); there is no third state and no color. As the lead of a page's header it
 * is the other way round: solid while there is something to do, an outline button once done.
 */
export function FollowButton(props: FollowButtonProps): JSX.Element {
  // A button handed another subject starts again, so a done state it arrives with never stamps.
  return <FollowControl key={props.itemKey} {...props} />;
}
