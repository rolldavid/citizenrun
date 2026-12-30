import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useSharePress } from '@/lib/shares-open';
import { size, space } from '@/ui/tokens';

import { Button, QUIET_INSET } from './button';
import { useLineTarget } from './line-target';
import { Link } from './link';
import { ListRow } from './list-row';
import { ROW_ROOM } from './row-room';
import { Rule } from './rule';
import { Sheet } from './sheet';
import { useSheetOpen } from './sheet-open';

export type VoteRowDetailProps = {
  open: boolean;
  onClose: () => void;
  /** The measure's identifier. */
  title: string;
  /** With `url` an official page outside the app, with `href` a page of the app. */
  links: readonly {
    id: string;
    label: string;
    url: string | null;
    href: string | null;
  }[];
  /**
   * Shares the row. `main`: it stands first, as a button; else it is the last of the quiet ones.
   * `onStands` is called once the share window stands, for one that opens it.
   */
  share: { label: string; onPress: () => void; onStands?: () => void; main?: boolean } | null;
  testID: string;
};

/** A link as it is drawn: an official page, or a page of the app. */
type DrawnLink =
  { id: string; label: string; url: string } | { id: string; label: string; href: string };

// A sheet no taller than its window: what it holds gives way and scrolls.
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
// Each outside link keeps a target's height to itself.
const ITEM: ViewStyle = {
  minHeight: size.target,
  justifyContent: 'center',
  paddingVertical: space.x3,
};
const LINK_LINE = { role: 'body' } as const;
const FOOT: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginHorizontal: -QUIET_INSET,
};
// The one button with a frame: its frame stands on the edge the quiet ones' words stand on.
const FRAMED: ViewStyle = { marginLeft: QUIET_INSET };

/** Shares the row; one that opens the share window shows that it waits while the window is on its way. */
function ShareControl({
  share,
  testID,
}: {
  share: NonNullable<VoteRowDetailProps['share']>;
  testID: string;
}): JSX.Element {
  const { waiting, press } = useSharePress(share.onPress, share.onStands, useSheetOpen());
  return (
    <Button
      variant={share.main === true ? 'secondary' : 'quiet'}
      size="sm"
      {...(share.main === true ? { icon: 'share' as const } : {})}
      label={share.label}
      busy={waiting}
      onPress={press}
      testID={testID}
    />
  );
}

/**
 * C-VoteRowDetail: what is one tap behind a vote row. A sheet, and a centered dialog on a wider
 * window, named by the measure's identifier: the official page, the measure's page, and at the foot
 * the row's own link. It lists no member and no other member's vote, and nothing is fetched from a
 * link. Following the measure's page closes it.
 */
export function VoteRowDetail({
  open,
  onClose,
  title,
  links,
  share,
  testID,
}: VoteRowDetailProps): JSX.Element {
  const linkTarget = useLineTarget('body', 'text');
  // A link opens an official page outside the app, or a page of the app; one with neither is left out.
  const drawn = links.flatMap((link): DrawnLink[] => {
    if (link.url !== null) {
      return [{ id: link.id, label: link.label, url: link.url }];
    }
    return link.href === null ? [] : [{ id: link.id, label: link.label, href: link.href }];
  });
  const shareButton =
    share === null ? null : <ShareControl share={share} testID={`${testID}-share`} />;
  const foot =
    shareButton === null ? undefined : (
      <View style={FOOT}>
        {share?.main === true ? <View style={FRAMED}>{shareButton}</View> : shareButton}
      </View>
    );
  return (
    <Sheet
      open={open}
      onClose={onClose}
      title={title}
      testID={testID}
      {...(foot === undefined ? {} : { footer: foot })}
    >
      <ScrollView
        style={SCROLLER}
        contentContainerStyle={ROW_ROOM.content}
        showsVerticalScrollIndicator={false}
      >
        {drawn.length === 0 ? null : (
          <View role="list">
            {drawn.map((link, index) => (
              <View key={link.id} role="listitem">
                {index === 0 ? null : <Rule variant="soft" />}
                {'href' in link ? (
                  <ListRow
                    title={link.label}
                    trailing={{ kind: 'chevron' }}
                    href={link.href}
                    onPress={onClose}
                    testID={`${testID}-${link.id}`}
                  />
                ) : (
                  <View style={ITEM}>
                    <Link
                      external={true}
                      href={link.url}
                      line={LINK_LINE}
                      drawn={linkTarget}
                      testID={`${testID}-${link.id}`}
                    >
                      {link.label}
                    </Link>
                  </View>
                )}
              </View>
            ))}
          </View>
        )}
      </ScrollView>
    </Sheet>
  );
}
