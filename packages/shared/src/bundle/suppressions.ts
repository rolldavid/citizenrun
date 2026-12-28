// The allowed suppression pairs (E-ADM-32, T-suppressions): the one list both the admin removal
// decision and the bundle loader read, so a removal is never accepted that no load honours.

/** Each table a suppression may name, with the fields allowed on it; `*` suppresses the whole row. */
export const SUPPRESSION_PAIRS = {
  people: ['photo_key', 'website', '*'],
  offices: ['where_to_file', 'unnamed_seats'],
  candidacies: ['*'],
  officeholders: ['*'],
  contact_points: ['*'], // D-1125
  // D-1166: a name without a page. The key is <office key>|<name>, whatever the last day listed.
  office_past_terms: ['*'],
} as const; // E-ADM-32

/** The people columns a `photo_key` suppression writes null together. */
export const PEOPLE_PHOTO_COLUMNS = [
  'photo_key',
  'photo_width',
  'photo_height',
  'photo_credit',
  'photo_license',
  'photo_source_url',
] as const; // T-people: one group
