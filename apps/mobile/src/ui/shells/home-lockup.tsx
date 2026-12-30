import { MARK_BESIDE_NAME } from '@citizenrun/cards/shell';
import { LANDING_PATH } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';

import { Link } from '@/ui/components/link';
import { Lockup } from '@/ui/components/lockup';
import type { LockupProps } from '@/ui/components/lockup';
import { size } from '@/ui/tokens';

/** A visitor's lockup in the app: the way back to the landing (D-1184). */
export function HomeLockup({ testID, ...lockup }: LockupProps & { testID: string }): JSX.Element {
  const { t } = useTranslation('common');
  const { form, capHeight } = lockup;
  return (
    <Link
      href={LANDING_PATH}
      variant="bare"
      label={t('ui.visitor.start')}
      drawn={{
        // With the name it is wider than a target anyway.
        width: form === 'mark' ? capHeight * MARK_BESIDE_NAME.side : size.target,
        height: size.chipSmall,
      }}
      testID={testID}
    >
      <Lockup {...lockup} />
    </Link>
  );
}
