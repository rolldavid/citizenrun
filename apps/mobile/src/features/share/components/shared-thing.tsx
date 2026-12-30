import { loadShareCatalogs } from '@citizenrun/shared';
import type { SharedThing } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { onDemand } from '@/lib/on-demand';
import { useNow } from '@/lib/now';
import { Button } from '@/ui/components/button';
import { Skeleton } from '@/ui/components/skeleton';
import { Text } from '@/ui/components/text';
import { useTheme } from '@/ui/theme';
import { space } from '@/ui/tokens';

import type { SharedRow } from './shared-look';
import { useShareT } from './use-share-t';

// A shared thing where people read it: in a feed, on the page of its post, in a grid and in a
// message. Its drawings and their words load together when the first one is drawn.
const look = onDemand(async () => {
  const [parts] = await Promise.all([import('./shared-look'), loadShareCatalogs()]);
  return parts;
});

// The box of a post, where the drawing did not arrive.
const FAILED: ViewStyle = {
  width: '100%',
  aspectRatio: 4 / 5,
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.x3,
  padding: space.x4,
};

/**
 * The card of a shared thing in the 4:5 box of its post, in a feed and on the post's page. The box
 * keeps its size while the drawing loads, and offers to try again where it did not arrive.
 */
export function SharedThingBox({
  shared,
  onOpenThing,
  testID,
}: {
  shared: SharedThing;
  /** Told the page of the thing as a press goes there. */
  onOpenThing?: (href: string) => void;
  testID: string;
}): JSX.Element {
  const { t } = useShareT();
  const theme = useTheme();
  const { parts, failed, retry } = look.useParts();
  if (parts !== null) {
    return <parts.SharedCardInBox shared={shared} onOpenThing={onOpenThing} testID={testID} />;
  }
  if (!failed) return <Skeleton shape="canvas" />;
  return (
    <View style={[FAILED, { backgroundColor: theme.color.well }]} testID={testID}>
      <Text role="body" tone="secondary">
        {t('share:cardFailed')}
      </Text>
      <Button
        variant="quiet"
        label={t('common:ui.retry')}
        onPress={retry}
        testID={`${testID}-retry`}
      />
    </View>
  );
}

/** The words of shared things, which come with their drawings. */
export type SharedWords = {
  /** What the card is read as. */
  alt: (shared: SharedThing) => string;
  row: (shared: SharedThing) => SharedRow;
};

/** The words of shared things; null until they have loaded, and while `wanted` is false. */
export function useSharedWords(wanted: boolean): SharedWords | null {
  const { t, locale } = useShareT();
  const now = useNow();
  const { parts } = look.useParts(wanted);
  return useMemo(() => {
    if (parts === null) return null;
    const ctx = { locale, now };
    return {
      alt: (shared) => parts.sharedAlt(shared, t, ctx),
      row: (shared) => parts.sharedRow(shared, t, ctx),
    };
  }, [parts, t, locale, now]);
}
