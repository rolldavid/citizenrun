// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { PostGoneScreen } from '@/features/system/screens/post-gone-screen';

export default function PostRoute() {
  return <PostGoneScreen />;
}
