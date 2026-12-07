import { lazy, Suspense } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useTheme } from '@/ui/theme';
import { rule, size, space } from '@/ui/tokens';

import type { ComposerProps } from './composer';
import type { CropperProps } from './cropper';
import { Skeleton } from './skeleton';

// The cropper and the composer are asked for when a screen first draws one, and never before: a
// route that draws neither does not carry them (D-164). Nothing else imports the two modules.
const LoadedCropper = lazy(async () => ({ default: (await import('./cropper')).Cropper }));
const LoadedComposer = lazy(async () => ({ default: (await import('./composer')).Composer }));

/** The composer's bar with nothing in it, as high as the bar with its field one line high. */
function ComposerFrame(): JSX.Element {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View
      style={{
        height: size.target + space.x2 * 2 + insets.bottom,
        backgroundColor: theme.color.bg,
        borderTopWidth: rule.hairline,
        borderTopColor: theme.color.ruleSoft,
      }}
    />
  );
}

/** C-Cropper, loaded on demand: a canvas skeleton stands in its place until it arrives. */
export function LazyCropper(props: CropperProps): JSX.Element {
  return (
    <Suspense fallback={<Skeleton shape="canvas" />}>
      <LoadedCropper {...props} />
    </Suspense>
  );
}

/** C-Composer, loaded on demand: its empty bar stands in its place until it arrives. */
export function LazyComposer(props: ComposerProps): JSX.Element {
  return (
    <Suspense fallback={<ComposerFrame />}>
      <LoadedComposer {...props} />
    </Suspense>
  );
}
