// The destinations of the app, in their order (D-1175). The bar of a phone and both rails draw this
// list; there is no second one.

export type NavItemId = 'explore' | 'campaigns' | 'chats' | 'activity' | 'profile';

export type NavItem = {
  readonly id: NavItemId;
  readonly path: '/explore' | '/campaigns' | '/chats' | '/activity' | '/profile';
  /** The count drawn on the item, or null for an item that never has one. */
  readonly badge: keyof NavBadges | null;
};

/** What waits to be read. Two answers to two questions: they are never added up. */
export type NavBadges = {
  /** Conversations with something unread. */
  readonly chats: number;
  /** Events that have not been seen. */
  readonly activity: number;
};

export const NO_BADGES: NavBadges = { chats: 0, activity: 0 };

export const NAV_ITEMS: readonly NavItem[] = [
  { id: 'explore', path: '/explore', badge: null },
  { id: 'campaigns', path: '/campaigns', badge: null },
  { id: 'chats', path: '/chats', badge: 'chats' },
  { id: 'activity', path: '/activity', badge: 'activity' },
  { id: 'profile', path: '/profile', badge: null },
];

/** The count on an item. */
export function badgeOf(item: NavItem, badges: NavBadges): number {
  return item.badge === null ? 0 : badges[item.badge];
}

/** The item whose own page `path` is. */
export function navItemAt(path: string): NavItem | null {
  return NAV_ITEMS.find((item) => item.path === path) ?? null;
}
