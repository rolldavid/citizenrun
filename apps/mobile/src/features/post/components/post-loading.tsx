import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Screen } from '@/ui/components/screen';
import { SKELETON_TEXT_BAR, Skeleton } from '@/ui/components/skeleton';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { PostMediaTarget } from './post-media-target';
import { PanesFrame } from './post-panes-frame';
import type { PanesFrameProps } from './post-panes-frame';
import { usePostT } from './use-post-t';

/** How many rows stand in for the comments while the post loads. */
const LOADING_ROWS = 3;
/** The two short bars beside the card's avatar: a name and a line under it. */
const HEADER_BARS = ['40%', '25%'] as const;
/** The lines under the box: the row of actions and the caption. */
const UNDER_LINES = 2;

// The blocks stand where they are from the first frame, and what does not fit under them is cut
// off: a page that loads has nothing to scroll to.
const STILL: ViewStyle = { flex: 1, overflow: 'hidden' };
const ROWS: ViewStyle = { paddingTop: space.x4 };
// The card the blocks stand in: the post's own, with its corners and its room under the last line.
const CARD: ViewStyle = { borderRadius: radius.card, paddingBottom: space.cardPadding };
// As high as the header of the post's card, whose menu button is one touch target high, so the
// box under it stands where the media will.
const CARD_HEADER: ViewStyle = {
  paddingVertical: space.x2,
  paddingHorizontal: space.cardPadding,
};
const CARD_HEADER_ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  minHeight: size.target,
};
const CARD_HEADER_BARS: ViewStyle = { flex: 1, gap: space.x2 };
// The media stands inside the card's edges, with corners of its own.
const CARD_MEDIA: ViewStyle = { paddingHorizontal: space.x2 };
const CARD_MEDIA_CUT: ViewStyle = { borderRadius: radius.row, overflow: 'hidden' };
const CARD_UNDER: ViewStyle = { paddingTop: space.x2, paddingHorizontal: space.cardPadding };
// The room over the two panes of the loaded post's page.
const PANES_PAGE: ViewStyle = { paddingTop: space.x4 };

/** Out of a screen reader's way: every loading block after the first, which says nothing new. */
const QUIET = {
  'aria-hidden': true,
  accessibilityElementsHidden: true,
  importantForAccessibility: 'no-hide-descendants',
} as const;

export type PostLoadingProps = {
  /** The key the post shares with the grid cells that open it; null on no route of a post. */
  heroKey: string | null;
  onBack: () => void;
};

/**
 * The post's card while the post loads: the blocks of a loading card, laid out here so that the
 * 4:5 box is a view of its own. A photo that grows from a grid lands on that box and waits there
 * for the post (MO-grid-to-post).
 */
function LoadingCard({ heroKey }: { heroKey: string | null }): JSX.Element {
  const theme = useTheme();
  return (
    <View
      style={[CARD, elevationStyle(theme.name, 'card'), { backgroundColor: theme.color.surface }]}
    >
      <View style={CARD_HEADER}>
        <View style={CARD_HEADER_ROW}>
          <View>
            <Skeleton shape="circle" />
          </View>
          <View {...QUIET} style={CARD_HEADER_BARS}>
            {HEADER_BARS.map((width) => (
              <View key={width} style={{ width }}>
                <Skeleton shape="block" height={SKELETON_TEXT_BAR} />
              </View>
            ))}
          </View>
        </View>
      </View>
      <View style={CARD_MEDIA}>
        <PostMediaTarget heroKey={heroKey} ready={false}>
          <View {...QUIET} style={CARD_MEDIA_CUT}>
            <Skeleton shape="canvas" />
          </View>
        </PostMediaTarget>
      </View>
      <View {...QUIET} style={CARD_UNDER}>
        <Skeleton shape="line" lines={UNDER_LINES} />
      </View>
    </View>
  );
}

/**
 * The frame with one card and three rows standing in for the post and its comments. The screen
 * does not scroll, so its blocks do not rise as they enter (MO-entrance): the box a photo flies to
 * stands still, where the post's media will. At expanded the loaded post is two panes, so the
 * blocks that stand for it are the two panes' own, in the same width.
 */
export function PostLoading({ heroKey, onBack }: PostLoadingProps): JSX.Element {
  const { t } = usePostT();
  const layout = useBreakpoint();
  if (layout.breakpoint === 'expanded') {
    return (
      <Screen
        width="profile"
        scroll={false}
        appBar={{ variant: 'screen', title: t('post:title'), onBack }}
        testID="post.screen"
      >
        <View style={PANES_PAGE}>
          <PostPanesLoading form="page" heroKey={heroKey} settled={true} />
        </View>
      </Screen>
    );
  }
  return (
    <Screen
      width="column"
      scroll={false}
      appBar={{ variant: 'screen', title: t('post:title'), onBack }}
      testID="post.screen"
    >
      {/* The view that cuts the blocks off reaches over the screen's gutters, so the card that
          stands in them is drawn whole. */}
      <View style={[STILL, { marginHorizontal: -layout.gutter, paddingHorizontal: layout.gutter }]}>
        {/* The card stands where the post's own does: the feed gap inside each edge of a phone,
            and the width of the column from medium up. */}
        <View
          style={{
            marginHorizontal: (layout.breakpoint === 'compact' ? space.feedGap : 0) - layout.gutter,
          }}
        >
          <LoadingCard heroKey={heroKey} />
        </View>
        <View style={ROWS}>
          {Array.from({ length: LOADING_ROWS }, (_row, row) => (
            <View key={row} {...QUIET}>
              <Skeleton shape="row" />
            </View>
          ))}
        </View>
      </View>
    </Screen>
  );
}

/**
 * The two panes while the post loads, in the dialog over the page it was opened from: the 4:5 box
 * on the well, where a photo that grows from a grid lands and waits, and rows standing in for the
 * author and the comments.
 */
export function PostPanesLoading({
  form,
  heroKey,
  settled,
}: {
  form: PanesFrameProps['form'];
  heroKey: string | null;
  /** True once the dialog has come in: the box stands where it will stay. */
  settled: boolean;
}): JSX.Element {
  const layout = useBreakpoint();
  return (
    <PanesFrame
      form={form}
      media={
        // A box says where it stands when it mounts. The dialog grows as it comes in, so the box
        // is mounted again once the dialog has: the frame it says then is the one it keeps.
        <PostMediaTarget key={settled ? 'settled' : 'coming-in'} heroKey={heroKey} ready={false}>
          <Skeleton shape="canvas" />
        </PostMediaTarget>
      }
      side={
        <View {...QUIET} style={{ paddingHorizontal: layout.gutter }}>
          {Array.from({ length: LOADING_ROWS + 1 }, (_row, row) => (
            <Skeleton key={row} shape="row" />
          ))}
        </View>
      }
    />
  );
}
