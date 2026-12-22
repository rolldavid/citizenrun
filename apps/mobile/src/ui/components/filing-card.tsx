import type { JSX } from 'react';

import { ActionRow } from './action-row';
import { CardShell } from './card-shell';
import { WordSpace } from './fact-row';
import { OfficeMeta } from './office-card';
import type { OfficeCardProps } from './office-card';
import { OfficeTile } from './office-tile';
import { NOTE_LINES, PostCaption } from './post-card';
import { Text } from './text';

export type FilingCardProps = OfficeCardProps & {
  /** The office's page: where the header goes. `href` is the candidate's page. */
  officeHref: string;
  onOpenOffice?: () => void;
};

/** Between the position and the match on a header's second line. */
const DOT = ' · ';

/** The second line of the header: the position, then the match; null when the card has neither. */
function secondLineOf(header: FilingCardProps['header']): string | null {
  const position = header.position ?? null;
  if (position === null) {
    return header.match;
  }
  return header.match === null ? position : position + DOT + header.match;
}

/**
 * C-FilingCard: someone filed for an office. The canvas names the person, the status and the day
 * of the filing, and the box opens the candidate's page. Everything round the canvas is the
 * office's: the header, whose tile and two lines are one link to the office's page, the office
 * action row and the office's meta rows. The card adds no photo and says nothing about the person.
 */
export function FilingCard({
  header,
  canvas,
  altText,
  href,
  officeHref,
  onOpenOffice,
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
}: FilingCardProps): JSX.Element {
  const secondLine = secondLineOf(header);
  return (
    <CardShell
      {...(repost === undefined ? {} : { repost })}
      header={{
        leading: <OfficeTile illustration={header.illustration} size="md" />,
        title: header.reason,
        titleHref: officeHref,
        ...(onOpenOffice === undefined ? {} : { onOpenTitle: onOpenOffice }),
        // The two lines stand in boxes of their own with nothing between them in the page's text:
        // the space keeps the link's words apart there, as its name says them.
        subtitle:
          secondLine === null ? null : (
            <>
              <WordSpace />
              <Text role="caption" tone="secondary" numberOfLines={1}>
                {secondLine}
              </Text>
            </>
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
            <PostCaption
              handle={note.handle}
              text={note.text}
              lines={NOTE_LINES}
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
