import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { Skeleton } from '@/ui/components/skeleton';
import { size, space } from '@/ui/tokens';

import { errorSentence, usePostT } from './use-post-t';

const PREVIEW: ViewStyle = { paddingTop: space.x4 };
const FIELD: ViewStyle = { marginTop: space.x4 };
const LABEL: ViewStyle = { marginBottom: space.x2 };
/** The caption field before anything is typed: three lines of text in a field's frame. */
const CAPTION_HEIGHT = size.input + 2 * typeRoles.body.lineHeight;

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/** The details of a post while their code loads: blocks where the preview, the field and the row stand. */
export function LaterWaiting({ withPreview }: { withPreview: boolean }): JSX.Element {
  return (
    <View testID="post.details-loading">
      {withPreview ? (
        <View style={PREVIEW} {...QUIET}>
          <Skeleton shape="block" width={size.attachmentPreview} height={size.attachmentPreview} />
        </View>
      ) : null}
      <View style={withPreview ? FIELD : null}>
        <View style={LABEL}>
          <Skeleton shape="line" />
        </View>
        <View {...QUIET}>
          <Skeleton shape="block" height={CAPTION_HEIGHT} />
        </View>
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
