import type { TFunction } from '@citizenrun/shared';
import { useEffect } from 'react';
import type { JSX } from 'react';

import type { PersonReadyData } from '@/features/profile/view-models/person.types';
import { EmptyState } from '@/ui/components/empty-state';

import { useFundingParts } from './funding-parts';
import { PersonSectionLoading } from './person-section-loading';
import { PERSON_TEST_IDS } from './person-test-ids';
import { useRecordParts } from './record-parts';

type SectionProps = { data: PersonReadyData; t: TFunction };

/** The place of a section whose code could not be loaded, with the way to ask for it again. */
function SectionFailed({ onRetry, t }: { onRetry: () => void; t: TFunction }): JSX.Element {
  return (
    <EmptyState
      kind="error"
      art="none"
      title={t('common:states.errorTitle')}
      action={{
        label: t('common:ui.retry'),
        onPress: onRetry,
        testID: PERSON_TEST_IDS.sectionRetry,
      }}
    />
  );
}

/**
 * The person's votes and what else their record holds, once their part is open. The part stands only
 * where the section does: a page that asks for help for the person links to the section's own screen.
 */
export function PersonRecord({ data, t }: SectionProps): JSX.Element | null {
  const section = data.record?.section ?? null;
  const { parts, failed, retry } = useRecordParts(section !== null);
  if (section === null) {
    return null;
  }
  if (parts === null) {
    return failed ? <SectionFailed onRetry={retry} t={t} /> : <PersonSectionLoading />;
  }
  return 'model' in section ? (
    <parts.RecordSectionBlock model={section.model} folded={true} />
  ) : (
    <parts.RecordSectionForPerson person={section.person} />
  );
}

/** The person's campaign money, by the same rule. */
export function PersonFunding({ data, t }: SectionProps): JSX.Element | null {
  const section = data.funding?.section ?? null;
  const { parts, failed, retry } = useFundingParts(section !== null);
  if (section === null) {
    return null;
  }
  if (parts === null) {
    return failed ? <SectionFailed onRetry={retry} t={t} /> : <PersonSectionLoading />;
  }
  return 'model' in section ? (
    <parts.FundingSectionBlock model={section.model} folded={true} />
  ) : (
    <parts.FundingSectionForPerson personId={section.personId} />
  );
}

/**
 * Reads the record of an office that casts no votes, on a page that draws nothing of it yet, and says
 * once whether it holds anything: the page then has a row for it.
 */
export function RecordProbe({
  data,
  onFound,
}: {
  data: PersonReadyData;
  onFound: () => void;
}): JSX.Element | null {
  const section = data.record?.section ?? null;
  const { parts } = useRecordParts(section !== null);
  const model = section !== null && 'model' in section ? section.model : null;
  const found = parts !== null && model?.status === 'ready' && parts.recordHolds(model.data);
  useEffect(() => {
    if (found) onFound();
  }, [found, onFound]);
  return parts === null || section === null || 'model' in section ? null : (
    <parts.RecordOnFile person={section.person} onFound={onFound} />
  );
}
