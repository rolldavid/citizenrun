// The destinations of the app, in their order (D-1175). The bar of a phone and both rails draw this
// list; there is no second one.

export type NavItemId = 'explore' | 'campaigns' | 'chats' | 'activity' | 'profile';

export type NavItem = {
  readonly id: NavItemId;
  readonly path: '/explore' | '/campaigns' | '/chats' | '/activity' | '/profile';
  /** The count drawn on the item, or null for an item that never has one. */
  readonly badge: keyof NavBadges | null;
};

/** How much waits: a number, or 'some' where only the person's own devices could count it. */
export type NavBadge = number | 'some';

/** What waits to be read. Two answers to two questions: they are never added up. */
export type NavBadges = {
  /** Conversations with something unread. Private chats are never in the number, which stands if there is one. */
  readonly chats: NavBadge;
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

/** What an item shows; 0 for nothing. */
export function badgeOf(item: NavItem, badges: NavBadges): NavBadge {
  return item.badge === null ? 0 : badges[item.badge];
}

/** The item whose own page `path` is. */
export function navItemAt(path: string): NavItem | null {
  return NAV_ITEMS.find((item) => item.path === path) ?? null;
}
