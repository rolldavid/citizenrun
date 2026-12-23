import { useNavigation } from 'expo-router';
import { useState } from 'react';

type StackNavigation = { getState(): { index?: number } | undefined };

export type TabsBack = 'firstRoute' | 'none';

/**
 * What the system's back does inside a tabs navigator. The app's own tabs go to Home first, as
 * Android apps do. A link from a page over them (an office's map, which is Explore's) opens a second
 * tabs navigator on top of that page: back leaves it for the page the person came from, where going
 * to its Home first would lose their place. A navigator reads this once, when it is made.
 */
export function useTabsBack(): TabsBack {
  const navigation = useNavigation<StackNavigation>();
  const [back] = useState<TabsBack>(() =>
    (navigation.getState()?.index ?? 0) > 0 ? 'none' : 'firstRoute',
  );
  return back;
}
