import type { JSX } from 'react';

import { useCreateViewModel } from '@/features/post/view-models/use-create-view-model';

import { CreateScreenView } from './create-screen';

/** SCR-create over the app, from the medium shell up: the dialog form, closed by its owner. */
export function CreateDialog({ onClose }: { onClose: () => void }): JSX.Element {
  const vm = useCreateViewModel({ presentation: 'dialog', onClose });
  return <CreateScreenView vm={vm} />;
}
