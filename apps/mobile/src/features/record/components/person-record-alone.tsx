import type { JSX } from 'react';

import { RecordCatalogs } from '@/lib/record-catalogs';

import { PersonRecordScreen } from '../screens/person-record-screen';
import { loadPersonRecordPage } from './person-record-page-loader';

/** The person's Record on a screen of its own. */
export function PersonRecordAlone({ slug }: { slug: string }): JSX.Element {
  return (
    <RecordCatalogs warm={loadPersonRecordPage}>
      <PersonRecordScreen slug={slug} />
    </RecordCatalogs>
  );
}
