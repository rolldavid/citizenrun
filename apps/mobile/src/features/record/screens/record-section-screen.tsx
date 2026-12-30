import { assertNever } from '@citizenrun/shared';
import type { ErrorCode } from '@citizenrun/shared';
import { useEffect, useLayoutEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { EmptyState } from '@/ui/components/empty-state';
import { RecordSection } from '@/ui/components/record-section';
import { Screen } from '@/ui/components/screen';
import { SectionHeader } from '@/ui/components/section-header';
import { focusTarget } from '@/ui/focus';
import { RECORD_SECTION_TEST_IDS } from '@/ui/present/record-section-ids';
import { space } from '@/ui/tokens';
import { useAnnouncer } from '@/ui/use-announcer';

import { AllVotesBlock } from '../components/all-votes-block';
import { PersonVotes, PersonVotesLoading } from '../components/person-votes';
import { BodyDepth, DocumentsBlock, ExecutiveBlock } from '../components/record-depth';
import { RecordLens } from '../components/record-lens';
import { RecordLoading, SECTION } from '../components/record-section-loading';
import { RecordSheets } from '../components/record-sheets';
import { nothingLine, recordHolds, recordShown } from '../components/record-shown';
import { errorSentence, useRecordWords } from '../components/record-words';
import { useVotesHoldBack } from '../components/votes-hold-back';
import type {
  RecordSectionData,
  RecordSectionModel,
  RecordSectionPerson,
} from '../view-models/record-section.types';
import { useRecordSection } from '../view-models/use-record-section';

/** The ids of the section's own states and of the pseudo-screen that draws it alone. */
const SECTION_RETRY_TEST_ID = 'record.section-retry';
const SECTION_SCREEN_TEST_ID = 'record.section-screen';
const SECTION_SAID_TEST_ID = 'record.section-said';

// It takes the focus of a button that went away, and is no control: it draws no ring.
const PLACE: ViewStyle = { alignSelf: 'stretch', outlineStyle: 'solid', outlineWidth: 0 };
const PAGE: ViewStyle = { paddingTop: space.x4, paddingBottom: space.x12 };

/** The section when its answer failed: its heading, the code's sentence and another try. */
function RecordFailed({
  code,
  headed,
  onRetry,
}: {
  code: ErrorCode;
  /** False behind a row that names the section already. */
  headed: boolean;
  onRetry: () => void;
}): JSX.Element {
  const { t } = useRecordWords();
  const title = t('record:ui.section.title');
  return (
    <View role="region" aria-label={title} style={SECTION} testID={RECORD_SECTION_TEST_IDS.section}>
      {headed ? <SectionHeader label={title} level={2} /> : null}
      <EmptyState
        kind="error"
        art="none"
        title={errorSentence(code, t)}
        action={{ label: t('common:ui.retry'), onPress: onRetry, testID: SECTION_RETRY_TEST_ID }}
      />
    </View>
  );
}

/**
 * The section with its answer: every line as the server sent it, in its order. Under each body
 * stand its attendance and its committee seats; an office that takes executive actions has them as
 * a group of their own, and so do the filed documents and the newest of all their votes; the lens keeps only the viewer's topics.
 * While the answer is stale, every control that writes is shown and cannot be used. The history
 * sheet and the reply editor are each drawn once, and one of them is open at a time.
 */
function RecordReady({ data, stale }: { data: RecordSectionData; stale: boolean }): JSX.Element {
  const { record: t } = useRecordWords();
  const { props, bodies, executive, documents, lens, nothing } = recordShown(data, stale, t);
  const votesHoldBack = useVotesHoldBack(data.votes);

  return (
    <>
      <RecordSection
        {...props}
        {...(nothing
          ? {
              coverage: {
                text: nothingLine(t),
                link: null,
                testID: RECORD_SECTION_TEST_IDS.coverage,
              },
            }
          : {})}
        bodies={bodies.map(({ depth, ...body }) =>
          depth === null ? body : { ...body, depth: <BodyDepth {...depth} /> },
        )}
        lens={lens === null ? null : <RecordLens {...lens} />}
        executive={executive === null ? null : <ExecutiveBlock {...executive} />}
        documents={documents === null ? null : <DocumentsBlock {...documents} />}
        votesOnTheWay={votesHoldBack}
        votes={data.votes === null ? null : <AllVotesBlock votes={data.votes} />}
      />
      <RecordSheets data={data} />
    </>
  );
}

/**
 * The Record section inside a host screen. Nothing is drawn for a null model: a section that is switched off leaves
 * no trace. The place of the section stays while its states change: a failure is said to a screen
 * reader, and whoever asks again keeps the focus in it when the button goes.
 */
export function RecordSectionBlock({
  model,
  folded = false,
}: {
  model: RecordSectionModel;
  /**
   * Behind its row on a person's page: rows to scan, with no heading of its own and every sentence one
   * press away. On its own screen the record stands in full.
   */
  folded?: boolean;
}): JSX.Element | null {
  const { t } = useRecordWords();
  const place = useRef<ViewInstance>(null);
  const { announce, region } = useAnnouncer(SECTION_SAID_TEST_ID);
  const failure = model?.status === 'error' ? errorSentence(model.code, t) : null;
  useEffect(() => {
    if (failure !== null) announce(failure);
  }, [failure, announce]);
  if (model === null) {
    return null;
  }
  const drawn = (): JSX.Element => {
    switch (model.status) {
      case 'loading':
        return folded ? <PersonVotesLoading /> : <RecordLoading />;
      case 'error':
        return (
          <RecordFailed
            code={model.code}
            headed={!folded}
            onRetry={() => {
              if (place.current !== null) focusTarget(place.current);
              model.onRetry();
            }}
          />
        );
      case 'ready':
        return folded ? (
          <PersonVotes data={model.data} stale={model.stale} />
        ) : (
          <RecordReady data={model.data} stale={model.stale} />
        );
      default:
        return assertNever(model);
    }
  };
  return (
    <View ref={place} tabIndex={-1} style={PLACE}>
      {region}
      {drawn()}
    </View>
  );
}

/** The pseudo-screen record-section: the section alone in a page-wide frame. */
export function RecordSectionScreenView({ vm }: { vm: RecordSectionModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID={SECTION_SCREEN_TEST_ID}>
      <View style={PAGE}>
        <RecordSectionBlock model={vm} />
      </View>
    </Screen>
  );
}

/**
 * A person's own votes inside their page: it reads the section and draws it in rows. The person's page
 * loads it, with the record catalog, once its part is opened, so the page's first load carries none of it.
 */
export function RecordSectionForPerson({
  person,
}: {
  person: RecordSectionPerson;
}): JSX.Element | null {
  const model = useRecordSection({ ...person, shown: true, focus: null });
  return <RecordSectionBlock model={model} folded={true} />;
}

/**
 * Reads the record of a person whose office casts no recorded votes, and says once that it holds
 * something to read: acts, documents, committees, statements. It draws nothing, so a page gives the
 * record a row only where the row would open to more than why it is empty.
 */
export function RecordOnFile({
  person,
  onFound,
}: {
  person: RecordSectionPerson;
  onFound: () => void;
}): null {
  const model = useRecordSection({ ...person, shown: true, focus: null });
  const found = model?.status === 'ready' && recordHolds(model.data);
  useLayoutEffect(() => {
    if (found) onFound();
  }, [found, onFound]);
  return null;
}
