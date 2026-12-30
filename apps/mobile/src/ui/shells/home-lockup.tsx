import { LANDING_PATH } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { Link } from '@/ui/components/link';
import { Lockup } from '@/ui/components/lockup';
import type { LockupProps } from '@/ui/components/lockup';
import { size } from '@/ui/tokens';

/** The mark alone, the least of the lockup; its target reaches past it to the smallest one. */
const DRAWN = { width: size.icon.standard, height: size.chipSmall };

/** A visitor's lockup in the app: the way back to the landing (D-1184). */
export function HomeLockup({ testID, ...lockup }: LockupProps & { testID: string }): JSX.Element {
  return (
    <Link
      href={LANDING_PATH}
      variant="bare"
      label={useTranslation('common').t('ui.visitor.start')}
      drawn={DRAWN}
      testID={testID}
    >
      <Lockup {...lockup} />
    </Link>
  );
}
