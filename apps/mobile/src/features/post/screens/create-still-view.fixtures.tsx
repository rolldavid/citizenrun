import type { JSX } from 'react';

import { CREATE_STILLS } from '@/features/post/components/studio/create-stills.fixtures';
import type { PostStudioViewModel } from '@/features/post/view-models/create.types';
import { useSlideFaces } from '@/features/post/view-models/use-slide-faces';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';

import { CreateScreenView } from './create-screen';

/**
 * SCR-create for the gallery alone: each fixture in the form its window has in the app, a screen at
 * compact and a dialog from there up, and a moment of a gesture where the fixture stands for one.
 */
export function CreateStillView({ vm }: { vm: PostStudioViewModel }): JSX.Element {
  const { breakpoint } = useBreakpoint();
  // The view-model loads the faces in the app; a still has none.
  useSlideFaces();
  const still = CREATE_STILLS.get(vm);
  const phone = breakpoint === 'compact';
  const drawn: PostStudioViewModel = phone
    ? { ...vm, presentation: 'screen' }
    : {
        ...vm,
        presentation: 'dialog',
        capabilities: {
          capture: vm.capabilities.capture && vm.presentation === 'dialog',
          drop: true,
        },
      };
  return <CreateScreenView vm={drawn} {...(still === undefined ? {} : { still })} />;
}
