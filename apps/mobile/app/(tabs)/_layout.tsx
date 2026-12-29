import { Tabs } from 'expo-router';

import { RootTabBar, useTabsBack } from '@/features/system';

import { StackedTabsContext } from '@/lib/stacked-tabs';

/**
 * The tabs navigator: C-TabBar through RootTabBar, each tab mounted on first focus and kept. The
 * router shows only the tab screens a layout declares, so each tab route is listed here.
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
        <Tabs.Screen name="index" />
        <Tabs.Screen name="explore" />
        <Tabs.Screen name="campaigns" />
        <Tabs.Screen name="create" />
        <Tabs.Screen name="activity" />
        <Tabs.Screen name="profile" />
      </Tabs>
    </StackedTabsContext>
  );
}
