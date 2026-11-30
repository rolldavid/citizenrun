// L-search-office-sql: nearest first. The tier statements write the same order as a `case`.
export const SEARCH_LEVEL_RANK = { local: 0, county: 1, special: 2, state: 3, federal: 4 } as const;
export const SEARCH_MAX_OFFICES = 50; // L-search-office-sql
