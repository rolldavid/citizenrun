import { useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EligibilityRow } from '@/ui/components/eligibility-row';
import { GroupCard } from '@/ui/components/group-card';
import { Notice } from '@/ui/components/notice';
import { OfficialLink } from '@/ui/components/official-link';
import { RadioGroup } from '@/ui/components/radio-group';
import { SectionHeader } from '@/ui/components/section-header';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { eligibilityRequirement, officialRuleUrl } from '@/ui/present';
import { space } from '@/ui/tokens';

import { eligibilityRow } from './present-run-plan';
import type { EligibilityAnswer } from './present-run-plan';
import { passFocusOn, SHEET_SCROLL_CONTENT, UNDER, useSheetScroll } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';

const ANSWERS = ['meets', 'check', 'notSure'] as const satisfies readonly EligibilityAnswer[];
const DETENTS = ['content', 'full'] as const;

const RULE: ViewStyle = { flexDirection: 'row', alignItems: 'center' };
const RULE_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const ANSWER: ViewStyle = { marginTop: space.x4 };

/**
 * Block 5: the rules for running, each answered by the person for themselves. The answers live in
 * this component's state and nowhere else: no request, event, log or storage holds them. A row
 * never gives a verdict.
 */
export function EligibilityBlock({ data, t }: BlockProps): JSX.Element {
  const { checks, hatchActNotice } = data.plan.eligibility;
  const [answers, setAnswers] = useState<Readonly<Record<number, EligibilityAnswer>>>({});
  // The rule the sheet shows stays while the sheet closes over it.
  const [sheet, setSheet] = useState<{ index: number; open: boolean } | null>(null);
  const scroller = useSheetScroll(sheet?.open === true);
  const shown = sheet === null ? undefined : checks?.[sheet.index];
  const rule = officialRuleUrl(shown?.sourceUrl);
  const close = (): void => {
    setSheet((current) => (current === null ? null : { ...current, open: false }));
  };

  return (
    <View>
      <SectionHeader label={t('run:section.eligibility')} />
      <GroupCard>
        {checks === null ? (
          <Text role="body">{t('run:eligibility.unknown')}</Text>
        ) : (
          checks.map((check, index) => (
            <EligibilityRow
              // The rules of a plan keep their order.
              key={index}
              requirement={eligibilityRequirement(check, t)}
              {...eligibilityRow(check, answers[index], t)}
              onPress={() => {
                setSheet({ index, open: true });
              }}
              last={index === checks.length - 1}
              testID={`run.eligibility-${String(index)}`}
            />
          ))
        )}
      </GroupCard>
      {hatchActNotice ? (
        <View style={UNDER}>
          <Notice kind="info" text={t('run:eligibility.hatch')} testID="run.eligibility-hatch" />
        </View>
      ) : null}
      <Sheet
        open={sheet?.open === true && shown !== undefined}
        onClose={close}
        title={t('run:eligibility.sheetTitle')}
        detents={DETENTS}
        testID="run.eligibility-sheet"
      >
        {sheet === null || shown === undefined ? null : (
          <ScrollView
            style={scroller}
            contentContainerStyle={SHEET_SCROLL_CONTENT}
            keyboardShouldPersistTaps="handled"
            onFocus={passFocusOn}
            showsVerticalScrollIndicator={false}
          >
            <View style={RULE}>
              <View style={RULE_WORDS}>
                <Text role="body">{eligibilityRequirement(shown, t)}</Text>
              </View>
              {rule === null ? null : (
                <OfficialLink
                  href={rule}
                  label={t('run:rule.eligibility')}
                  testID="run.eligibility-rule"
                />
              )}
            </View>
            <View style={ANSWER}>
              <RadioGroup
                label={t('run:eligibility.answer.label')}
                value={answers[sheet.index] ?? null}
                options={[
                  { value: 'meets', label: t('run:eligibility.answer.meets') },
                  { value: 'check', label: t('run:eligibility.answer.check') },
                  { value: 'notSure', label: t('run:eligibility.answer.notSure') },
                ]}
                onChange={(value) => {
                  const answer = ANSWERS.find((each) => each === value);
                  if (answer !== undefined) {
                    setAnswers((current) => ({ ...current, [sheet.index]: answer }));
                  }
                }}
                testID="run.eligibility-answer"
              />
            </View>
          </ScrollView>
        )}
      </Sheet>
    </View>
  );
}
