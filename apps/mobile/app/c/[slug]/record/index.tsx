import { useLocalSearchParams } from 'expo-router';
import type { JSX } from 'react';

// Its own module: the feature's index carries what the menu reads as well.
import { discussSlot } from '@/features/messages/components/discuss-entry';
import { SectionAlone } from '@/features/profile/components/section-alone';
import { PersonScreen } from '@/features/profile/screens/person-screen';
import { useRecordAlone } from '@/features/record/components/person-record-alone-loader';

function Alone({ slug }: { slug: string }): JSX.Element {
  return (
    <SectionAlone load={useRecordAlone()}>
      {(parts) => <parts.PersonRecordAlone slug={slug} />}
    </SectionAlone>
  );
}

/** The person's page, open at the votes; the record alone where the page cannot hold it. */
export default function PersonRecordRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return (
    <PersonScreen
      slug={slug}
      address={{ section: 'record', alone: <Alone slug={slug} /> }}
      discuss={discussSlot}
    />
  );
}
