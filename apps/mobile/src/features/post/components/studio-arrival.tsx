import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { EmptyState } from '@/ui/components/empty-state';
import { IconButton } from '@/ui/components/icon-button';
import { mediaDialogSize } from '@/ui/components/media-dialog';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size, space } from '@/ui/tokens';

import { errorSentence, usePostT } from './use-post-t';

/** What the frame reads of Create: its form, whether it stands at its start, and the way out. */
export type ArrivalModel = Pick<PostStudioViewModel, 'presentation' | 'onBack'> & {
  studio: Pick<PostStudioViewModel['studio'], 'stage'>;
};

const HEADER: ViewStyle = { alignItems: 'center', justifyContent: 'center' };
const WAY_OUT: ViewStyle = {
  position: 'absolute',
  top: 0,
  bottom: 0,
  justifyContent: 'center',
};
const BODY: ViewStyle = {
  flex: 1,
  minHeight: 0,
  paddingHorizontal: space.cardPadding,
  paddingTop: space.x2,
  gap: space.x6,
};
const CENTERED: ViewStyle = { justifyContent: 'center' };
const TILES: ViewStyle = { flexDirection: 'row', gap: space.x2 };
const TILE: ViewStyle = { flex: 1 };
// As the studio's: the pane is first in the tree and stands at the right.
const PANES: ViewStyle = { flex: 1, minHeight: 0, flexDirection: 'row-reverse' };
const PANE: ViewStyle = { width: size.messagesList };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

/**
 * The frame's title and its way out, at the size the studio will have, around what stands in it. In
 * a wide dialog these make its pane, and `stage` is what stands beside them.
 */
function Arrival({
  vm,
  body,
  stage,
  children,
  testID,
}: {
  vm: ArrivalModel;
  body?: ViewStyle;
  stage: (height: number) => ReactNode;
  children: ReactNode;
  testID: string;
}): JSX.Element {
  const { t } = usePostT();
  const window = useBreakpoint();
  const { height, maxHeight } = mediaDialogSize(window);
  const inDialog = vm.presentation === 'dialog';
  const beside = inDialog && window.breakpoint === 'expanded';
  const atStart = vm.studio.stage === 'start';
  // On a phone the tab bar is the way out of the first stage, and it is gone from the others.
  const wayOut = atStart ? (
    inDialog ? (
      <IconButton
        icon="close"
        label={t('common:ui.close')}
        onPress={vm.onBack}
        testID="post.close"
      />
    ) : null
  ) : (
    <IconButton
      icon="back"
      label={t('common:ui.nav.back')}
      onPress={vm.onBack}
      testID="post.back"
    />
  );
  const tall = height ?? maxHeight;
  const pane = (
    <>
      <View style={[HEADER, { height: inDialog ? size.studioHeader : size.appBar }]}>
        <Text role="bodyStrong" heading={inDialog ? 2 : 1} numberOfLines={1}>
          {t('post:create.title')}
        </Text>
        <View style={[WAY_OUT, beside && atStart ? { right: space.x1 } : { left: space.x1 }]}>
          {wayOut}
        </View>
      </View>
      <View style={[BODY, body]}>
        {beside ? null : stage(size.studioStartCard)}
        {children}
      </View>
    </>
  );
  return (
    <View style={inDialog ? { height: tall } : TILE} testID={testID}>
      {beside ? (
        <View style={PANES}>
          <View style={PANE}>{pane}</View>
          <View style={[TILE, { padding: space.x6 }]}>{stage(tall - 2 * space.x6)}</View>
        </View>
      ) : (
        pane
      )}
    </View>
  );
}

/** Create while the studio loads: blocks where the card and the words to start from will stand. */
export function StudioWaiting({ vm }: { vm: ArrivalModel }): JSX.Element {
  return (
    <Arrival
      vm={vm}
      stage={(height) => <Skeleton shape="block" height={height} />}
      testID="post.studio-waiting"
    >
      <View style={TILES} {...QUIET}>
        {['first', 'second', 'third'].map((tile) => (
          <View key={tile} style={TILE}>
            <Skeleton shape="block" height={size.attachmentPreview} />
          </View>
        ))}
      </View>
    </Arrival>
  );
}

/** Create when the studio could not be fetched: the sentence, another try and the way out. */
export function StudioFailed({
  vm,
  onRetry,
}: {
  vm: ArrivalModel;
  onRetry: () => void;
}): JSX.Element {
  const { t } = usePostT();
  return (
    <Arrival vm={vm} body={CENTERED} stage={() => null} testID="post.studio-failed">
      <EmptyState
        kind="error"
        art="none"
        title={t('common:states.errorTitle')}
        body={errorSentence(null, t)}
        action={{ label: t('common:ui.retry'), onPress: onRetry, testID: 'post.studio-retry' }}
      />
    </Arrival>
  );
}
