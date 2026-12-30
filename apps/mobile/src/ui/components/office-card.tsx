import type { JSX, ReactElement } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { space } from '@/ui/tokens';

import { ActionRow } from './action-row';
import type { ActionRowProps } from './action-row';
import { CardShell } from './card-shell';
import { DeadlineLine } from './deadline-line';
import { LinkifiedText } from './linkified-text';
import { Meter } from './meter';
import type { MeterProps } from './meter';
import { OfficeTile } from './office-tile';
import type { RepostHeaderProps } from './repost-header';
import { SourceLink } from './source-link';
import type { SourceLinkProps } from './source-link';
import { Text } from './text';

/** A handle as it is written. */
const AT = '@';
/** The lines a sharer's note shows before the word that draws the rest (PC6A-33). */
const NOTE_LINES = 3;

export type OfficeCardProps = {
  /**
   * The office type's illustration id, the reason the card is shown, and the issue match under it.
   * `position` ("2 of 6") starts the second line of a page of a set, before the match.
   */
  header: {
    illustration: string | null;
    reason: string;
    match: string | null;
    position?: string | null;
  };
  /** The office's canvas, built by the caller. */
  canvas: ReactElement;
  altText: string;
  /** The office page. */
  href: string;
  /** Called when the box is activated, before the office page is opened. */
  onOpen?: () => void;
  actions: Extract<ActionRowProps, { kind: 'office' }>;
  ease: Omit<MeterProps, 'form' | 'testID'> | null;
  impact: Omit<MeterProps, 'form' | 'testID'> | null;
  /**
   * The closing line, with the caution sentence. Null where the canvas states the closing date: the
   * caution then ends the cost line.
   */
  closingLine: string | null;
  /**
   * What winning took and takes, as one line of clauses (D-943): the last result, the turnout, the
   * votes to win and the way onto the ballot. Null leaves the row out.
   */
  winLine: string | null;
  /** What it costs, and the caution where no closing line says it. Null when nothing can be said. */
  costLine: string | null;
  source: Omit<SourceLinkProps, 'testID'>;
  /** The line over a shared office, above the header. */
  repost?: RepostHeaderProps | null;
  /** A single sharer's note, drawn as the first meta row as a caption: the handle, then the words. */
  note?: { handle: string; text: string } | null;
  onOpenMenu: (() => void) | null;
  itemKey: string;
  testID: string;
};

type MeterInput = NonNullable<OfficeCardProps['ease']>;

// Two equal tiles side by side, clear of the buttons over them and of the glow under Run.
const METERS: ViewStyle = {
  flexDirection: 'row',
  columnGap: space.x2,
  marginTop: space.x2,
  marginBottom: space.x1,
};
const METER: ViewStyle = { flex: 1, minWidth: 0 };

// The row's target reaches past its line, over the room the meta block keeps round it.
const SOURCE: ViewStyle = { marginTop: -space.x1, marginBottom: -space.x3 };

/** The source row at the foot of an office's card: one line high to the eye, a whole target to a finger. */
export function CardSource(props: SourceLinkProps): JSX.Element {
  return (
    <View style={SOURCE}>
      <SourceLink {...props} />
    </View>
  );
}

/** The two meters of the row; null when the card has none. Scores arrive for both together. */
function metersOf(
  ease: MeterInput | null,
  impact: MeterInput | null,
): { ease: MeterInput; impact: MeterInput } | null {
  if (ease !== null && impact !== null) {
    return { ease, impact };
  }
  if (__DEV__ && (ease !== null || impact !== null)) {
    throw new Error('A meter row needs both meters.');
  }
  return null;
}

/** Between the position and the match on a header's second line. */
const DOT = ' · ';

/** The second line of the header: the position, then the match; null when the card has neither. */
function secondLineOf(header: OfficeCardProps['header']): string | null {
  const position = header.position ?? null;
  if (position === null) {
    return header.match;
  }
  return header.match === null ? position : position + DOT + header.match;
}

export type OfficeMetaProps = Pick<
  OfficeCardProps,
  'ease' | 'impact' | 'closingLine' | 'costLine' | 'source' | 'itemKey' | 'testID'
> & {
  /** The win line; left out, or null, draws no row. */
  winLine?: string | null;
};

/**
 * The meta rows of an office, wherever a card shows one: the two meters side by side, the closing
 * line where the canvas does not state the date, the win line where there is one, the cost line and
 * the source row, which is always there. For the cards alone: it is not in `@/ui`.
 */
export function OfficeMeta({
  ease,
  impact,
  closingLine,
  winLine = null,
  costLine,
  source,
  itemKey,
  testID,
}: OfficeMetaProps): JSX.Element {
  const meters = metersOf(ease, impact);
  return (
    <>
      {meters === null ? null : (
        <View style={METERS}>
          <View style={METER}>
            <Meter
              {...meters.ease}
              form="feed"
              itemKey={meters.ease.itemKey ?? `${itemKey}-ease`}
              testID={`${testID}-ease`}
            />
          </View>
          <View style={METER}>
            <Meter
              {...meters.impact}
              form="feed"
              itemKey={meters.impact.itemKey ?? `${itemKey}-impact`}
              testID={`${testID}-impact`}
            />
          </View>
        </View>
      )}
      {closingLine === null ? null : (
        <DeadlineLine variant="card" text={closingLine} testID={`${testID}-closing`} />
      )}
      {winLine === null ? null : (
        // A fact line in the cost line's role: no tag, no color of its own. It wraps, so a figure
        // is never cut with an ellipsis.
        <Text role="caption" testID={`${testID}-win`}>
          {winLine}
        </Text>
      )}
      {costLine === null ? null : (
        <Text role="caption" testID={`${testID}-cost`}>
          {costLine}
        </Text>
      )}
      <CardSource {...source} testID={`${testID}-source`} />
    </>
  );
}

/**
 * C-OfficeCard: an office with its canvas, in a sheet or under a share. One C-CardShell with the
 * office's canvas, the office action row and the office's meta rows. The header says why the office
 * is shown and never names it: the canvas does, whether it is the office's own card or a poster. A
 * shared office has its one line above the header, and a single sharer's note is the first meta
 * row: three lines, then the word that draws the rest.
 */
export function OfficeCard({
  header,
  canvas,
  altText,
  href,
  onOpen,
  actions,
  ease,
  impact,
  closingLine,
  winLine,
  costLine,
  source,
  repost,
  note,
  onOpenMenu,
  itemKey,
  testID,
}: OfficeCardProps): JSX.Element {
  const { t } = useTranslation('common');
  const secondLine = secondLineOf(header);
  return (
    <CardShell
      {...(repost === undefined ? {} : { repost })}
      header={{
        leading: <OfficeTile illustration={header.illustration} size="md" />,
        title: header.reason,
        subtitle:
          secondLine === null ? null : (
            <Text role="caption" tone="secondary" numberOfLines={1}>
              {secondLine}
            </Text>
          ),
        onOpenMenu,
      }}
      box={{ kind: 'canvas', canvas, altText }}
      href={href}
      {...(onOpen === undefined ? {} : { onOpen })}
      actions={<ActionRow {...actions} />}
      meta={
        <>
          {note === undefined || note === null ? null : (
            <LinkifiedText
              role="body"
              prefix={<Text role="bodyStrong">{AT + note.handle}</Text>}
              text={note.text}
              numberOfLines={NOTE_LINES}
              moreLabel={t('ui.post.more')}
              resetKey={itemKey}
              testID={`${testID}-note`}
            />
          )}
          <OfficeMeta
            ease={ease}
            impact={impact}
            closingLine={closingLine}
            winLine={winLine}
            costLine={costLine}
            source={source}
            itemKey={itemKey}
            testID={testID}
          />
        </>
      }
      testID={testID}
    />
  );
}
