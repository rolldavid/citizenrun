import { sentOrNull } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { DEPTH_TEST_IDS } from '@/lib/view-models/depth';
import { BigNumber } from '@/ui/components/big-number';
import { useLargerText } from '@/ui/components/crowded-beside';
import { Disclosure } from '@/ui/components/disclosure';
import { useLineTarget } from '@/ui/components/line-target';
import { Link } from '@/ui/components/link';
import { SectionHeader } from '@/ui/components/section-header';
import { SourceLine } from '@/ui/components/source-line';
import { Table } from '@/ui/components/table';
import { Text } from '@/ui/components/text';
import { size, space } from '@/ui/tokens';

import { UNDER, WashFigure } from './office-facts';
import { useOfficeSheets } from './office-sheets';
import type { OfficeBlockProps } from './office-sheets';
import { OfficeStateLines } from './office-state-lines';
import { OFFICE_TEST_IDS } from './office-test-ids';
import { presentElectoral } from './present-office';
import { presentStateResults } from './present-office-states';
import { useOfficeFrame } from './use-office-frame';

const TICKET: ViewStyle = { marginTop: space.x3 };
/** From this width of the page's column the states stand in a table of four columns. */
const FOUR_COLUMNS = size.target * 10;

/**
 * Block 3b: how an office won by electoral votes is won: the votes that win it, of how many, on
 * the wash (D-943). The Vice President's page says under it that the two are elected on one
 * ticket. How each state voted last time is one press away. Nothing for any other office.
 */
export function OfficeElectoral({ data, t, ctx }: OfficeBlockProps): JSX.Element | null {
  const page = useOfficeSheets();
  const { columnsWidth } = useOfficeFrame();
  const larger = useLargerText();
  const ticketLine = useLineTarget('body');
  const electoral = presentElectoral(data.office, t, ctx, page, data.depth);
  if (electoral === null) {
    return null;
  }
  const { jointTicket } = electoral;
  const states = presentStateResults(sentOrNull(data.office.electorContests) ?? [], t, ctx);
  return (
    <View>
      <SectionHeader label={t('office:section.electoral')} />
      <WashFigure
        press={
          electoral.onPress === undefined
            ? null
            : {
                label: electoral.number.accessibilityLabel,
                hint: t('common:proof.hint'),
                onPress: electoral.onPress,
                testID: `${OFFICE_TEST_IDS.proofOpen}-electoral`,
              }
        }
      >
        <BigNumber {...electoral.number} />
      </WashFigure>
      {jointTicket === null ? null : (
        <View style={TICKET}>
          {jointTicket.href === null ? (
            <Text role="body">{jointTicket.text}</Text>
          ) : (
            <Link
              href={jointTicket.href}
              label={jointTicket.text}
              drawn={ticketLine}
              testID={`${DEPTH_TEST_IDS.officeElectoral}-ticket`}
            >
              <Text role="body">{jointTicket.text}</Text>
            </Link>
          )}
        </View>
      )}
      <View style={UNDER}>
        {states.kind === 'not_known' ? (
          <Text role="caption" tone="secondary" testID={OFFICE_TEST_IDS.stateResultsNotKnown}>
            {states.text}
          </Text>
        ) : (
          <Disclosure
            icon="layers"
            labels={states.labels}
            testID={OFFICE_TEST_IDS.stateResultsOpen}
          >
            {columnsWidth < FOUR_COLUMNS || larger ? (
              <OfficeStateLines
                caption={states.table.caption}
                lines={states.lines}
                testID={states.table.testID}
              />
            ) : (
              <Table {...states.table} />
            )}
            {states.missing === null ? null : (
              <View style={UNDER}>
                <Text role="caption" tone="secondary">
                  {states.missing}
                </Text>
              </View>
            )}
            {states.sources.map((source, at) => (
              <SourceLine
                key={source.url}
                {...source}
                testID={`${OFFICE_TEST_IDS.stateResultsSource}-${String(at)}`}
              />
            ))}
          </Disclosure>
        )}
      </View>
    </View>
  );
}
