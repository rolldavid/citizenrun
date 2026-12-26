import { useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { EligibilityRow } from '@/ui/components/eligibility-row';
import { GroupCard } from '@/ui/components/group-card';
import { Notice } from '@/ui/components/notice';
import { RadioGroup } from '@/ui/components/radio-group';
import { SectionHeader } from '@/ui/components/section-header';
import { Sheet } from '@/ui/components/sheet';
import { SourceLink } from '@/ui/components/source-link';
import { Tag } from '@/ui/components/tag';
import { Text } from '@/ui/components/text';
import { eligibilityRequirement, sourceDomain } from '@/ui/present';
import { space } from '@/ui/tokens';

import { eligibilityRow } from './present-run-plan';
import type { EligibilityAnswer } from './present-run-plan';
import { passFocusOn, SHEET_SCROLL_CONTENT, UNDER, useSheetScroll } from './run-plan-parts';
import type { BlockProps } from './run-plan-parts';
import { SourceUnknown } from './source-row';

const ANSWERS = ['meets', 'check', 'notSure'] as const satisfies readonly EligibilityAnswer[];
const DETENTS = ['content', 'full'] as const;

const UNKNOWN: ViewStyle = { gap: space.x2, alignItems: 'flex-start' };
const PART: ViewStyle = { marginTop: space.x3 };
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
  const domain = shown === undefined ? null : sourceDomain(shown.sourceUrl);
  const link = shown === undefined || domain === null ? null : shown.sourceUrl;
  const close = (): void => {
    setSheet((current) => (current === null ? null : { ...current, open: false }));
  };

  return (
    <View>
      <SectionHeader label={t('run:section.eligibility')} />
      <GroupCard>
        {checks === null ? (
          <View style={UNKNOWN}>
            <Text role="body">{t('run:eligibility.unknown')}</Text>
            <Tag variant="unknown" />
          </View>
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
            <Text role="body">{eligibilityRequirement(shown, t)}</Text>
            {shown.quote === null ? null : (
              <View style={PART}>
                <Text role="caption" selectable={true}>
                  {t('common:ui.sources.quote', { quote: shown.quote })}
                </Text>
              </View>
            )}
            <View style={PART}>
              {link === null || domain === null ? (
                <SourceUnknown t={t} />
              ) : (
                // The link opens outside the app: no sources sheet is laid over this sheet.
                <SourceLink
                  confidence={shown.confidence}
                  text={domain}
                  onPress={() => {
                    data.onOpenSource(link);
                  }}
                  testID="run.eligibility-source"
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
