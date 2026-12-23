import { lazy, Suspense } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';

import { CreateFrame } from '@/features/post/components/create-frame';
import type { StudioStill } from '@/features/post/components/studio/create-studio';
import { POST_NAMESPACES } from '@/features/post/components/use-post-t';
import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { useCreateViewModel } from '@/features/post/view-models/use-create-view-model';
import { head } from '@/platform/head';
import { mediaDialogSize } from '@/ui/components/media-dialog';
import { ScreenVisit } from '@/ui/components/screen';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

// The studio draws slides with the cards' own layout and faces, which no other route needs.
const CreateStudio = lazy(() =>
  import('@/features/post/components/studio/create-studio').then((m) => ({
    default: m.CreateStudio,
  })),
);

/** The dialog keeps the size it will have while the studio loads. */
function Waiting(): JSX.Element {
  const { height, maxHeight } = mediaDialogSize(useBreakpoint());
  return <View style={{ height: height ?? maxHeight }} testID="post.studio-waiting" />;
}

/**
 * SCR-create: choosing photos, a video or a color to write on, making each slide, then the caption
 * and the tags. A screen on a phone and a dialog from the medium shell up, in one frame that stays
 * while the stages change.
 */
export function CreateScreenView({
  vm,
  still,
}: {
  vm: PostStudioViewModel;
  /** A moment of a gesture, for a still. */
  still?: StudioStill;
}): JSX.Element {
  const inDialog = vm.presentation === 'dialog';
  return (
    <ScreenVisit>
      <CreateFrame vm={vm}>
        <Suspense fallback={inDialog ? <Waiting /> : null}>
          <CreateStudio
            vm={vm}
            onClose={inDialog ? vm.onBack : null}
            {...(still === undefined ? {} : { still })}
          />
        </Suspense>
      </CreateFrame>
    </ScreenVisit>
  );
}

/** SCR-create as a route: the screen form, under its own document title. */
export function CreateScreen(): JSX.Element {
  const { t } = useTranslation(POST_NAMESPACES);
  const vm = useCreateViewModel({ presentation: 'screen' });
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('post:create.title') })}</head.Title>
      <CreateScreenView vm={vm} />
    </>
  );
}
