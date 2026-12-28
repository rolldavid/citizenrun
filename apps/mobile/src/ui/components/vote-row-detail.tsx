import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useSharePress } from '@/lib/shares-open';
import { size, space } from '@/ui/tokens';

import { Button, QUIET_INSET } from './button';
import { ConfidenceBadge } from './confidence-badge';
import { useLineTarget } from './line-target';
import { Link } from './link';
import { ListRow } from './list-row';
import { ROW_ROOM } from './row-room';
import { Rule } from './rule';
import { Sheet } from './sheet';
import { useSheetOpen } from './sheet-open';
import { Text } from './text';

/**
 * One report control of the detail: it opens the report sheet, with `href` it is the correction
 * form for a reader with no session, and with `disabled` it is the offline form no press reaches.
 */
type DetailReport =
  | { id: string; label: string; onPress: () => void }
  | { id: string; label: string; href: string }
  | { id: string; label: string; disabled: true };

export type VoteRowDetailProps = {
  open: boolean;
  onClose: () => void;
  /** The measure's identifier. */
  title: string;
  /** The quote that put the measure under the topic, in quotation marks, and where it is from. */
  quote: { text: string; source: string } | null;
  /** The line that says who made the label. */
  confidenceLine: string | null;
  /** Whether a person has checked the label. */
  labelStatus: string | null;
  /** For a vote worked out from the result: what the record leaves out, and what the vote rests on. */
  workedOut?: string | null;
  /** For a vote read from the minutes: the label of the block and the minutes' own sentence, in quotation marks. */
  minutes?: { label: string; quote: string } | null;
  /** With `url` an official page outside the app, with `href` a page of the app. */
  links: readonly {
    id: string;
    label: string;
    host: string | null;
    url: string | null;
    href: string | null;
  }[];
  /**
   * For a caller that opens an address itself. A link opens an outside address on every platform,
   * so this component never calls it.
   */
  onOpen: (url: string) => void;
  reports: readonly DetailReport[];
  /**
   * Shares the row. `main`: it stands first, as a button; else it is the last of the quiet ones.
   * `onStands` is called once the share window stands, for one that opens it.
   */
  share: { label: string; onPress: () => void; onStands?: () => void; main?: boolean } | null;
  testID: string;
};

/** A link as it is drawn: an official page with its host, or a page of the app. */
type DrawnLink =
  | { id: string; label: string; host: string | null; url: string }
  | { id: string; label: string; href: string };

// A sheet no taller than its window: what it holds gives way and scrolls.
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const UNDER: ViewStyle = { marginTop: space.x1 };
const BLOCK: ViewStyle = { marginTop: space.x3 };
// The confidence mark opens the label's source line; where the two do not fit, the line goes under.
const CONFIDENCE: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  alignItems: 'center',
  columnGap: space.x2,
  rowGap: space.x1,
  marginTop: space.x3,
};
const GIVES_WAY: ViewStyle = { flexShrink: 1 };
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

/** One report control as a quiet small button, in the form it arrives in. */
function ReportButton({
  report,
  onClose,
  testID,
}: {
  report: DetailReport;
  onClose: () => void;
  testID: string;
}): JSX.Element {
  if ('disabled' in report) {
    return (
      <Button variant="quiet" size="sm" label={report.label} disabled={true} testID={testID} />
    );
  }
  return 'href' in report ? (
    <Button
      variant="quiet"
      size="sm"
      label={report.label}
      href={report.href}
      onPress={onClose}
      testID={testID}
    />
  ) : (
    <Button
      variant="quiet"
      size="sm"
      label={report.label}
      onPress={report.onPress}
      testID={testID}
    />
  );
}

/**
 * C-VoteRowDetail: what is one tap behind a vote row. A sheet, and a centered dialog on a wider
 * window, named by the measure's identifier: the quote that put the measure under the topic with
 * where it is from, the confidence mark at the start of the line that says who made the label,
 * whether a person has checked it, what a vote worked out from the result rests on, the minutes' own
 * sentence for a vote read from the minutes, the official page and the measure's page, and at the
 * foot the report controls and the row's own link. It lists no member and no other member's vote,
 * and nothing is fetched from a link. Following the measure's page or the correction form closes it.
 */
export function VoteRowDetail({
  open,
  onClose,
  title,
  quote,
  confidenceLine,
  labelStatus,
  workedOut = null,
  minutes = null,
  links,
  reports,
  share,
  testID,
}: VoteRowDetailProps): JSX.Element {
  const linkTarget = useLineTarget('body', 'text');
  const hasLabel = quote !== null || confidenceLine !== null || labelStatus !== null;
  // A link opens an official page outside the app, or a page of the app; one with neither is left out.
  const drawn = links.flatMap((link): DrawnLink[] => {
    if (link.url !== null) {
      return [{ id: link.id, label: link.label, host: link.host, url: link.url }];
    }
    return link.href === null ? [] : [{ id: link.id, label: link.label, href: link.href }];
  });
  const shareButton =
    share === null ? null : <ShareControl share={share} testID={`${testID}-share`} />;
  const foot =
    reports.length === 0 && share === null ? undefined : (
      <View style={FOOT}>
        {share?.main === true ? <View style={FRAMED}>{shareButton}</View> : null}
        {reports.map((report) => (
          <ReportButton
            key={report.id}
            report={report}
            onClose={onClose}
            testID={`${testID}-${report.id}`}
          />
        ))}
        {share?.main === true ? null : shareButton}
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
        {quote === null ? null : (
          <View testID={`${testID}-quote`}>
            <Text role="body" selectable={true}>
              {quote.text}
            </Text>
            <View style={UNDER}>
              <Text role="meta" tone="secondary" selectable={true}>
                {quote.source}
              </Text>
            </View>
          </View>
        )}
        {confidenceLine === null ? null : (
          <View style={CONFIDENCE}>
            <ConfidenceBadge kind="confidence" level="medium" />
            <View style={GIVES_WAY}>
              <Text role="meta" tone="secondary">
                {confidenceLine}
              </Text>
            </View>
          </View>
        )}
        {labelStatus === null ? null : (
          <View style={UNDER}>
            <Text role="caption">{labelStatus}</Text>
          </View>
        )}
        {workedOut === null ? null : (
          <View style={hasLabel ? BLOCK : null} testID={`${testID}-worked-out`}>
            <Text role="body" selectable={true}>
              {workedOut}
            </Text>
          </View>
        )}
        {minutes === null ? null : (
          <View style={hasLabel || workedOut !== null ? BLOCK : null} testID={`${testID}-minutes`}>
            <Text role="caption" tone="secondary">
              {minutes.label}
            </Text>
            <View style={UNDER}>
              <Text role="body" selectable={true}>
                {minutes.quote}
              </Text>
            </View>
          </View>
        )}
        {drawn.length === 0 ? null : (
          <View
            role="list"
            style={hasLabel || workedOut !== null || minutes !== null ? BLOCK : null}
          >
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
                    {link.host === null ? null : (
                      // The site's name is part of the link's target: a press on it falls through.
                      <View style={UNDER} pointerEvents="none">
                        <Text role="meta" tone="secondary" selectable={true}>
                          {link.host}
                        </Text>
                      </View>
                    )}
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
