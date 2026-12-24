import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { Skeleton } from '@/ui/components/skeleton';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import { errorSentence, usePostT } from './use-post-t';

const PREVIEW: ViewStyle = { paddingTop: space.x4 };
const FIELD: ViewStyle = { marginTop: space.x4 };
const LABEL: ViewStyle = { marginBottom: space.x2, justifyContent: 'center' };
/** The lines of text the caption field shows before anything is typed. */
const CAPTION_LINES = 3;
/** What a field's frame takes over and under its text: its room and its outline. */
const FRAME = 2 * (space.x1 + rule.control);

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * The details of a post while their code loads: blocks where the preview, the caption's label and
 * field and the tag row stand, each as tall as what takes its place, at the text size in use.
 */
export function LaterWaiting({ withPreview }: { withPreview: boolean }): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const scale = theme.textScale * layout.fontScale;
  return (
    <View testID="post.details-loading">
      {withPreview ? (
        <View style={PREVIEW} {...QUIET}>
          <Skeleton shape="block" width={size.attachmentPreview} height={size.attachmentPreview} />
        </View>
      ) : null}
      <View style={withPreview ? FIELD : null}>
        <View style={[LABEL, { height: typeRoles.label.lineHeight * scale }]}>
          <Skeleton shape="line" />
        </View>
        <View {...QUIET}>
          <Skeleton
            shape="block"
            height={CAPTION_LINES * typeRoles.body.lineHeight * scale + FRAME}
          />
        </View>
        {/* The line of the count under the field, which starts empty. */}
        <View style={{ height: space.x2 + typeRoles.caption.lineHeight * scale }} />
      </View>
      <View style={FIELD} {...QUIET}>
        <Skeleton shape="block" height={size.listRowMin} />
      </View>
    </View>
  );
}

/** The details of a post when their code could not be fetched: the sentence and another try. */
export function LaterFailed({ onRetry }: { onRetry: () => void }): JSX.Element {
  const { t } = usePostT();
  return (
    <EmptyState
      kind="error"
      art="none"
      title={t('common:states.errorTitle')}
      body={errorSentence(null, t)}
      action={{ label: t('common:ui.retry'), onPress: onRetry, testID: 'post.details-retry' }}
    />
  );
}
