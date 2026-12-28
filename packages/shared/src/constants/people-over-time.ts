// The fixed words of what a person did over time: the roles inside a body, the facts about a person
// and the terms that are over. The API and the app read them without the shapes of the bundle.

/** The roles a member has inside a body. A role makes no office and adds no seat. */
export const HOLDER_ROLES = [
  'presiding',
  'deputy',
  'majority_leader',
  'minority_leader',
  'whip',
  'caucus_officer',
  'other',
] as const;
export type HolderRole = (typeof HOLDER_ROLES)[number];

/** The facts about a person, in the order they are shown. */
export const PERSON_FACT_KINDS = [
  'job',
  'education',
  'military_service',
  'public_service',
  'official_evaluation',
] as const;
export type PersonFactKind = (typeof PERSON_FACT_KINDS)[number];

/** Who states a fact: the person, a ballot, a page of the government, or a data set. */
export const FACT_STATED_BY = ['person', 'ballot', 'official_page', 'dataset'] as const;
export type FactStatedBy = (typeof FACT_STATED_BY)[number];

/** What a past term rests on: lists of several years, a register of holders, or Wikidata. */
export const PAST_TERM_BASES = ['list_editions', 'register', 'wikidata'] as const;
export type PastTermBasis = (typeof PAST_TERM_BASES)[number];

/** What a past holder of an office rests on: a seat with its last day, or what a past term rests on. */
export const PAST_HOLDER_BASES = ['seat', ...PAST_TERM_BASES] as const;
export type PastHolderBasis = (typeof PAST_HOLDER_BASES)[number];

/** How many past holders the answer of an office has; the rest is read page by page. */
export const PAST_HOLDERS_FIRST = 10;

/** How a past holder came into the seat. */
export const PAST_TERM_CHOSEN = ['elected', 'appointed'] as const;
export type PastTermChosen = (typeof PAST_TERM_CHOSEN)[number];
