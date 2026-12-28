import { formatNumber } from '@citizenrun/shared';
import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { PAST_PAGE } from '@/lib/view-models/over-time';
import { Button } from '@/ui/components/button';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { QUIET_FOCUS } from '@/ui/components/more-rows';
import type { WebFocusProps } from '@/ui/components/more-rows';
import { RowsCard } from '@/ui/components/rows-card';
import { SourceLink } from '@/ui/components/source-link';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { focusTarget } from '@/ui/focus';
import { space } from '@/ui/tokens';

import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { pastSourceText, presentPastHolders, presentPastProof } from './present-past-holders';
import type { PastHolderRow } from './present-past-holders';

const MORE: ViewStyle = { alignItems: 'flex-start', gap: space.x2, marginTop: space.x3 };
const SOURCE: ViewStyle = { marginTop: space.x1 };
const LANDING: WebFocusProps = { tabIndex: -1 };

/** One person: the name, the seat and the years; a link and its arrow only where there is a page. */
function PastRow({ row: { name, line, href, testID } }: { row: PastHolderRow }): JSX.Element {
  return (
    <RowNameContext.Provider value={line === null ? name : `${name}. ${line}`}>
      <ListRow
        size="compact"
        title={name}
        {...(line === null
          ? {}
          : {
              // As text and no string, the years are never cut.
              subtitle: (
                <>
                  <WordSpace />
                  <Text role="caption" tone="secondary">
                    {line}
                  </Text>
                </>
              ),
            })}
        {...(href === null ? {} : { href, trailing: { kind: 'chevron' } as const })}
        testID={testID}
      />
    </RowNameContext.Provider>
  );
}

/**
 * The people who held the office before, the newest first: the first ten, and the rest after one
 * press. The first row that comes takes the focus, because the control that brought it can leave.
 * Under them one line leads to the sources of every name on show.
 */
export function OfficePastList({ data, t, ctx }: OfficeBlockProps): JSX.Element {
  const page = useOfficeSheets();
  const { pastHolders, office } = data;
  const { entries, total, onShowMore, more } = pastHolders;
  const seats = office.seats > 1 || new Set(entries.map((entry) => entry.seatLabel)).size > 1;
  const rows = presentPastHolders(pastHolders, t, seats);
  const source = pastSourceText(pastHolders, t, ctx);

  // The place of the first row the press brings; null until somebody asks for more.
  const [landing, setLanding] = useState<number | null>(null);
  const landed = useRef<ViewInstance>(null);
  // What was asked for without a connection comes by itself, maybe much later: it takes the focus
  // only from the button that asked for it, which goes.
  const [waited, setWaited] = useState(false);
  const onButton = useRef(false);
  const arrived = landing !== null && rows.length > landing;
  if (more === 'offline' && !arrived && !waited) {
    setWaited(true);
  }
  useEffect(() => {
    if (arrived && landed.current !== null && (!waited || onButton.current)) {
      focusTarget(landed.current);
    }
  }, [arrived, landing, waited]);

  const left = total - rows.length;
  return (
    <View>
      <RowsCard>
        {rows.map((row, place) =>
          place === landing ? (
            <View key={row.key} ref={landed} style={QUIET_FOCUS} {...LANDING}>
              <PastRow row={row} />
            </View>
          ) : (
            <PastRow key={row.key} row={row} />
          ),
        )}
      </RowsCard>
      {onShowMore === null ? null : (
        <View
          style={MORE}
          onFocus={() => {
            onButton.current = true;
          }}
          onBlur={() => {
            onButton.current = false;
          }}
        >
          <View role="status" aria-live="polite">
            {more === 'failed' || more === 'offline' ? (
              <Text role="caption" tone="secondary">
                {more === 'failed' ? t('office:past.failed') : t('office:past.offline')}
              </Text>
            ) : null}
          </View>
          <Button
            variant="secondary"
            size="sm"
            busy={more === 'loading'}
            label={
              more === 'failed'
                ? t('common:ui.retry')
                : left <= PAST_PAGE
                  ? t('office:past.showAll', { total: formatNumber(total, ctx.locale) })
                  : t('office:past.showMore')
            }
            onPress={() => {
              setLanding(rows.length);
              setWaited(false);
              onShowMore();
            }}
            testID={OFFICE_TEST_IDS.pastMore}
          />
        </View>
      )}
      {source === null ? null : (
        <View style={SOURCE}>
          <SourceLink
            confidence={null}
            text={source}
            onPress={() => {
              page.openProof(presentPastProof(pastHolders, t, ctx, page.proofBind(null)));
            }}
            testID={OFFICE_TEST_IDS.pastSources}
          />
        </View>
      )}
    </View>
  );
}
