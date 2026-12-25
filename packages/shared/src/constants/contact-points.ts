// The kinds of official contact points (B-contact_points, T-contact_points, D-1125): the one list
// the bundle row, the table, the API answer and the app read.

/** What a contact point belongs to: a unit of government, one of its bodies, or one office. Never a person. */
export const CONTACT_OWNER_KINDS = ['unit', 'body', 'office'] as const;
export type ContactOwnerKind = (typeof CONTACT_OWNER_KINDS)[number];

export const CONTACT_KINDS = [
  'phone',
  'postal_address',
  'office_mailbox',
  'hours',
  'social_account',
  'meeting_link',
  'contact_page',
] as const;
export type ContactKind = (typeof CONTACT_KINDS)[number];

/** `confirmed`: two independent sources, or one and the unit's own page. */
export const CONTACT_CONFIRMATIONS = ['confirmed', 'single_source'] as const;
export type ContactConfirmation = (typeof CONTACT_CONFIRMATIONS)[number];

/** The most contact points an office's answer carries (L-contact-points). */
export const CONTACT_POINTS_MAX = 30;
