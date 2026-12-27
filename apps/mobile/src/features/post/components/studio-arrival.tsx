import { useLayoutEffect, useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { EmptyState } from '@/ui/components/empty-state';
import { isElement } from '@/ui/components/focus-rest';
import { IconButton } from '@/ui/components/icon-button';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import { dialogHeight } from './dialog-height';
import { errorSentence, usePostT } from './use-post-t';

/** What the frame reads of Create: its form, its stage, the way back and the way out. */
export type ArrivalModel = Pick<PostStudioViewModel, 'presentation' | 'onBack' | 'onLeave'> & {
  studio: Pick<PostStudioViewModel['studio'], 'stage'>;
};

const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  height: size.studioHeader,
  paddingHorizontal: space.x1,
};
const TITLE: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const SIDE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const BODY: ViewStyle = { flex: 1, minHeight: 0, paddingTop: space.x2, gap: space.x6 };
const CENTERED: ViewStyle = { justifyContent: 'center' };
const TILES: ViewStyle = { flexDirection: 'row', gap: space.x2 };
const FILL: ViewStyle = { flex: 1 };
// It holds the focus and draws no ring.
const RESTS: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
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
 * The frame of Create while its studio is on the way: the same height and the same bar, so nothing
 * moves when it arrives. The way back and the way out are the studio's own.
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
  const theme = useTheme();
  const window = useBreakpoint();
  const inDialog = vm.presentation === 'dialog';
  const beside = inDialog && window.breakpoint === 'expanded';
  const { stage: at } = vm.studio;
  const root = useRef<ViewInstance>(null);
  // The frame has the focus, as the studio will: a dialog would give it to a button, and open its
  // tooltip, and the way back takes its own button with it.
  const first = useRef(at);
  useLayoutEffect(() => {
    const host: unknown = root.current;
    if (!isElement(host) || (!inDialog && first.current === at)) return;
    if (!host.contains(host.ownerDocument.activeElement)) host.focus();
  }, [at, inDialog]);
  const title = (
    <Text role="bodyStrong" heading={inDialog ? 2 : 1} numberOfLines={1}>
      {t('post:create.title')}
    </Text>
  );
  const close = (
    <IconButton
      icon="close"
      label={t('common:ui.close')}
      onPress={vm.onLeave}
      testID="post.close"
    />
  );
  const tall = dialogHeight(window);
  const pane = (
    <>
      <View style={HEADER}>
        {beside ? null : (
          <View style={TITLE} pointerEvents="none">
            {title}
          </View>
        )}
        <View style={SIDE}>
          {at === 'start' ? null : (
            <IconButton
              icon="back"
              label={t('common:ui.nav.back')}
              onPress={vm.onBack}
              testID="post.back"
            />
          )}
          {!inDialog && at === 'start' ? close : null}
          {beside ? (
            <View style={at === 'start' ? { paddingLeft: space.cardPadding } : null}>{title}</View>
          ) : null}
        </View>
        {inDialog ? close : null}
      </View>
      <View style={[BODY, { paddingHorizontal: inDialog ? space.x6 : space.x4 }, body]}>
        {beside ? null : stage(inDialog ? size.studioStartCard : size.studioStartLeast)}
        {children}
      </View>
    </>
  );
  return (
    <View
      ref={root}
      style={[
        inDialog ? { height: tall, maxHeight: '100%' } : FILL,
        RESTS,
        { backgroundColor: theme.color.bg },
      ]}
      tabIndex={-1}
      testID={testID}
    >
      {beside ? (
        <View style={PANES}>
          <View style={PANE}>{pane}</View>
          <View style={[FILL, { padding: space.x6, paddingRight: 0 }]}>
            {stage(tall - 2 * space.x6)}
          </View>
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
          <View key={tile} style={FILL}>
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
