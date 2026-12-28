import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { CreateFrame } from '@/features/post/components/create-frame';
import type { StudioStill } from '@/features/post/components/studio/create-studio';
import { StudioFailed, StudioWaiting } from '@/features/post/components/studio-arrival';
import { useStudio } from '@/features/post/components/studio-loader';
import { POST_NAMESPACES } from '@/features/post/components/use-post-t';
import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { useCreateViewModel } from '@/features/post/view-models/use-create-view-model';
import { useScreenFocused } from '@/lib/navigation';
import { head } from '@/platform/head';
import { ScreenVisit } from '@/ui/components/screen';

/**
 * SCR-create: choosing photos, a video or a color to write on, making each slide, then the caption
 * and the tags. A screen on a phone and a dialog from the medium shell up, in one frame that stays
 * while the studio loads and while the stages change.
 */
export function CreateScreenView({
  vm,
  behind = false,
  takesOver = false,
  sent = false,
  still,
}: {
  vm: PostStudioViewModel;
  /** The dialog form waits behind another page. */
  behind?: boolean;
  /** The dialog form follows one that stood while its code loaded. */
  takesOver?: boolean;
  /** The post was sent, and the dialog form is on its way out. */
  sent?: boolean;
  /** A moment of a gesture, for a still. */
  still?: StudioStill;
}): JSX.Element {
  const studio = useStudio();
  return (
    <ScreenVisit>
      <CreateFrame vm={vm} behind={behind} takesOver={takesOver} sent={sent}>
        {studio.parts !== null ? (
          <studio.parts.CreateStudio vm={vm} {...(still === undefined ? {} : { still })} />
        ) : studio.failed ? (
          <StudioFailed vm={vm} onRetry={studio.retry} />
        ) : (
          <StudioWaiting vm={vm} />
        )}
      </CreateFrame>
    </ScreenVisit>
  );
}

/** One post from its start to its hand-over or its discard. */
function CreateRun({ onEnded }: { onEnded: () => void }): JSX.Element {
  const inFront = useScreenFocused();
  const vm = useCreateViewModel({ presentation: 'screen', onEnded, inFront });
  return <CreateScreenView vm={vm} />;
}

/**
 * SCR-create as a route: the screen form, under its own document title. A tab's screen stays mounted
 * behind the others, so each post is a run of its own and leaves nothing to the next.
 */
export function CreateScreen(): JSX.Element {
  const { t } = useTranslation(POST_NAMESPACES);
  const [run, setRun] = useState(0);
  return (
    <>
      <head.Title>{t('common:documentTitle', { title: t('post:create.title') })}</head.Title>
      <CreateRun
        key={run}
        onEnded={() => {
          setRun((last) => last + 1);
        }}
      />
    </>
  );
}
