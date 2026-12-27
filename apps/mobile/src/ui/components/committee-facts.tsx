import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { ReportControl } from '@/ui/present/present-funding';
import { space } from '@/ui/tokens';

import { Button } from './button';
import { RowsCard } from './rows-card';
import { Rule } from './rule';
import { SectionHeader } from './section-header';
import { Text } from './text';

export type CommitteeFactsProps = {
  title: string;
  facts: readonly {
    /** The fact's sentence, as it was sent. */
    text: string;
    /**
     * Opens the report sheet, or with `href` the correction form for a reader with no session;
     * offline it is the disabled form. Null where the fact cannot be reported.
     */
    report: ReportControl;
  }[];
  /** Each fact is `<itemTestID>-<n>` by position and its report control `<itemTestID>-report-<n>`. */
  itemTestID: string;
  testID: string;
};

const FACT: ViewStyle = { paddingVertical: space.x3 };
// The small button keeps its own width, under the sentence.
const CONTROL: ViewStyle = { marginTop: space.x1, marginLeft: -space.x2, alignItems: 'flex-start' };

/**
 * C-CommitteeFacts: what a committee's own filings and its own published words say about it, as
 * whole sentences in the order sent, on one card. Each sentence is printed as it
 * arrives, quotation marks and attribution included, and may carry its own report control. No fact
 * draws nothing.
 */
export function CommitteeFacts({
  title,
  facts,
  itemTestID,
  testID,
}: CommitteeFactsProps): JSX.Element | null {
  if (facts.length === 0) {
    return null;
  }
  return (
    <View testID={testID}>
      <SectionHeader label={title} />
      <RowsCard>
        <View role="list">
          {facts.map((fact, index) => {
            const place = String(index);
            const { report } = fact;
            return (
              <View key={index} role="listitem">
                {index === 0 ? null : <Rule variant="soft" />}
                <View style={FACT} testID={`${itemTestID}-${place}`}>
                  <Text role="body" selectable={true}>
                    {fact.text}
                  </Text>
                  {report === null ? null : (
                    <View style={CONTROL}>
                      {'disabled' in report ? (
                        <Button
                          variant="quiet"
                          size="sm"
                          label={report.label}
                          disabled={true}
                          testID={`${itemTestID}-report-${place}`}
                        />
                      ) : 'href' in report ? (
                        <Button
                          variant="quiet"
                          size="sm"
                          label={report.label}
                          href={report.href}
                          testID={`${itemTestID}-report-${place}`}
                        />
                      ) : (
                        <Button
                          variant="quiet"
                          size="sm"
                          label={report.label}
                          onPress={report.onPress}
                          testID={`${itemTestID}-report-${place}`}
                        />
                      )}
                    </View>
                  )}
                </View>
              </View>
            );
          })}
        </View>
      </RowsCard>
    </View>
  );
}
