import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { isShortValue } from '@/ui/short-value';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Button } from './button';
import { ConfidencePips } from './confidence-badge';
import { useLineTarget } from './line-target';
import { Link } from './link';
import { Notice } from './notice';
import { ROW_ROOM } from './row-room';
import { Sheet } from './sheet';
import { Text } from './text';

export type FieldProofProps = {
  /** The field's name as its tile or row shows it: "Pays", "Term ends", "Party". */
  label: string;
  /** An action on the value itself, at the end of its name's line: sharing a past result. */
  action?: ReactNode;
  /** The value as shown, with "about" or "up to" where the tile has it. */
  value: string;
  /** What stands behind the value, drawn between it and its sources: everyone who ran in a result. */
  body?: ReactNode;
  sources: readonly {
    /** The source's host, or the words that say a default has no source yet. */
    publisher: string;
    /** An https address; null for a default, which names no source, and where the address is kept back. */
    url: string | null;
    /** The exact text the value was read from. */
    quote: string | null;
    /** "Checked Nov 9, 2026"; past its target "Last confirmed Nov 9, 2026, not confirmed since". */
    checked: string;
    /** For a disputed field, what this source says; null otherwise. */
    value: string | null;
  }[];
  /** "High confidence"; null where the source carries no confidence. */
  confidence: string | null;
  /** Lights the marks beside the confidence words; without it the words stand alone. */
  confidenceLevel?: 'high' | 'medium' | 'low';
  /** "Checked daily", "Updated each year"; null when not known. */
  cadence: string | null;
  /** "Worked out from the 2024 result."; null when the value was read, not worked out. */
  derived: string | null;
  /** The statute behind a computed value. */
  ruleCitation: string | null;
  /** "These sources disagree. We show both until one is corrected."; null when they agree. */
  disputed: string | null;
  /** How old a value past its target is, where no source of it stands below to say so (D-945); else null. */
  stale: string | null;
  /** Kept for the pages that bind it. The publisher is an outside link and opens itself. */
  onOpenSource?: (url: string) => void;
  /** Opens the page's field report for this field; null when signed out. */
  onReport: (() => void) | null;
  onClose: () => void;
};

export type FieldProofSheetProps = {
  /** The proof to show; null closes the sheet. */
  proof: FieldProofProps | null;
  testID: string;
};

// A sheet as tall as its content: a long proof scrolls inside it.
const SCROLLER: ViewStyle = { flexGrow: 0, flexShrink: 1, ...ROW_ROOM.area };
// An action stands beside the name, which gives way to it.
const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  justifyContent: 'space-between',
  gap: space.x3,
};
const HEAD_LABEL: ViewStyle = { flexShrink: 1 };
const VALUE: ViewStyle = { marginTop: space.x1 };
const PART: ViewStyle = { marginTop: space.x3 };
const SOURCES: ViewStyle = { marginTop: space.x4, gap: space.x2 };
const SOURCE: ViewStyle = { borderRadius: radius.control, padding: space.x3, gap: space.x1 };
// The publisher heads its block: its target takes what it lacks over it, where nothing is written. On a
// phone the words under it would take a press there first.
const PUBLISHER_ROOM = { bottom: space.x1 };
// The marks and the words share a row while both fit; how often it is checked goes under them.
const STANDING: ViewStyle = { marginTop: space.x4, gap: space.x1 };
const CONFIDENCE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const REPORT: ViewStyle = { marginTop: space.x4, alignItems: 'flex-start' };

/**
 * C-FieldProofSheet: the footing of one value, one tap from it (D-943 item 5). The field's name and
 * the value as its tile shows it; how the value was worked out and how old it is, where either
 * applies; then one group per source: who published it, what it says where the sources differ, the
 * text the value was read from, and the day it was checked. Then the confidence in words, how often
 * the source is checked, and a way to report a mistake. Where sources differ every one is named and
 * none is picked (D-944). It fetches nothing and adds no color of its own.
 */
export function FieldProofSheet({ proof, testID }: FieldProofSheetProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const publisherLine = useLineTarget('label');
  // The proof last shown stays drawn while the sheet leaves.
  const [last, setLast] = useState(proof);
  if (proof !== null && proof !== last) {
    setLast(proof);
  }
  const shown = proof ?? last;
  const close = (): void => {
    shown?.onClose();
  };
  return (
    <Sheet open={proof !== null} onClose={close} testID={testID}>
      {shown === null ? null : (
        <ScrollView
          style={SCROLLER}
          contentContainerStyle={ROW_ROOM.content}
          showsVerticalScrollIndicator={false}
        >
          {shown.action == null ? (
            <Text role="eyebrow" tone="secondary">
              {shown.label}
            </Text>
          ) : (
            <View style={HEAD}>
              <View style={HEAD_LABEL}>
                <Text role="eyebrow" tone="secondary">
                  {shown.label}
                </Text>
              </View>
              {shown.action}
            </View>
          )}
          <View style={VALUE}>
            <Text role={isShortValue(shown.value, 'sheet') ? 'heading' : 'body'} heading={2}>
              {shown.value}
            </Text>
          </View>
          {shown.body ?? null}
          {shown.derived === null ? null : (
            <View style={PART}>
              <Text role="body">{shown.derived}</Text>
            </View>
          )}
          {shown.stale === null ? null : (
            <View style={PART}>
              <Text role="body">{shown.stale}</Text>
            </View>
          )}
          {shown.disputed === null ? null : (
            <View style={PART}>
              <Notice kind="info" text={shown.disputed} testID={`${testID}-disputed`} />
            </View>
          )}
          {shown.sources.length === 0 ? null : (
            <View style={SOURCES}>
              {shown.sources.map((source, index) => (
                <View
                  // A source may be named twice: two documents of one publisher.
                  key={`${String(index)}:${source.url ?? ''}`}
                  style={[SOURCE, { backgroundColor: theme.color.bg }]}
                  testID={`${testID}-source-${String(index + 1)}`}
                >
                  {source.url === null ? (
                    <Text role="label">{source.publisher}</Text>
                  ) : (
                    <Link
                      href={source.url}
                      external={true}
                      label={source.publisher}
                      drawn={publisherLine}
                      room={PUBLISHER_ROOM}
                      testID={`${testID}-link-${String(index + 1)}`}
                    >
                      <Text role="label">{source.publisher}</Text>
                    </Link>
                  )}
                  {source.value === null ? null : <Text role="body">{source.value}</Text>}
                  {source.quote === null ? null : (
                    <Text role="body" selectable={true}>
                      {t('ui.sources.quote', { quote: source.quote })}
                    </Text>
                  )}
                  <Text role="meta" tone="secondary" selectable={true}>
                    {source.checked}
                  </Text>
                  {index > 0 || shown.ruleCitation === null ? null : (
                    <Text role="meta" tone="secondary" selectable={true}>
                      {shown.ruleCitation}
                    </Text>
                  )}
                </View>
              ))}
            </View>
          )}
          {shown.confidence === null && shown.cadence === null ? null : (
            <View style={STANDING}>
              {shown.confidence === null ? null : (
                <View style={CONFIDENCE}>
                  {shown.confidenceLevel === undefined ? null : (
                    <ConfidencePips level={shown.confidenceLevel} />
                  )}
                  <Text role="meta" tone="secondary">
                    {shown.confidence}
                  </Text>
                </View>
              )}
              {shown.cadence === null ? null : (
                <Text role="meta" tone="secondary">
                  {shown.cadence}
                </Text>
              )}
            </View>
          )}
          {shown.onReport === null ? null : (
            <View style={REPORT}>
              <Button
                variant="quiet"
                size="sm"
                label={t('proof.report')}
                onPress={shown.onReport}
                testID={`${testID}-report`}
              />
            </View>
          )}
        </ScrollView>
      )}
    </Sheet>
  );
}
