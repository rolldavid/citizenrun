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

/** The desks a person asks about running: the elections office of a place, else a town's clerk. */
export const ELECTION_OFFICE_DESKS = ['elections', 'clerk'] as const;

/** `confirmed`: two independent sources, or one and the unit's own page. Kept, and never sent. */
export const CONTACT_CONFIRMATIONS = ['confirmed', 'single_source'] as const;
export type ContactConfirmation = (typeof CONTACT_CONFIRMATIONS)[number];

/**
 * How long a contact point counts as confirmed after the day its source was read (D-1125): an older
 * one is shown with a word that it may have changed.
 */
export const CONTACT_CONFIRMED_DAYS = 365;

/** The most contact points an office's answer carries (L-contact-points). */
export const CONTACT_POINTS_MAX = 30;
