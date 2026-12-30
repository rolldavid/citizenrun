import { useLocalSearchParams } from 'expo-router';

// Its own module: the feature's index carries what the menu reads as well.
import { discussSlot } from '@/features/messages/components/discuss-entry';
// The module itself, not the feature's index: the index also carries the account's own profile,
// which draws the office page's parts, and a person's page draws none of them (D-164).
import { PersonScreen } from '@/features/profile/screens/person-screen';

export default function PersonRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <PersonScreen slug={slug} discuss={discussSlot} />;
}
