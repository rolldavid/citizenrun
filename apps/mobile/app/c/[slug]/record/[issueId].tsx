import { useLocalSearchParams } from 'expo-router';

import { RecordIssueScreen, recordIssueParams } from '@/features/record';
import { loadRecordIssuePage } from '@/features/record/components/record-issue-page-loader';
import { RecordCatalogs } from '@/lib/record-catalogs';

export default function RecordIssueRoute() {
  const params = useLocalSearchParams<{
    slug: string;
    issueId: string;
    vote?: string;
    family?: string;
    body?: string;
    quote?: string;
    topicLine?: string;
    group?: string;
  }>();
  const { focus, body, group } = recordIssueParams(params);
  return (
    <RecordCatalogs warm={loadRecordIssuePage}>
      <RecordIssueScreen
        slug={params.slug}
        issueId={params.issueId}
        focus={focus}
        body={body}
        group={group}
      />
    </RecordCatalogs>
  );
}
