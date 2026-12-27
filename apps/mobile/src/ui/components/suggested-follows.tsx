import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import { Avatar } from './avatar';
import { useLargerText } from './crowded-beside';
import { WordSpace } from './fact-row';
import { FollowButton } from './follow-button';
import { ListRow, RowNameContext } from './list-row';
import { OfficeTile } from './office-tile';
import { SectionHeader } from './section-header';
import { Text } from './text';

type SuggestedKind = 'user' | 'person' | 'office';

export type SuggestedFollowsProps = {
  /** The module's head, translated: "People in your races". */
  title: string;
  items: readonly {
    kind: SuggestedKind;
    id: string;
    /** A user's or a person's photo; null draws the initials. */
    image: { key: string; url: string } | null;
    /** An office's illustration id; null for a user or a person. */
    illustration: string | null;
    name: string | null;
    handle: string | null;
    /** The public reason the item is suggested, translated by the caller. */
    line: string;
    href: string;
    following: boolean;
    /** Default true. False where the caller has no follow action for the item. */
    canFollow?: boolean;
  }[];
  onToggleFollow: (kind: SuggestedKind, id: string) => void;
  placement: 'feed' | 'aside';
  testID: string;
};

// C-SuggestedFollows
export const SUGGESTED_FOLLOWS_MAX = { feed: 3, aside: 5 } as const;
/** The lines a long office title takes beside the button in the narrow right column. */
const ASIDE_TITLE_LINES = 4;
/** The lines the reason takes there: every reason of the catalog is whole in three. */
const ASIDE_REASON_LINES = 3;

const AT = '@';

const ROWS: ViewStyle = { rowGap: space.x2 };
// In the feed the module stands on the ground between two feed gaps, as far from the card over it
// and the card under it as a section is from what comes before it.
const IN_FEED: ViewStyle = { paddingVertical: space.x3 };

/**
 * C-SuggestedFollows: people, accounts and offices to follow, as a native module on the page's
 * ground with no canvas. A head in capitals, then row cards: a round avatar for a person or an
 * account and a square tile for an office, the name over the public reason, and a small Follow
 * button beside the row's link. An item nobody can follow yet has no button and stays a link. It
 * draws the first items it is given, up to three in the feed and five in the right column, and
 * nothing at all without items. In the right column the name keeps to four lines and the reason to
 * three, and the button stays beside the name. The reason is printed as given: the component never
 * builds one.
 */
export function SuggestedFollows({
  title,
  items,
  onToggleFollow,
  placement,
  testID,
}: SuggestedFollowsProps): JSX.Element | null {
  const layout = useBreakpoint();
  const larger = useLargerText();
  const drawn = items.slice(0, SUGGESTED_FOLLOWS_MAX[placement]);
  if (drawn.length === 0) {
    return null;
  }
  // In the feed the module is as wide as a card and stands where a card does.
  const placed: ViewStyle | null =
    placement === 'feed'
      ? {
          ...IN_FEED,
          width: layout.canvasWidth,
          marginHorizontal: layout.breakpoint === 'compact' ? space.feedGap : 0,
        }
      : null;
  return (
    <View style={placed} testID={testID}>
      <SectionHeader label={title} level={2} />
      <View style={ROWS}>
        {drawn.map((item) => {
          const shown = item.name ?? (item.handle === null ? '' : AT + item.handle);
          return (
            // The row says its name and its reason, in the order they are drawn.
            <RowNameContext.Provider
              key={`${item.kind}:${item.id}`}
              value={`${shown}. ${item.line}`}
            >
              <ListRow
                size="regular"
                form="floating"
                leading={
                  item.kind === 'office' ? (
                    <OfficeTile illustration={item.illustration} size="md" decorative={true} />
                  ) : (
                    // The name is printed beside it.
                    <Avatar
                      size="sm"
                      image={item.image}
                      name={item.name}
                      handle={item.handle}
                      decorative={true}
                    />
                  )
                }
                title={shown}
                {...(placement === 'aside' ? { titleLines: ASIDE_TITLE_LINES } : {})}
                // In the feed the reason wraps. The narrow right column holds it to three lines, and
                // with larger text no line is cut.
                subtitle={
                  <>
                    <WordSpace />
                    <Text
                      role="caption"
                      tone="secondary"
                      {...(placement === 'aside' && !larger
                        ? { numberOfLines: ASIDE_REASON_LINES }
                        : {})}
                    >
                      {item.line}
                    </Text>
                  </>
                }
                {...(item.canFollow === false
                  ? {}
                  : {
                      trailing: {
                        kind: 'action',
                        // In the right column the button never goes under the name.
                        beside: placement === 'aside',
                        node: (
                          <FollowButton
                            size="sm"
                            // In the narrow column the check's room goes to the name.
                            checked={placement === 'feed'}
                            following={item.following}
                            onToggle={() => {
                              onToggleFollow(item.kind, item.id);
                            }}
                            subject={shown}
                            itemKey={`suggest:${item.kind}:${item.id}`}
                            testID={`${testID}-${item.id}`}
                          />
                        ),
                      },
                    })}
                href={item.href}
                testID={`${testID}-row-${item.id}`}
              />
            </RowNameContext.Provider>
          );
        })}
      </View>
    </View>
  );
}
