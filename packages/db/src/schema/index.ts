/**
 * The re-export point of every table group file except the typing-only file whose tables are
 * created in SQL only (D-237). `drizzle.config.ts` reads this file alone.
 */
export * from './ops.ts';
export * from './reference.ts';
export * from './accounts.ts';
export * from './social.ts';
export * from './geo.ts';
export * from './civic.ts';
export * from './people.ts';
export * from './bundles.ts';
export * from './map-derived.ts';
export * from './moderation.ts';
export * from './feed.ts';
export * from './notifications.ts';
export * from './data-ops.ts';
export * from './messages.ts';
export * from './rooms.ts';
export * from './protected.ts';
export * from './activity.ts';
