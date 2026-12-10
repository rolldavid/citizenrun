// The screen's own module, not the feature's index, so the route carries no other screen (D-994).
import { CreateScreen } from '@/features/post/screens/create-screen';

// From medium up the guard sends /create to / with the create dialog open, so this renders at compact.
export default function CreateRoute() {
  return <CreateScreen />;
}
