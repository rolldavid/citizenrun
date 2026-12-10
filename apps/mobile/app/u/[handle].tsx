import { useLocalSearchParams } from 'expo-router';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { UserProfileScreen } from '@/features/profile/screens/user-profile-screen';

export default function UserProfileRoute() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  return <UserProfileScreen handle={handle} />;
}
