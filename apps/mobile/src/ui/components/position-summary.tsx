import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { focusTarget } from '@/ui/focus';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Button } from './button';
import { IssueTile } from './issue-tile';
import type { IssueTileProps } from './issue-tile';
import { useLineTarget } from './line-target';
import { Link } from './link';
import { Text } from './text';

export type PositionSummaryProps = {
  /** The issue: its tile and the name printed beside it. */
  issue: { name: string; tile: IssueTileProps };
  /** The summary, drawn as given: a model's words are never edited here. */
  text: string;
  /** "Based on 6 votes and 2 statements."; empty where nothing is counted. */
  basis: string;
  /** Who wrote the summary: a model, or a fixed rule. The one line that differs between the two. */
  provenance: string;
  /** The words the summary rests on, each with what it is, its page and the page's host. */
  quotes: readonly { text: string; meta: string; url: string; host: string }[];
  open: boolean;
  onToggle: () => void;
  /** Kept for the pages that bind it. An outside link opens itself. */
  onOpenLink: (url: string) => void;
  /**
   * The ground the summary stands on; default 'surface', inside a card. A quote's block takes the
   * other one, so it reads as a block on either.
   */
  ground?: 'surface' | 'bg';
  testID: string;
};

const COLUMN: ViewStyle = { gap: space.x2 };
const ISSUE: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const NAME: ViewStyle = { flex: 1, minWidth: 0 };
const ACTION: ViewStyle = { alignItems: 'flex-start' };
const QUOTES: ViewStyle = { gap: space.x2 };
const QUOTE: ViewStyle = { borderRadius: radius.control, padding: space.x3, gap: space.x1 };
// The link ends its block: what its target lacks is taken from the block's own edge, not the words over it.
const HOST_ROOM = { top: space.x1 };

/**
 * C-PositionSummary: where a person stands on one issue, in one sentence (D-943, D-948). The
 * issue's tile and name, the summary, what it is based on, and who wrote it; a quiet button opens
 * the words it rests on, each in quotation marks with what it is and a link to its page. A summary
 * a model wrote and one a fixed rule wrote are the same frame and the same lines: only the
 * provenance line says which. Nothing in it is tinted and nothing is scored.
 */
export function PositionSummary({
  issue,
  text,
  basis,
  provenance,
  quotes,
  open,
  onToggle,
  ground = 'surface',
  testID,
}: PositionSummaryProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const hostLine = useLineTarget('body');
  const firstQuote = useRef<ViewInstance>(null);
  const wasOpen = useRef(open);
  // Opening the quotes moves focus to the first, so what appeared is read next.
  useEffect(() => {
    if (open && !wasOpen.current && firstQuote.current !== null) {
      focusTarget(firstQuote.current);
    }
    wasOpen.current = open;
  }, [open]);
  const block = ground === 'surface' ? theme.color.bg : theme.color.surface;
  return (
    <View style={COLUMN} testID={testID}>
      <View style={ISSUE}>
        <IssueTile {...issue.tile} />
        <View style={NAME}>
          <Text role="label">{issue.name}</Text>
        </View>
      </View>
      <Text role="body">{text}</Text>
      {basis === '' ? null : (
        <Text role="caption" tone="secondary">
          {basis}
        </Text>
      )}
      <Text role="meta" tone="secondary">
        {provenance}
      </Text>
      {quotes.length === 0 ? null : (
        <View style={ACTION}>
          <Button
            variant="quiet"
            size="sm"
            label={t('position.quotes')}
            selected={open}
            onPress={onToggle}
            testID={`${testID}-quotes`}
          />
        </View>
      )}
      {open && quotes.length > 0 ? (
        <View style={QUOTES}>
          {quotes.map((quote, index) => (
            <View
              // A person may be quoted twice from one page.
              key={`${String(index)}:${quote.url}`}
              {...(index === 0 ? { ref: firstQuote, tabIndex: -1 as const } : {})}
              style={[QUOTE, { backgroundColor: block }]}
            >
              <Text role="body" selectable={true}>
                {t('ui.sources.quote', { quote: quote.text })}
              </Text>
              <Text role="meta" tone="secondary">
                {quote.meta}
              </Text>
              <Link
                href={quote.url}
                external={true}
                drawn={hostLine}
                room={HOST_ROOM}
                testID={`${testID}-quote-${String(index + 1)}`}
              >
                {quote.host}
              </Link>
            </View>
          ))}
        </View>
      ) : null}
    </View>
  );
}
