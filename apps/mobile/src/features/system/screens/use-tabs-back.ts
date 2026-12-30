import { useCanDismiss } from 'expo-router';
import { useState } from 'react';

export type TabsBack = 'firstRoute' | 'none';

/**
 * What the system's back does inside a tabs navigator. The app's own tabs go to Explore first, as
 * Android apps do. A link from a page over them (an office's map, which is Explore's) opens a second
 * tabs navigator on top of that page: back leaves it for the page the person came from, where going
 * to its first tab would lose their place. A navigator reads this once, when it is made, and the
 * stack's own state does not hold the new tabs by then: the router's answer for the screens it is
 * drawing does, whether or not the page under them was the first to open.
 */
export function useTabsBack(): TabsBack {
  const overPage = useCanDismiss();
  const [back] = useState<TabsBack>(overPage ? 'none' : 'firstRoute');
  return back;
}
