import { Tabs } from 'expo-router';

import { RootTabBar, useTabsBack } from '@/features/system';

import { StackedTabsContext } from '@/lib/stacked-tabs';

/**
 * The tabs navigator: C-TabBar through RootTabBar, each tab mounted on first focus and kept. The
 * router shows only the tab screens a layout declares, so each tab route is listed here. Explore is the
 * first: the system's back goes there. The last two are old addresses, which the guard leads on.
 */
export default function TabsLayout() {
  const backBehavior = useTabsBack();
  return (
    <StackedTabsContext value={backBehavior === 'none'}>
      <Tabs
        backBehavior={backBehavior}
        tabBar={() => <RootTabBar />}
        screenOptions={{ headerShown: false, lazy: true }}
      >
        <Tabs.Screen name="explore" />
        <Tabs.Screen name="campaigns" />
        <Tabs.Screen name="activity" />
        <Tabs.Screen name="profile" />
        <Tabs.Screen name="create" />
        <Tabs.Screen name="index" />
      </Tabs>
    </StackedTabsContext>
  );
}
