import { assertNever } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { FundingSection } from '@/ui/components/funding-section';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { space } from '@/ui/tokens';

import { FUNDING_TEST_IDS } from '../components/funding-ids';
import { FundingLoading, SECTION } from '../components/funding-section-loading';
import { errorSentence, useFundingWords } from '../components/funding-words';
import { LANDING, LANDING_STYLE, useLandOnce } from '../components/land-once';
import { MoneyShare } from '../components/money-share';
import { MoneySources } from '../components/money-sources';
import { PersonMoney, PersonMoneyLoading } from '../components/person-money';
import { useFundingShown } from '../components/use-funding-shown';
import type { FundingSectionData, FundingSectionModel } from '../view-models/funding-section.types';
import { FUNDING_DEPTH_TEST_IDS } from '../view-models/test-ids';
import { useFundingSection } from '../view-models/use-funding-section';

const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };

const PART_TEST_IDS = {
  scope: 'funding.scope',
  period: FUNDING_TEST_IDS.period,
  footer: FUNDING_TEST_IDS.footer,
} as const;

/** The section when its answer failed: its heading, the code's sentence and another try. */
function FundingFailed({
  code,
  headed,
  onRetry,
}: {
  code: ErrorCode;
  /** False behind a row that names the section already. */
  headed: boolean;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useFundingWords();
  const title = t('funding:ui.section.title');
  return (
    <View role="region" aria-label={title} style={SECTION} testID={FUNDING_TEST_IDS.section}>
      {headed ? <SectionHeader label={title} level={2} /> : null}
      <EmptyState
        kind="error"
        art="none"
        title={errorSentence(code, t)}
        action={{
          label: t('common:ui.retry'),
          onPress: onRetry,
          testID: FUNDING_TEST_IDS.sectionRetry,
        }}
      />
    </View>
  );
}

/** The section with its answer: every line as the server sent it, in its order. */
function FundingReady({ data }: { data: FundingSectionData }): JSX.Element {
  const { t } = useFundingWords();
  const { focus, selectedCycle } = data;
  const shown = useFundingShown(data);
  // A link to a line with no row of its own lands on the section.
  const frame = useRef<ViewInstance>(null);
  const landsOnSection = focus?.param === 'link' || focus?.param === 'none';
  useLandOnce(frame, landsOnSection);
  // The campaigns the list draws: one with nothing to say of it has no entry there.
  const listed = shown.history?.entries.length ?? 0;

  return (
    <View
      ref={frame}
      style={landsOnSection ? [SECTION, LANDING_STYLE] : SECTION}
      {...(landsOnSection ? LANDING : {})}
    >
      <FundingSection
        title={t('funding:ui.section.title')}
        {...(shown.scope === undefined ? {} : { scope: shown.scope })}
        lobbying={shown.lobbying}
        periodLoading={shown.periodLoading}
        coverageLine={shown.coverageLine}
        seatLine={shown.seatLine}
        periods={shown.periods}
        periodsLabel={t('funding:ui.screen.title')}
        selectedCycle={selectedCycle}
        onSelectCycle={data.onSelectCycle}
        period={
          shown.props === null
            ? null
            : {
                ...shown.props,
                ...(shown.sources === null ? {} : { sources: <MoneySources {...shown.sources} /> }),
                ...(shown.share === null ? {} : { share: <MoneyShare {...shown.share} /> }),
              }
        }
        history={shown.history}
        historyLink={
          // With one campaign in it the list has nothing the section does not show.
          listed < 2
            ? null
            : {
                label: t('funding:ui.history.link', { total: listed }),
                testID: FUNDING_DEPTH_TEST_IDS.historyLink,
              }
        }
        footer={shown.footer}
        newerLines={shown.hasNewerLines ? t('funding:ui.newerLines') : null}
        partTestIDs={PART_TEST_IDS}
        headingLevel={2}
        testID={FUNDING_TEST_IDS.section}
      />
    </View>
  );
}

/**
 * The Funding section inside a host screen.
 * Nothing is drawn for a null model: a section that is switched off leaves no trace.
 */
export function FundingSectionBlock({
  model,
  folded = false,
}: {
  model: FundingSectionModel;
  /**
   * Behind its row on a person's page: each amount once, with no heading of its own and every sentence
   * one press away. On its own screen the money stands in full.
   */
  folded?: boolean;
}): JSX.Element | null {
  if (model === null) {
    return null;
  }
  switch (model.status) {
    case 'loading':
      return folded ? <PersonMoneyLoading /> : <FundingLoading />;
    case 'error':
      return <FundingFailed code={model.code} headed={!folded} onRetry={model.onRetry} />;
    case 'ready':
      return folded ? (
        <PersonMoney key={model.data.money.personId} data={model.data} />
      ) : (
        <FundingReady key={model.data.money.personId} data={model.data} />
      );
    default:
      return assertNever(model);
  }
}

/** The pseudo-screen funding-section: the section alone in a page-wide frame. */
export function FundingSectionScreenView({ vm }: { vm: FundingSectionModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID={FUNDING_TEST_IDS.sectionScreen}>
      <View style={PAGE}>
        <FundingSectionBlock model={vm} />
      </View>
    </Screen>
  );
}

/**
 * A person's own money inside their page: it reads the section and draws it in rows. The person's page
 * loads it, with the funding catalog, once its part is opened, so the page's first load carries none of it.
 */
export function FundingSectionForPerson({ personId }: { personId: string }): JSX.Element | null {
  const model = useFundingSection({ personId, shown: true, focus: null, cycle: null });
  return <FundingSectionBlock model={model} folded={true} />;
}
