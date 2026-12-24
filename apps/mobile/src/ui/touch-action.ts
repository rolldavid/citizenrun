/**
 * The options of a gesture, with what a browser may still do by itself with a finger on its view.
 * A detector takes the same `touchAction`, but react-native-gesture-handler 3.3.0 sends the options
 * again after a render and drops the detector's word with them: the view then stops the page from
 * scrolling under the finger. Named here as well, it stays. A phone's gestures do not read it.
 */
export function useTouchAction<Options extends object>(
  touchAction: 'none' | 'pan-x' | 'pan-y' | 'manipulation',
  options: Options,
): Options {
  return { ...options, touchAction };
}
