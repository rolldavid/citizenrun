import { noop } from '@/lib/view-models/__fixtures__/common';

import type { WayInRequestedViewModel } from './way-in-requested.types';

export const wayInRequested = {
  open: true,
  onClose: noop,
  onSignIn: noop,
} satisfies WayInRequestedViewModel;
