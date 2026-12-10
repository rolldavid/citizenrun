import type { JSX } from 'react';

import { Screen } from '@/ui/components/screen';
import { Skeleton } from '@/ui/components/skeleton';

import type { RecordIssueViewModel } from '../view-models/record-issue.types';
import type { ItemFocus } from '../view-models/shared.types';
import { useRecordIssueViewModel } from '../view-models/use-record-issue-view-model';

/** A typed shell of SCR-c-slug-record-issue: the frame alone, until the screen is drawn. */
export function RecordIssueScreenView(_props: { vm: RecordIssueViewModel }): JSX.Element {
  return (
    <Screen appBar={null} width="page" testID="record.typed-shell">
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
      <Skeleton shape="line" lines={3} />
    </Screen>
  );
}

export function RecordIssueScreen(props: {
  slug: string;
  issueId: string;
  focus: ItemFocus;
  body: string | null;
  group: 'votes' | 'larger' | null;
}): JSX.Element {
  const vm = useRecordIssueViewModel(props);
  return <RecordIssueScreenView vm={vm} />;
}
