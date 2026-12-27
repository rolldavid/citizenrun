import type { TFunction } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { Button } from '@/ui/components/button';
import { IconButton } from '@/ui/components/icon-button';
import { Text } from '@/ui/components/text';
import { useFade } from '@/ui/motion';
import { size, space, z } from '@/ui/tokens';

import { presentPost } from '../present-create';
import type { StudioLayout } from './studio-layout';
import { useKeepsFocus } from './use-keeps-focus';

const HEADER: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  height: size.studioHeader,
  paddingHorizontal: space.x1,
  zIndex: z.sticky,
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
// A button that ends the bar stands further from its edge than an icon in its own target does.
const LAST: ViewStyle = { paddingRight: space.x3 };

/**
 * The bar of the studio: the way back, its title, and at one place the thing the stage ends with:
 * "Next", then "Post". On a phone Back leaves the slides, and "Done" stands in the bar while a text
 * is typed; everywhere else the way out of the post ends the bar.
 */
export function StudioHeader({
  vm,
  mode,
  onDone,
  onPost,
  t,
}: {
  vm: PostStudioViewModel;
  mode: StudioLayout['mode'];
  /** Puts the text down that is being typed. */
  onDone: () => void;
  onPost: () => void;
  t: TFunction;
}): JSX.Element {
  const { studio } = vm;
  const { stage } = studio;
  const phone = mode === 'compact';
  const beside = mode === 'expanded';
  const typing = studio.typingBoxId !== null;
  // Asking to leave takes nobody out of the words: a slide's, or the caption.
  const bar = useKeepsFocus(typing || stage === 'details');
  const named = useFade(!(phone && typing));
  const post = presentPost(vm, t);
  const title = (
    <Text role="bodyStrong" heading={phone ? 1 : 2} numberOfLines={1}>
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
  // On a phone the way out stands at the left, so that "Post" is where "Next" was.
  const closesLeft = phone && stage !== 'edit';
  return (
    <View ref={bar} style={HEADER}>
      {beside ? null : (
        // "Done" takes the title's room: it is not seen meanwhile, and still heads the page.
        <Animated.View style={[TITLE, named]} pointerEvents="none">
          {title}
        </Animated.View>
      )}
      <View style={SIDE}>
        {stage === 'start' ? null : (
          <IconButton
            icon="back"
            label={t('common:ui.nav.back')}
            onPress={vm.onBack}
            testID="post.back"
          />
        )}
        {closesLeft ? close : null}
        {beside ? (
          <View style={stage === 'start' ? { paddingLeft: space.cardPadding } : null}>{title}</View>
        ) : null}
      </View>
      <View style={[SIDE, phone ? LAST : null]}>
        {phone && typing ? (
          <View>
            <Button
              variant="quiet"
              size="sm"
              label={t('post:studio.done')}
              onPress={onDone}
              testID="post.typing-done"
            />
          </View>
        ) : null}
        {stage === 'start' ? null : (
          // In a view of its own: a button places itself at the start of the row it stands in.
          <View>
            {stage === 'edit' ? (
              <Button
                variant="primary"
                size="sm"
                label={t('post:create.next')}
                busy={vm.preparing}
                onPress={vm.onNext}
                testID="post.crop-confirm"
              />
            ) : (
              <Button
                variant="primary"
                size="sm"
                label={t('post:create.post')}
                disabled={post.disabled}
                busy={vm.preparing}
                onPress={onPost}
                testID="post.submit"
              />
            )}
          </View>
        )}
        {phone ? null : close}
      </View>
    </View>
  );
}
