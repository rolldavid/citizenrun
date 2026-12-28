import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { space } from '@/ui/tokens';

import { Button, QUIET_INSET } from './button';
import { ListRow } from './list-row';
import { ReceiptLinks } from './receipt-links';
import type { ReceiptLinksProps } from './receipt-links';
import { ROW_ROOM } from './row-room';
import { Sheet } from './sheet';
import { Text } from './text';

export type MoneyRowDetailProps = {
  open: boolean;
  onClose: () => void;
  /** The committee's display name. */
  title: string;
  /** The name as filed, worded in `label`; null when it equals the title. */
  nameAsFiled: { label: string; text: string } | null;
  /** The row's sentence, repeated. */
  line: string;
  /** The dated itemisation line of a row built from bulk data. */
  filerAsOf: string | null;
  /** The date the row's reports run through, worded. */
  through: string | null;
  links: ReceiptLinksProps;
  /** The committee's page. */
  committee: { label: string; href: string } | null;
  /**
   * Opens the report sheet, or with `href` the correction form for a reader with no session.
   * Offline it is the disabled form.
   */
  report: ReportControl;
  /** Opens the menu that shares the row's link. */
  share: { label: string; onPress: () => void } | null;
  testID: string;
};

// A sheet no taller than its window: what it holds gives way and scrolls.
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
const LINE: ViewStyle = { marginTop: space.x2 };
const UNDER: ViewStyle = { marginTop: space.x1 };
const BLOCK: ViewStyle = { marginTop: space.x3 };
const FOOT: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  gap: space.x2,
  marginHorizontal: -QUIET_INSET,
};

/**
 * C-MoneyRowDetail: what is one tap behind a money row. A sheet, and a centered dialog on a wider
 * window, named by the committee: the name as filed, the row's sentence again, the dated lines of
 * its filings, the links, the committee's page, and at the foot the report control and the row's
 * own link. It holds no fact, funder or quote of the committee and nothing fetched from a link.
 * Following the committee's page or the correction form closes it.
 */
export function MoneyRowDetail({
  open,
  onClose,
  title,
  nameAsFiled,
  line,
  filerAsOf,
  through,
  links,
  committee,
  report,
  share,
  testID,
}: MoneyRowDetailProps): JSX.Element {
  const foot =
    report === null && share === null ? undefined : (
      <View style={FOOT}>
        {report === null ? null : 'disabled' in report ? (
          <Button
            variant="quiet"
            size="sm"
            label={report.label}
            disabled={true}
            testID={`${testID}-report`}
          />
        ) : 'href' in report ? (
          <Button
            variant="quiet"
            size="sm"
            label={report.label}
            href={report.href}
            onPress={onClose}
            testID={`${testID}-report`}
          />
        ) : (
          <Button
            variant="quiet"
            size="sm"
            label={report.label}
            onPress={report.onPress}
            testID={`${testID}-report`}
          />
        )}
        {share === null ? null : (
          <Button
            variant="quiet"
            size="sm"
            label={share.label}
            onPress={share.onPress}
            testID={`${testID}-share`}
          />
        )}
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
        {nameAsFiled === null ? null : (
          <Text role="meta" tone="secondary" selectable={true}>
            {nameAsFiled.label}
          </Text>
        )}
        <View style={LINE}>
          <Text role="body" selectable={true}>
            {line}
          </Text>
        </View>
        {filerAsOf === null ? null : (
          <View style={UNDER}>
            <Text role="caption" tone="secondary">
              {filerAsOf}
            </Text>
          </View>
        )}
        {through === null ? null : (
          <View style={UNDER}>
            <Text role="caption" tone="secondary">
              {through}
            </Text>
          </View>
        )}
        {links.links.length === 0 ? null : (
          <View style={BLOCK}>
            <ReceiptLinks
              form="list"
              links={links.links}
              onOpen={links.onOpen}
              testID={`${testID}-link`}
            />
          </View>
        )}
        {committee === null ? null : (
          <View style={BLOCK}>
            <ListRow
              title={committee.label}
              trailing={{ kind: 'chevron' }}
              href={committee.href}
              onPress={onClose}
              testID={`${testID}-committee`}
            />
          </View>
        )}
      </ScrollView>
    </Sheet>
  );
}
