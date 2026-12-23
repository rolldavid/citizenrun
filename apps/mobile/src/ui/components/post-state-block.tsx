import { assertNever } from '@citizenrun/shared';
import { useContext } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { MediaBoxContext } from './media-tap-layer';
import { Notice } from './notice';
import { Skeleton } from './skeleton';
import { Text } from './text';

export type PostStateBlockProps = {
  state: 'processing' | 'held' | 'removed' | 'failed';
  /** One sentence that says the state. */
  text: string;
  /** A failed post: tries again. */
  onRetry?: () => void;
  testID: string;
};

/** 4:5, the shape of the shared box. */
const BOX_RATIO = 4 / 5;

const ROOT: ViewStyle = { width: '100%', aspectRatio: BOX_RATIO };
// The sentence or the notice at the middle of the box's height, inside the card's own padding.
const MIDDLE: ViewStyle = {
  flex: 1,
  justifyContent: 'center',
  paddingHorizontal: space.cardPadding,
};
const PROCESSING_TEXT: ViewStyle = {
  position: 'absolute',
  right: space.x4,
  bottom: space.x4,
  left: space.x4,
};

/**
 * C-PostStateBlock: what the 4:5 box of a post shows while the post is not live, to its author
 * alone. Processing is the post's own skeleton with one line at its bottom left; a held post is an
 * information notice, a failed one an error notice that can try again, and a removed one a single
 * sentence on the well. The box is no link and takes no double tap. Never a spinner, and never the
 * media behind it.
 */
export function PostStateBlock({ state, text, onRetry, testID }: PostStateBlockProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');

  const { corner = radius.none } = useContext(MediaBoxContext);
  const cut: ViewStyle | null = corner > 0 ? { borderRadius: corner, overflow: 'hidden' } : null;

  if (state === 'processing') {
    return (
      <View style={[ROOT, cut]} testID={testID}>
        <Skeleton shape="canvas" />
        <View style={PROCESSING_TEXT}>
          <Text role="caption">{text}</Text>
        </View>
      </View>
    );
  }

  const drawn = (): JSX.Element => {
    switch (state) {
      case 'held':
        return <Notice kind="info" text={text} />;
      case 'removed':
        return (
          <Text role="body" tone="secondary">
            {text}
          </Text>
        );
      case 'failed':
        return (
          <Notice
            kind="error"
            text={text}
            {...(onRetry === undefined
              ? {}
              : {
                  action: {
                    label: t('ui.retry'),
                    onPress: onRetry,
                    testID: `${testID}-retry`,
                  },
                })}
          />
        );
      default:
        return assertNever(state);
    }
  };

  return (
    <View style={[ROOT, cut, { backgroundColor: theme.color.well }]} testID={testID}>
      <View style={MIDDLE}>{drawn()}</View>
    </View>
  );
}
