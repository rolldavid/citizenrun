import { formatInstant } from '@citizenrun/shared';
import type { JSX } from 'react';

import { Notice } from '@/ui/components/notice';
import { Text } from '@/ui/components/text';

import { useSealedCtx } from './use-sealed-ctx';

/** Starting over was pressed, and goes by itself: when. */
export function StartsOverLine({
  at,
  isCard = false,
}: {
  at: string;
  isCard?: boolean;
}): JSX.Element {
  const { t, zone, locale } = useSealedCtx();
  const text = t('unlock:startsOver', { time: formatInstant(at, zone, locale, 'time') });
  return isCard ? (
    <Notice kind="info" text={text} testID="sealed.starts-over" />
  ) : (
    <Text role="body" tone="secondary" align="center">
      {text}
    </Text>
  );
}
