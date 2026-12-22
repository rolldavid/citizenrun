// L-money-keys: one builder and one parser per money key form. Keys are compared byte for byte;
// a builder throws RangeError on an invalid part or a key longer than SourceKeySchema allows, and
// a parser returns null for anything that is not exactly a form a builder makes. A part that is
// itself a person key may hold `|`, so keys that start with one are parsed from the right.

const KEY_MAX = 600; // SourceKeySchema
const SPELLING_MAX = 300;
const FILE_NUMBER_MAX = 99_999_999;
const YEAR_MIN = 1976;
const YEAR_MAX = 2100;

const COMMITTEE_ID = /^C\d{8}$/;
const CANDIDATE_ID = /^[HSP]\d[A-Z0-9]{2}\d{5}$/;
// A state or local scope: `<ST>`, or `<ST>-<LOCAL>` for a city or county system that is not the state's.
const SCOPE_TEXT = '[A-Z]{2}(?:-[A-Z0-9]{2,8})?';
const SCOPE = new RegExp(`^${SCOPE_TEXT}$`);
const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const STATE_FILER_ID = /^[A-Za-z0-9._:-]{1,64}$/;
const POSITIVE = /^[1-9][0-9]*$/;
const YEAR = /^[1-9][0-9]{3}$/;
const CAMPAIGN_GROUP = /^(house|senate_\d{4}|senate_later|all)$/;

const ENTITY_KEY = new RegExp(
  `^(?:fec:(C\\d{8})|org:([a-z0-9]+(?:-[a-z0-9]+)*)|state:(${SCOPE_TEXT}):([a-z0-9]+(?:-[a-z0-9]+)*))$`,
);

function hasControl(s: string): boolean {
  for (let i = 0; i < s.length; i += 1) {
    const code = s.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}
const isKeyText = (s: string) => s.length > 0 && !hasControl(s);
const isPersonKey = isKeyText;
const isFederalCycle = (n: number) =>
  Number.isInteger(n) && n >= YEAR_MIN && n <= YEAR_MAX && n % 2 === 0;
const isWindowYear = (n: number) => Number.isInteger(n) && n >= YEAR_MIN && n <= YEAR_MAX;
const isMoneyScope = (s: string) => s === 'federal' || SCOPE.test(s);
const isScopeCycle = (scope: string, cycle: number) =>
  scope === 'federal' ? isFederalCycle(cycle) : isWindowYear(cycle);

function parseYear(text: string): number | null {
  return YEAR.test(text) ? Number(text) : null;
}
function parsePositive(text: string, max: number): number | null {
  if (!POSITIVE.test(text)) {
    return null;
  }
  const n = Number(text);
  return Number.isSafeInteger(n) && n <= max ? n : null;
}
function done(key: string): string {
  if (key.length > KEY_MAX) {
    throw new RangeError('a key is at most 600 characters');
  }
  return key;
}
function fail(message: string): never {
  throw new RangeError(message);
}
function oneOf<T extends string>(value: string, list: readonly T[]): value is T {
  return (list as readonly string[]).includes(value);
}
/** Splits `key` at its last `count` `|` separators: the head (which may hold `|`) and `count` tail parts. */
function splitRight(key: string, count: number): { head: string; tail: string[] } | null {
  const tail: string[] = [];
  let end = key.length;
  for (let i = 0; i < count; i += 1) {
    const bar = key.lastIndexOf('|', end - 1);
    if (bar < 0) {
      return null;
    }
    tail.unshift(key.slice(bar + 1, end));
    end = bar;
  }
  return { head: key.slice(0, end), tail };
}

// Entity -------------------------------------------------------------------------------------

export type EntityKeyParts =
  | { kind: 'fec'; committeeId: string }
  | { kind: 'org'; slug: string }
  | { kind: 'state'; state: string; slug: string };

/** `fec:C########`, `org:<slug>` or `state:<scope>:<slug>`, the scope a state or local one. */
export function entityKey(p: EntityKeyParts): string {
  switch (p.kind) {
    case 'fec':
      return COMMITTEE_ID.test(p.committeeId)
        ? done(`fec:${p.committeeId}`)
        : fail('not an FEC committee id');
    case 'org':
      return SLUG.test(p.slug) ? done(`org:${p.slug}`) : fail('not a slug');
    case 'state':
      if (!SCOPE.test(p.state)) {
        fail('not an upper-case state or local scope');
      }
      return SLUG.test(p.slug) ? done(`state:${p.state}:${p.slug}`) : fail('not a slug');
  }
}

export function parseEntityKey(key: string): EntityKeyParts | null {
  if (key.length > KEY_MAX) {
    return null;
  }
  const m = ENTITY_KEY.exec(key);
  if (m === null) {
    return null;
  }
  const [, committeeId, orgSlug, state, stateSlug] = m;
  if (committeeId !== undefined) {
    return { kind: 'fec', committeeId };
  }
  if (orgSlug !== undefined) {
    return { kind: 'org', slug: orgSlug };
  }
  return state !== undefined && stateSlug !== undefined
    ? { kind: 'state', state, slug: stateSlug }
    : null;
}

const isEntityKey = (key: string) => parseEntityKey(key) !== null;
function isSpelling(s: string): boolean {
  return s.length <= SPELLING_MAX && isKeyText(s);
}

/** `<entity key>|<spelling as filed>`. */
export function entitySpellingKey(entityKey: string, spelling: string): string {
  if (!isEntityKey(entityKey)) {
    fail('not an entity key');
  }
  if (!isSpelling(spelling)) {
    fail('a spelling is 1 to 300 characters with no control character');
  }
  return done(`${entityKey}|${spelling}`);
}

export function parseEntitySpellingKey(
  key: string,
): { entityKey: string; spelling: string } | null {
  const bar = key.indexOf('|');
  if (key.length > KEY_MAX || bar < 0) {
    return null;
  }
  const entity = key.slice(0, bar);
  const spelling = key.slice(bar + 1);
  return isEntityKey(entity) && isSpelling(spelling) ? { entityKey: entity, spelling } : null;
}

// Group --------------------------------------------------------------------------------------

/** `group:<slug>`. */
export function groupKey(slug: string): string {
  return SLUG.test(slug) ? done(`group:${slug}`) : fail('not a slug');
}

export function parseGroupKey(key: string): { slug: string } | null {
  if (key.length > KEY_MAX || !key.startsWith('group:')) {
    return null;
  }
  const slug = key.slice('group:'.length);
  return SLUG.test(slug) ? { slug } : null;
}

// Entity link --------------------------------------------------------------------------------

export type EntityLinkType =
  'affiliated_transfer' | 'connected_org' | 'own_words' | 'funded_by' | 'transfer_to';
const LINK_TYPES: readonly EntityLinkType[] = [
  'affiliated_transfer',
  'connected_org',
  'own_words',
  'funded_by',
  'transfer_to',
];

/** `<from entity key>|<link type>|<to key>|<cycle, or empty>`. */
export function entityLinkKey(p: {
  fromEntityKey: string;
  linkType: EntityLinkType;
  toKey: string;
  cycle: number | null;
}): string {
  if (!isEntityKey(p.fromEntityKey) || !isEntityKey(p.toKey)) {
    fail('not an entity key');
  }
  if (!oneOf(p.linkType, LINK_TYPES)) {
    fail('unknown link type');
  }
  if (p.cycle !== null && !isFederalCycle(p.cycle)) {
    fail('a federal cycle is an even year from 1976 to 2100');
  }
  return done(
    `${p.fromEntityKey}|${p.linkType}|${p.toKey}|${p.cycle === null ? '' : String(p.cycle)}`,
  );
}

export function parseEntityLinkKey(key: string): {
  fromEntityKey: string;
  linkType: EntityLinkType;
  toKey: string;
  cycle: number | null;
} | null {
  const parts = key.split('|');
  if (key.length > KEY_MAX || parts.length !== 4) {
    return null;
  }
  const [from = '', linkType = '', toKey = '', cycleText = ''] = parts;
  const cycle = cycleText === '' ? null : parseYear(cycleText);
  if (
    !isEntityKey(from) ||
    !oneOf(linkType, LINK_TYPES) ||
    !isEntityKey(toKey) ||
    (cycleText !== '' && (cycle === null || !isFederalCycle(cycle)))
  ) {
    return null;
  }
  return { fromEntityKey: from, linkType, toKey, cycle };
}

// Money scope --------------------------------------------------------------------------------

/** `federal`, `<ST>` or a local scope `<ST>-<LOCAL>`. */
export function moneyScopeKey(scope: string): string {
  return isMoneyScope(scope)
    ? scope
    : fail('a money scope is federal, a state code or a local scope');
}

export function parseMoneyScopeKey(key: string): { scope: string } | null {
  return isMoneyScope(key) ? { scope: key } : null;
}

// Filer --------------------------------------------------------------------------------------

/** `<entity key>|<cycle>`. */
export function filerKey(entityKey: string, cycle: number): string {
  if (!isEntityKey(entityKey)) {
    fail('not an entity key');
  }
  if (!isFederalCycle(cycle)) {
    fail('a federal cycle is an even year from 1976 to 2100');
  }
  return done(`${entityKey}|${String(cycle)}`);
}

export function parseFilerKey(key: string): { entityKey: string; cycle: number } | null {
  const parts = key.split('|');
  if (key.length > KEY_MAX || parts.length !== 2) {
    return null;
  }
  const [entity = '', cycleText = ''] = parts;
  const cycle = parseYear(cycleText);
  return isEntityKey(entity) && cycle !== null && isFederalCycle(cycle)
    ? { entityKey: entity, cycle }
    : null;
}

// Filing (row only) --------------------------------------------------------------------------

/** The FEC file number as a decimal string. */
export function moneyFilingKey(fileNumber: number): string {
  return Number.isInteger(fileNumber) && fileNumber >= 1 && fileNumber <= FILE_NUMBER_MAX
    ? String(fileNumber)
    : fail('a file number is an integer from 1 to 99,999,999');
}

export function parseMoneyFilingKey(key: string): { fileNumber: number } | null {
  const fileNumber = parsePositive(key, FILE_NUMBER_MAX);
  return fileNumber === null ? null : { fileNumber };
}

// Finance link -------------------------------------------------------------------------------

/** The cycle rule of a filer id: federal (even) for an FEC id, a window year for a state filer. */
function filerCycleOk(filerId: string, cycle: number): boolean | null {
  if (COMMITTEE_ID.test(filerId) || CANDIDATE_ID.test(filerId)) {
    return isFederalCycle(cycle);
  }
  // `<scope>:<state filer id>`: the scope holds no `:`, so it ends at the first one.
  const colon = filerId.indexOf(':');
  if (
    colon < 0 ||
    !SCOPE.test(filerId.slice(0, colon)) ||
    !STATE_FILER_ID.test(filerId.slice(colon + 1))
  ) {
    return null;
  }
  return isWindowYear(cycle);
}

/** `<person key>|<filer id>|<cycle>`; the filer id is an FEC committee or candidate id, or `<scope>:<state filer id>`. */
export function financeLinkKey(p: { personKey: string; filerId: string; cycle: number }): string {
  if (!isPersonKey(p.personKey)) {
    fail('a person key is non-empty with no control character');
  }
  const cycleOk = filerCycleOk(p.filerId, p.cycle);
  if (cycleOk === null) {
    fail('not a filer id');
  }
  if (!cycleOk) {
    fail('the cycle does not fit the filer');
  }
  return done(`${p.personKey}|${p.filerId}|${String(p.cycle)}`);
}

export function parseFinanceLinkKey(
  key: string,
): { personKey: string; filerId: string; cycle: number } | null {
  const split = key.length > KEY_MAX ? null : splitRight(key, 2);
  if (split === null) {
    return null;
  }
  const [filerId = '', cycleText = ''] = split.tail;
  const cycle = parseYear(cycleText);
  if (!isPersonKey(split.head) || cycle === null || filerCycleOk(filerId, cycle) !== true) {
    return null;
  }
  return { personKey: split.head, filerId, cycle };
}

// Money row ----------------------------------------------------------------------------------

type ContributionChannel =
  'direct' | 'earmarked_through' | 'via_jfc' | 'jfc_transfer' | 'bundled_3l';
type SpendingChannel = 'ie_support' | 'ie_oppose' | 'comm_cost_support' | 'comm_cost_oppose' | 'ec';
type Election = 'primary' | 'general' | 'runoff' | 'special' | 'convention' | 'other';
const CONTRIBUTION_CHANNELS: readonly ContributionChannel[] = [
  'direct',
  'earmarked_through',
  'via_jfc',
  'jfc_transfer',
  'bundled_3l',
];
const SPENDING_CHANNELS: readonly SpendingChannel[] = [
  'ie_support',
  'ie_oppose',
  'comm_cost_support',
  'comm_cost_oppose',
  'ec',
];
const ELECTIONS: readonly Election[] = [
  'primary',
  'general',
  'runoff',
  'special',
  'convention',
  'other',
];
const POSITIONS: readonly ('support' | 'oppose')[] = ['support', 'oppose'];

export type MoneyRowKeyParts =
  | {
      form: 'federal_contribution';
      cycle: number;
      recipientCommitteeId: string;
      committeeId: string;
      channel: ContributionChannel;
      jfcCommitteeId: string | null;
    }
  | {
      form: 'federal_spending';
      cycle: number;
      candidateId: string;
      committeeId: string;
      channel: SpendingChannel;
      election: Election;
    }
  | {
      form: 'state';
      state: string;
      cycle: number;
      stateFilerId: string;
      entityKey: string;
      channel: 'state_direct' | 'state_ie';
      position: 'support' | 'oppose' | null;
    };

function buildMoneyRowKey(p: MoneyRowKeyParts): string {
  switch (p.form) {
    case 'federal_contribution': {
      if (!isFederalCycle(p.cycle)) {
        fail('a federal cycle is an even year from 1976 to 2100');
      }
      if (!COMMITTEE_ID.test(p.recipientCommitteeId) || !COMMITTEE_ID.test(p.committeeId)) {
        fail('not an FEC committee id');
      }
      if (!oneOf(p.channel, CONTRIBUTION_CHANNELS)) {
        fail('not a contribution channel');
      }
      const base = `fec:${String(p.cycle)}:${p.recipientCommitteeId}:${p.committeeId}:${p.channel}`;
      if (p.channel !== 'via_jfc') {
        return p.jfcCommitteeId === null
          ? base
          : fail('only a via_jfc key names a joint committee');
      }
      return p.jfcCommitteeId !== null && COMMITTEE_ID.test(p.jfcCommitteeId)
        ? `${base}:${p.jfcCommitteeId}`
        : fail('a via_jfc key names its joint fundraising committee');
    }
    case 'federal_spending':
      if (!isFederalCycle(p.cycle)) {
        fail('a federal cycle is an even year from 1976 to 2100');
      }
      if (!CANDIDATE_ID.test(p.candidateId)) {
        fail('not an FEC candidate id');
      }
      if (!COMMITTEE_ID.test(p.committeeId)) {
        fail('not an FEC committee id');
      }
      if (!oneOf(p.channel, SPENDING_CHANNELS)) {
        fail('not a spending channel');
      }
      if (!oneOf(p.election, ELECTIONS)) {
        fail('unknown election');
      }
      return `fec:${String(p.cycle)}:${p.candidateId}:${p.committeeId}:${p.channel}:${p.election}`;
    case 'state': {
      if (!SCOPE.test(p.state)) {
        fail('not an upper-case state or local scope');
      }
      if (!isWindowYear(p.cycle)) {
        fail('a window year is from 1976 to 2100');
      }
      if (!STATE_FILER_ID.test(p.stateFilerId)) {
        fail('not a state filer id');
      }
      if (!isEntityKey(p.entityKey)) {
        fail('not an entity key');
      }
      const base = `${p.state}:${String(p.cycle)}:${p.stateFilerId}:${p.entityKey}`;
      if (p.channel === 'state_direct') {
        return p.position === null
          ? `${base}:state_direct`
          : fail('a state_direct key has no position');
      }
      if (!oneOf(p.channel, ['state_ie'])) {
        fail('not a state channel');
      }
      return p.position !== null && oneOf(p.position, POSITIONS)
        ? `${base}:state_ie:${p.position}`
        : fail('a state_ie key has a position');
    }
  }
}

/** A federal contribution, federal spending or state money row key. */
export function moneyRowKey(p: MoneyRowKeyParts): string {
  const key = done(buildMoneyRowKey(p));
  // A state filer id may hold `:`; refuse one that would not read back as the same parts.
  const back = parseMoneyRowKey(key);
  const sameFiler =
    p.form !== 'state' || (back?.form === 'state' && back.stateFilerId === p.stateFilerId);
  if (back === null || !sameFiler) {
    fail('the parts do not read back as one key');
  }
  return key;
}

function parseFederalRow(parts: string[]): MoneyRowKeyParts | null {
  const [, cycleText = '', second = '', committeeId = '', channel = '', sixth] = parts;
  const cycle = parseYear(cycleText);
  if (cycle === null || !isFederalCycle(cycle) || !COMMITTEE_ID.test(committeeId)) {
    return null;
  }
  if (oneOf(channel, CONTRIBUTION_CHANNELS)) {
    if (!COMMITTEE_ID.test(second)) {
      return null;
    }
    if (channel === 'via_jfc') {
      return parts.length === 6 && sixth !== undefined && COMMITTEE_ID.test(sixth)
        ? {
            form: 'federal_contribution',
            cycle,
            recipientCommitteeId: second,
            committeeId,
            channel,
            jfcCommitteeId: sixth,
          }
        : null;
    }
    return parts.length === 5
      ? {
          form: 'federal_contribution',
          cycle,
          recipientCommitteeId: second,
          committeeId,
          channel,
          jfcCommitteeId: null,
        }
      : null;
  }
  if (oneOf(channel, SPENDING_CHANNELS)) {
    return parts.length === 6 &&
      CANDIDATE_ID.test(second) &&
      sixth !== undefined &&
      oneOf(sixth, ELECTIONS)
      ? {
          form: 'federal_spending',
          cycle,
          candidateId: second,
          committeeId,
          channel,
          election: sixth,
        }
      : null;
  }
  return null;
}

function parseStateRow(parts: string[]): MoneyRowKeyParts | null {
  const [state = '', cycleText = ''] = parts;
  const cycle = parseYear(cycleText);
  if (!SCOPE.test(state) || cycle === null || !isWindowYear(cycle)) {
    return null;
  }
  const last = parts[parts.length - 1] ?? '';
  let channel: 'state_direct' | 'state_ie';
  let position: 'support' | 'oppose' | null;
  let middleEnd: number;
  if (oneOf(last, POSITIONS) && parts[parts.length - 2] === 'state_ie') {
    channel = 'state_ie';
    position = last;
    middleEnd = parts.length - 2;
  } else if (last === 'state_direct') {
    channel = 'state_direct';
    position = null;
    middleEnd = parts.length - 1;
  } else {
    return null;
  }
  const middle = parts.slice(2, middleEnd);
  // The entity key is the shortest suffix at a `:` boundary that parses; the filer id precedes it.
  for (let i = middle.length - 1; i >= 1; i -= 1) {
    const entity = middle.slice(i).join(':');
    if (isEntityKey(entity)) {
      const stateFilerId = middle.slice(0, i).join(':');
      return STATE_FILER_ID.test(stateFilerId)
        ? { form: 'state', state, cycle, stateFilerId, entityKey: entity, channel, position }
        : null;
    }
  }
  return null;
}

export function parseMoneyRowKey(key: string): MoneyRowKeyParts | null {
  if (key.length > KEY_MAX) {
    return null;
  }
  const parts = key.split(':');
  return parts[0] === 'fec' ? parseFederalRow(parts) : parseStateRow(parts);
}

// Person cycle -------------------------------------------------------------------------------

/** `<person key>|<scope>|<cycle>`. */
export function personCycleKey(p: { personKey: string; scope: string; cycle: number }): string {
  if (!isPersonKey(p.personKey)) {
    fail('a person key is non-empty with no control character');
  }
  if (!isMoneyScope(p.scope)) {
    fail('a money scope is federal, a state code or a local scope');
  }
  if (!isScopeCycle(p.scope, p.cycle)) {
    fail('the cycle does not fit the scope');
  }
  return done(`${p.personKey}|${p.scope}|${String(p.cycle)}`);
}

export function parsePersonCycleKey(
  key: string,
): { personKey: string; scope: string; cycle: number } | null {
  const split = key.length > KEY_MAX ? null : splitRight(key, 2);
  if (split === null) {
    return null;
  }
  const [scope = '', cycleText = ''] = split.tail;
  const cycle = parseYear(cycleText);
  return isPersonKey(split.head) &&
    isMoneyScope(scope) &&
    cycle !== null &&
    isScopeCycle(scope, cycle)
    ? { personKey: split.head, scope, cycle }
    : null;
}

// Comparison ---------------------------------------------------------------------------------

/** `<entity key>|<cycle>|<channel>|<campaign group>`. */
export function comparisonKey(p: {
  entityKey: string;
  cycle: number;
  channel: string;
  campaignGroup: string;
}): string {
  if (!isEntityKey(p.entityKey)) {
    fail('not an entity key');
  }
  if (!isFederalCycle(p.cycle)) {
    fail('a federal cycle is an even year from 1976 to 2100');
  }
  if (!oneOf(p.channel, CONTRIBUTION_CHANNELS) && !oneOf(p.channel, SPENDING_CHANNELS)) {
    fail('not a federal channel');
  }
  if (!CAMPAIGN_GROUP.test(p.campaignGroup)) {
    fail('not a campaign group');
  }
  return done(`${p.entityKey}|${String(p.cycle)}|${p.channel}|${p.campaignGroup}`);
}

export function parseComparisonKey(
  key: string,
): { entityKey: string; cycle: number; channel: string; campaignGroup: string } | null {
  const parts = key.split('|');
  if (key.length > KEY_MAX || parts.length !== 4) {
    return null;
  }
  const [entity = '', cycleText = '', channel = '', campaignGroup = ''] = parts;
  const cycle = parseYear(cycleText);
  return isEntityKey(entity) &&
    cycle !== null &&
    isFederalCycle(cycle) &&
    (oneOf(channel, CONTRIBUTION_CHANNELS) || oneOf(channel, SPENDING_CHANNELS)) &&
    CAMPAIGN_GROUP.test(campaignGroup)
    ? { entityKey: entity, cycle, channel, campaignGroup }
    : null;
}

// Label change -------------------------------------------------------------------------------

export type LabelSubjectType =
  'measure_label' | 'entity_topic_link' | 'entity_link' | 'entity_platform' | 'entity_display_name';
const SUBJECT_TYPES: readonly LabelSubjectType[] = [
  'measure_label',
  'entity_topic_link',
  'entity_link',
  'entity_platform',
  'entity_display_name',
];

/** `<subject type>|<subject key>|<YYYY-MM-DD>|<n>`, `n` counting from 1 per subject and day. */
export function labelChangeKey(p: {
  subjectType: LabelSubjectType;
  subjectKey: string;
  changedOn: string;
  n: number;
}): string {
  if (!oneOf(p.subjectType, SUBJECT_TYPES)) {
    fail('unknown subject type');
  }
  if (!isKeyText(p.subjectKey)) {
    fail('a subject key is non-empty with no control character');
  }
  if (!DATE.test(p.changedOn)) {
    fail('not a YYYY-MM-DD date');
  }
  if (!Number.isSafeInteger(p.n) || p.n < 1) {
    fail('n is an integer from 1');
  }
  return done(`${p.subjectType}|${p.subjectKey}|${p.changedOn}|${String(p.n)}`);
}

export function parseLabelChangeKey(key: string): {
  subjectType: LabelSubjectType;
  subjectKey: string;
  changedOn: string;
  n: number;
} | null {
  const bar = key.indexOf('|');
  const split = key.length > KEY_MAX || bar < 0 ? null : splitRight(key.slice(bar + 1), 2);
  if (split === null) {
    return null;
  }
  const subjectType = key.slice(0, bar);
  const [changedOn = '', nText = ''] = split.tail;
  const n = parsePositive(nText, Number.MAX_SAFE_INTEGER);
  return oneOf(subjectType, SUBJECT_TYPES) &&
    isKeyText(split.head) &&
    DATE.test(changedOn) &&
    n !== null
    ? { subjectType, subjectKey: split.head, changedOn, n }
    : null;
}

// Funding "none" target ----------------------------------------------------------------------

type NoneLine = 'ie_none' | 'no_committee_money';
const NONE_LINES: readonly NoneLine[] = ['ie_none', 'no_committee_money'];

/** `<person key>|<scope>|<cycle>|<line>`, the target key of a disputed Funding "none". */
export function fundingNoneTargetKey(p: {
  personKey: string;
  scope: string;
  cycle: number;
  line: NoneLine;
}): string {
  if (!oneOf(p.line, NONE_LINES)) {
    fail('unknown none line');
  }
  return done(`${personCycleKey(p)}|${p.line}`);
}

export function parseFundingNoneTargetKey(
  key: string,
): { personKey: string; scope: string; cycle: number; line: NoneLine } | null {
  const bar = key.lastIndexOf('|');
  if (key.length > KEY_MAX || bar < 0) {
    return null;
  }
  const line = key.slice(bar + 1);
  const cycleKey = parsePersonCycleKey(key.slice(0, bar));
  return cycleKey !== null && oneOf(line, NONE_LINES) ? { ...cycleKey, line } : null;
}

// Topic link, issue money list and topic line target -----------------------------------------

/** `<entity key>|<issue id>`. */
export function topicLinkKey(p: { entityKey: string; issueId: string }): string {
  if (!isEntityKey(p.entityKey)) {
    fail('not an entity key');
  }
  if (!SLUG.test(p.issueId)) {
    fail('not an issue id');
  }
  return done(`${p.entityKey}|${p.issueId}`);
}

export function parseTopicLinkKey(key: string): { entityKey: string; issueId: string } | null {
  const bar = key.indexOf('|');
  if (key.length > KEY_MAX || bar < 0) {
    return null;
  }
  const entityKey = key.slice(0, bar);
  const issueId = key.slice(bar + 1);
  return isEntityKey(entityKey) && SLUG.test(issueId) ? { entityKey, issueId } : null;
}

/** `<issue id>`: an issue's money list is keyed by the issue alone. */
export function issueMoneyListKey(issueId: string): string {
  return SLUG.test(issueId) ? done(issueId) : fail('not an issue id');
}

export function parseIssueMoneyListKey(key: string): { issueId: string } | null {
  return key.length <= KEY_MAX && SLUG.test(key) ? { issueId: key } : null;
}

/** `<person key>|<issue id>`, the target key of a disputed topic line. */
export function topicLineTargetKey(p: { personKey: string; issueId: string }): string {
  if (!isPersonKey(p.personKey)) {
    fail('not a person key');
  }
  if (!SLUG.test(p.issueId)) {
    fail('not an issue id');
  }
  return done(`${p.personKey}|${p.issueId}`);
}

export function parseTopicLineTargetKey(
  key: string,
): { personKey: string; issueId: string } | null {
  const split = key.length <= KEY_MAX ? splitRight(key, 1) : null;
  if (split === null) {
    return null;
  }
  const [issueId = ''] = split.tail;
  return isPersonKey(split.head) && SLUG.test(issueId) ? { personKey: split.head, issueId } : null;
}
