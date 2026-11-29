import { useLocalSearchParams } from 'expo-router';

// The module itself, not the feature's index: a module that two lazy routes share moves into the
// chunk every page loads, and the index also carries the screen registry and its fixtures (D-164).
import { GalleryScreen } from '@/features/dev/screens/gallery-screen';

export default function GalleryRoute() {
  const { theme, textScale, reducedMotion, only } = useLocalSearchParams();
  return (
    <GalleryScreen
      initialTheme={theme === 'light' || theme === 'dark' ? theme : 'system'}
      initialTextScale={textScale === '1.3' ? 1.3 : 1}
      initialReducedMotion={reducedMotion === '1' ? true : null}
      only={typeof only === 'string' && only !== '' ? only : null}
    />
  );
}
