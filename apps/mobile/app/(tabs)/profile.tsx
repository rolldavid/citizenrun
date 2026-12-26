import { useLocalSearchParams } from 'expo-router';

import { OwnProfileScreen } from '@/features/profile';
import { asksForFollowing } from '@/lib/navigation';

export default function ProfileRoute() {
  const { list } = useLocalSearchParams<{ list?: string | string[] }>();
  return <OwnProfileScreen openFollowing={asksForFollowing(list)} />;
}
