import type { JSX, ReactNode, RefObject } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { elevationStyle } from '@/ui/elevation';
import { canvasWidthWithin, useBreakpoint } from '@/ui/shells/use-breakpoint';
import type { Layout } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size } from '@/ui/tokens';

const ROW: ViewStyle = { flexDirection: 'row' };
const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const MEDIA_PANE: ViewStyle = {
  flex: 1,
  minWidth: 0,
  alignItems: 'center',
  justifyContent: 'center',
};
const MEDIA_BOX: ViewStyle = { width: '100%' };
// The page's card: its corners cut the picture, and its shadow stands on the view outside the cut.
const CARD: ViewStyle = { alignSelf: 'center', maxWidth: '100%', borderRadius: radius.card };
const CARD_CUT: ViewStyle = { ...ROW, borderRadius: radius.card, overflow: 'hidden' };
const SIDE_WIDTH = size.messagesList;
const SIDE: ViewStyle = { width: SIDE_WIDTH };
/** The media's box is at most this share of the screen's height: its dialog and its page hold it. */
const BOX_HEIGHT_SHARE = 0.8;

/**
 * The widest the media's 4:5 box is beside the pane of the words: a canvas of the feed, and
 * narrower in a short window.
 */
function panesBoxWidth(layout: Layout): number {
  return canvasWidthWithin(layout, BOX_HEIGHT_SHARE * layout.freeHeight);
}
// The pane is as tall as the media beside it: what it holds never makes the row taller.
const SIDE_FILL: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };

export type PanesFrameProps = {
  /**
   * 'page': one card made to the picture's size, on the page's ground. 'dialog': the panes fill the
   * dialog. In both the picture is the left pane from edge to edge.
   */
  form: 'page' | 'dialog';
  /** What stands in the 4:5 box of the left pane. */
  media: ReactNode;
  /** What fills the right pane, from its top to its foot. */
  side: ReactNode;
  /** Reaches the row of the two panes, for a caller that reads where it stands. */
  row?: RefObject<HostInstance | null>;
};

/**
 * The two panes of a post at expanded: at the left the media's box on the well, never wider than a
 * canvas of the feed and never taller than four fifths of the screen, so its height stays inside
 * the dialog and the window, then the pane of the words, as tall as the media. The picture fills
 * its side, and the two grounds alone separate it from the words: the dialog is made to the
 * picture's size, and so is the card the page draws round both. The loaded post and the blocks that stand for it while it loads are laid out by this one frame, so
 * the box is in the same place in both.
 */
export function PanesFrame({ form, media, side, row }: PanesFrameProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const panes = (
    <>
      <View style={[MEDIA_PANE, { backgroundColor: theme.color.well }]}>
        <View style={MEDIA_BOX}>{media}</View>
      </View>
      <View style={SIDE}>
        <View style={SIDE_FILL}>{side}</View>
      </View>
    </>
  );
  if (form === 'dialog') {
    return (
      <View ref={row} style={[ROW, FILL]}>
        {panes}
      </View>
    );
  }
  return (
    <View
      style={[
        CARD,
        elevationStyle(theme.name, 'card'),
        { width: panesBoxWidth(layout) + SIDE_WIDTH, backgroundColor: theme.color.surface },
      ]}
    >
      <View ref={row} style={CARD_CUT}>
        {panes}
      </View>
    </View>
  );
}
