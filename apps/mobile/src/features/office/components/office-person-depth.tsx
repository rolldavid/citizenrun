import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { PositionSummary } from '@/ui/components/position-summary';
import { Pressable } from '@/ui/components/pressable';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { focusTarget } from '@/ui/focus';
import { radius, size, space } from '@/ui/tokens';

import type { OfficeBlockProps } from './office-sheets';
import { presentPersonDepth } from './present-office-win';
import type { SupportProps } from './present-office-win';

export type OfficePersonDepthProps = OfficeBlockProps & {
  /** The row's place among the holders and then the candidates of the page, from 0. */
  index: number;
  person: { id: string; name: string };
  /** The person's page; null for a person who has none. */
  href: string | null;
  /** The candidacy whose campaign links the row may open to; a holder's row has none. */
  candidacyId?: string;
};

// The control starts where the row's words start, and is a full target.
const CONTROL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  paddingHorizontal: space.rowPadding,
  paddingVertical: space.x1,
};
const LABEL: ViewStyle = { flex: 1, minWidth: 0 };
// What the row opens to stands on the page's ground, under the row and inside its edges.
const PANEL: ViewStyle = {
  gap: space.x4,
  paddingHorizontal: space.rowPadding,
  paddingTop: space.x1,
  paddingBottom: space.x3,
};
const POSITIONS: ViewStyle = { gap: space.x6 };
const GROUP: ViewStyle = { gap: space.x3 };
const LINKS: ViewStyle = { gap: space.x3 };
const LINK_LINE = { role: 'label' } as const;
// The site's name under a link is part of its target: a press on it falls through. Over the first link
// the row that opens the panel ends its own.
const LINK_ROOM = { top: space.x1 };
// The last position's button ends its target in the gap over the link to all of them, and the next
// person's row begins right under the panel: with these 4 points its own target fits between the two.
const ALL: ViewStyle = { paddingVertical: space.x1 };
const ALL_ROOM = { top: space.x3 };
const SOURCES: ViewStyle = { gap: space.x1 };

/** A campaign's own pages, each with its host, then where the links were read. */
function Support({ support }: { support: SupportProps }): JSX.Element {
  const linkTarget = useLineTarget('label', 'text');
  return (
    <View style={GROUP} testID={support.testID}>
      {support.head === null ? null : (
        <Text role="eyebrow" tone="secondary" heading={3}>
          {support.head}
        </Text>
      )}
      <View style={LINKS}>
        {support.links.map((link) => (
          <View key={link.key}>
            <Link
              href={link.url}
              external={true}
              line={LINK_LINE}
              drawn={linkTarget}
              room={LINK_ROOM}
              testID={link.testID}
            >
              {link.label}
            </Link>
            <View pointerEvents="none">
              <Text role="meta" tone="secondary" selectable={true}>
                {link.host}
              </Text>
            </View>
          </View>
        ))}
      </View>
      <View style={SOURCES}>
        {support.sources.map((source) =>
          source.onPress === null ? (
            <Text key={source.testID} role="meta" tone="secondary" testID={source.testID}>
              {source.text}
            </Text>
          ) : (
            <SourceLink
              key={source.testID}
              confidence={null}
              text={source.text}
              onPress={source.onPress}
              testID={source.testID}
            />
          ),
        )}
      </View>
    </View>
  );
}

/**
 * Under a holder's or a candidate's row: the control that opens the person's positions on the
 * viewer's issues and, for a candidate, the ways to help (D-943, D-945, D-948). One person is open
 * at a time. Every person gets the same control and the same layout, in the order the page lists
 * them; a person with neither positions nor links has no control. Opening moves focus to what
 * appeared.
 */
export function OfficePersonDepth({
  data,
  t,
  ctx,
  index,
  person,
  href,
  candidacyId,
}: OfficePersonDepthProps): JSX.Element | null {
  const linkTarget = useLineTarget('label', 'text');
  // The issue whose quotes are open; a row shows them only while it is open itself.
  const [openQuotes, setOpenQuotes] = useState<string | null>(null);
  const depth = presentPersonDepth(
    {
      index,
      person,
      href,
      positions: data.positions[person.id],
      support: candidacyId === undefined ? undefined : data.support[candidacyId],
      issues: data.issues,
    },
    t,
    ctx,
    {
      openPerson: data.openPerson.id,
      onTogglePerson: data.openPerson.onToggle,
      openQuotes,
      onToggleQuotes: (issueId) => {
        setOpenQuotes((now) => (now === issueId ? null : issueId));
      },
      onOpenLink: data.onOpenSource,
    },
  );
  const open = depth?.control.open ?? false;
  const panel = useRef<ViewInstance>(null);
  const wasOpen = useRef(open);
  useEffect(() => {
    if (open && !wasOpen.current && panel.current !== null) {
      focusTarget(panel.current);
    }
    wasOpen.current = open;
  }, [open]);

  if (depth === null) {
    return null;
  }
  const { control, positions, allPositions, support } = depth;
  return (
    <View>
      <Pressable
        role="button"
        label={control.label}
        state={{ expanded: control.open }}
        feedback="fill"
        hover="fill"
        radius={radius.small}
        onPress={control.onPress}
        testID={control.testID}
      >
        <View style={CONTROL}>
          <View style={LABEL}>
            <Text role="label">{control.label}</Text>
          </View>
          {/* The chevron swaps in one frame: a cut, with reduced motion or without. */}
          <Icon
            name={control.open ? 'chevronDown' : 'chevronRight'}
            size="medium"
            tone="secondary"
          />
        </View>
      </Pressable>
      {control.open ? (
        <View ref={panel} tabIndex={-1} style={PANEL}>
          {positions.length === 0 ? null : (
            <View style={GROUP}>
              {depth.positionsHead === null ? null : (
                <Text role="eyebrow" tone="secondary" heading={3}>
                  {depth.positionsHead}
                </Text>
              )}
              <View style={POSITIONS}>
                {positions.map((position) => (
                  <PositionSummary key={position.testID} {...position} ground="bg" />
                ))}
              </View>
              {allPositions === null ? null : (
                <View style={ALL}>
                  <Link
                    href={allPositions.href}
                    line={LINK_LINE}
                    drawn={linkTarget}
                    room={ALL_ROOM}
                    testID={allPositions.testID}
                  >
                    {allPositions.label}
                  </Link>
                </View>
              )}
            </View>
          )}
          {support === null ? null : <Support support={support} />}
        </View>
      ) : null}
    </View>
  );
}
