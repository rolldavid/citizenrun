import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { CreateFrame } from '@/features/post/components/create-frame';
import type { StudioStill } from '@/features/post/components/studio/create-studio';
import { StudioFailed, StudioWaiting } from '@/features/post/components/studio-arrival';
import { useStudio } from '@/features/post/components/studio-loader';
import { POST_NAMESPACES } from '@/features/post/components/use-post-t';
import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { useCreateViewModel } from '@/features/post/view-models/use-create-view-model';
import { head } from '@/platform/head';
import { ScreenVisit } from '@/ui/components/screen';

/**
 * SCR-create: choosing photos, a video or a color to write on, making each slide, then the caption
 * and the tags. A screen on a phone and a dialog from the medium shell up, in one frame that stays
 * while the studio loads and while the stages change.
 */
export function CreateScreenView({
  vm,
  still,
}: {
  vm: PostStudioViewModel;
  /** A moment of a gesture, for a still. */
  still?: StudioStill;
}): JSX.Element {
  const studio = useStudio();
  return (
    <ScreenVisit>
      <CreateFrame vm={vm}>
        {studio.parts !== null ? (
          <studio.parts.CreateStudio
            vm={vm}
            onClose={vm.presentation === 'dialog' ? vm.onBack : null}
            {...(still === undefined ? {} : { still })}
          />
        ) : studio.failed ? (
          <StudioFailed vm={vm} onRetry={studio.retry} />
        ) : (
          <StudioWaiting vm={vm} />
        )}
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
