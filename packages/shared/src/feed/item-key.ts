/** The pattern every feed item key matches (L-item-key). */
export const ITEM_KEY_PATTERN =
  /^((post|share|office|result|deadline|candidacy):[0-9a-f-]{36}|spotlight:[a-z0-9]+(-[a-z0-9]+)*|paid:(districts|state|nation)|story:[a-z0-9]+(-[a-z0-9]+)*:[0-9]{4}|suggestions|set_location|confirm_districts)$/;
export const ITEM_KEY_MAX = 128; // L-item-key

const OFFICE_KEY_PREFIX = 'office:';

/** The key itself when it matches ITEM_KEY_PATTERN; throws RangeError for a malformed key. */
function checked(key: string): string {
  if (key.length > ITEM_KEY_MAX || !ITEM_KEY_PATTERN.test(key)) {
    throw new RangeError('The item key is not well formed.');
  }
  return key;
}

/** 'post:<id>', for a post and the original of a repost; throws RangeError for a malformed id. */
export function postItemKey(postId: string): string {
  return checked(`post:${postId}`);
}

/** 'share:<id>', for an office share; throws RangeError for a malformed id. */
export function shareItemKey(postId: string): string {
  return checked(`share:${postId}`);
}

/** 'office:<id>'; throws RangeError for a malformed id. */
export function officeItemKey(officeId: string): string {
  return checked(`${OFFICE_KEY_PREFIX}${officeId}`);
}

/** 'result:<id>'; throws RangeError for a malformed id. */
export function resultItemKey(resultId: string): string {
  return checked(`result:${resultId}`);
}

/** 'deadline:<election id>'; throws RangeError for a malformed id. */
export function deadlineItemKey(electionId: string): string {
  return checked(`deadline:${electionId}`);
}

/** 'candidacy:<id>'; throws RangeError for a malformed id. */
export function candidacyItemKey(candidacyId: string): string {
  return checked(`candidacy:${candidacyId}`);
}

/** 'spotlight:<issue id>'; throws RangeError for a malformed issue id. */
export function spotlightItemKey(issueId: string): string {
  return checked(`spotlight:${issueId}`);
}

/** 'paid:<scope>'; throws RangeError for a scope outside the three. */
export function paidItemKey(scope: 'districts' | 'state' | 'nation'): string {
  return checked(`paid:${scope}`);
}

/** 'story:<office type id>:<year>'; throws RangeError for a malformed type id or a year that is not four digits. */
export function storyItemKey(officeTypeId: string, electionYear: number): string {
  return checked(`story:${officeTypeId}:${String(electionYear)}`);
}

export const SUGGESTIONS_ITEM_KEY = 'suggestions';
export const SET_LOCATION_ITEM_KEY = 'set_location';
export const CONFIRM_DISTRICTS_ITEM_KEY = 'confirm_districts';

/** The office id of an 'office:<id>' key, or null for any other key. */
export function officeIdOfItemKey(key: string): string | null {
  if (!key.startsWith(OFFICE_KEY_PREFIX) || !isItemKey(key)) {
    return null;
  }
  return key.slice(OFFICE_KEY_PREFIX.length);
}

/** True when the string is a well-formed item key. */
export function isItemKey(key: string): boolean {
  return key.length <= ITEM_KEY_MAX && ITEM_KEY_PATTERN.test(key);
}
