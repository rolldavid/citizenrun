import { onDemand } from '@/lib/on-demand';

/** Loads the emojis of the message bar when they are asked for, or once a page is quiet. */
export const {
  load: loadEmojiPanel,
  useParts: useEmojiPanel,
  useAhead: useEmojiPanelAhead,
} = onDemand(() => import('./emoji-panel'));
