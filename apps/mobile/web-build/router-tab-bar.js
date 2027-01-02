// The router draws this bar in a tabs navigator that brings none of its own, and asks for its height
// before the first bar has said one. The app's tabs bring theirs, which stands outside the router's
// measure.
export function BottomTabBar() {
  console.error(
    'The web build has no tab bar of the router: give Tabs a tabBar, or take BottomTabBar.js off web-build/left-out.cjs.',
  );
  return null;
}

export function getTabBarHeight() {
  return 0;
}
