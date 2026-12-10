import { useLocalSearchParams } from 'expo-router';

// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { PostScreen } from '@/features/post/screens/post-screen';

export default function PostRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PostScreen id={id} />;
}
