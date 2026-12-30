import type { SharedValue } from 'react-native-reanimated';

import { useWorkletStyle } from '@/ui/motion';

import type { WideFrame } from '../scene/wide/frame';

/** How the wide scene moves words that are the page's own; in their place while there is no scene. */
export function useSceneStyle(
  frame: SharedValue<WideFrame | null>,
  id: string,
): ReturnType<typeof useWorkletStyle> {
  return useWorkletStyle(() => {
    'worklet';
    const part = frame.get()?.parts[id];
    return part === undefined
      ? { opacity: 1, transform: [] }
      : { opacity: part.o, transform: [{ translateY: part.y }, { scale: part.sx }] };
  }, [frame, id]);
}
