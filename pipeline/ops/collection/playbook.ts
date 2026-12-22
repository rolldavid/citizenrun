// Discovery order and suggested retry intervals. Source permissions and evidence checks apply separately.
import { ohioCommitteeCounties } from '../../sources/state-local-rosters/oh-committee-counties.ts';
import { ohioBatch4Counties } from '../../sources/state-local-rosters/oh-committee-batch4.ts';
import type { Scope } from './learning.ts';
export type { Scope } from './learning.ts';

type Plan = { methods: string[]; refreshDays: number; rule: string };
const routes = new Map<string, Plan>();
function route(fields: string, sources: string, refreshDays: number, rule: string): void {
  for (const field of fields.split(' ')) {
    routes.set(field, { methods: sources.split(' '), refreshDays, rule });
  }
}

const roster = 'state-directory roster-page body-page';
const filing = 'filing-notice candidate-guide election-calendar';
const pay = 'pay-schedule salary-ordinance budget';
const authority = 'statute charter ordinance';
const canvass = 'certified-results canvass-report';
const holderFields = 'withHolder sourcedRoster nonResultHolder nearHolder recentSource';
route(holderFields, roster, 1, 'current-role');
route('headcountAgrees occupied', roster + ' seat-register', 1, 'distinct-current-seats');
route('nonPlaceholder sized', 'seat-register district-map charter', 30, 'verify-unit-capacity');
route('seatLabel', 'seat-register district-map roster-page', 7, 'explicit-seat');
route(
  'startDate termEnd',
  'service-register oath-record appointment-order roster-page',
  7,
  'dated-service',
);
route('priorLead', 'service-register archived-roster appointment-order', 30, 'same-seat-sequence');
route('termLength termLimit partisan', authority + ' candidate-guide', 30, 'applicable-rule');
route('holderAndPay', roster + ' ' + pay, 1, 'same-role-period');
route('paySignal citedPay unpaid', pay, 30, 'explicit-rate-period');
route('benefits', 'benefit-policy compensation-resolution budget', 30, 'office-eligible');
route('powers citedAuthority', authority, 30, 'quoted-authority');
route('issues', 'mandate statute charter', 30, 'office-remit');
route('holderPayIssuesPowers', roster + ' ' + pay + ' ' + authority, 1, 'same-office');
route('bodyPage contact', 'body-page state-directory roster-page', 7, 'official-channel');
route('website', 'official-profile roster-page body-page', 7, 'verified-person');
route('licensedPhoto', 'licensed-portrait official-profile', 30, 'explicit-license');
route('hours', 'office-hours body-page', 7, 'local-hours');
route('schedule meetings', 'meeting-calendar agenda minutes', 1, 'dated-body');
route('electorate', 'registration-report district-map', 30, 'same-electorate');
route('upcoming', 'election-calendar election-notice', 1, 'office-cycle');
route('track filingBasics nearBasics', filing + ' statute', 1, 'same-filing-route');
route('eligibility', 'statute charter candidate-guide', 30, 'office-qualifications');
route('filingDestination cutoffTime', filing, 1, 'explicit-filing-instructions');
route(
  'filingThreshold nearThreshold',
  filing + ' fee-schedule petition-form',
  1,
  'cited-threshold',
);
route('holderBasicsAndTarget', roster + ' ' + filing + ' ' + canvass, 1, 'same-office-cycle');
route('certifiedOutcome contestedMargin', canvass, 7, 'final-contest');
route('winnerLink', canvass + ' candidate-register', 7, 'candidate-identity');
route('primaryEvidence', 'primary-canvass certified-results', 7, 'primary-stage');
route('voteTarget nonEstimated', canvass + ' election-rule', 7, 'comparable-contest');
route('voteLinked yesNo', 'roll-call member-register minutes', 1, 'dated-member-vote');
route('issueLinked reviewedIssue', 'roll-call bill-version issue-review', 1, 'reviewed-version');
route('fundingCycle', 'finance-report committee-register candidate-register', 1, 'person-cycle');

export const strategyFields = [...routes.keys()];

const districts = new Set([
  'school-board',
  'community-college-board',
  'water-district-board',
  'fire-district-board',
  'hospital-district-board',
  'special-district-other',
  'soil-water-conservation-board',
  'public-power-board',
  'transit-board',
]);

type Path = readonly [sources: string, rule: string];
const municipal = new Set([
  'mayor',
  'city-council',
  'city-officer',
  'township-board',
  'township-officer',
]);
const county = new Set([
  'county-commission',
  'county-executive',
  'county-assessor',
  'county-clerk',
  'county-treasurer',
  'county-row-other',
  'district-attorney',
  'sheriff',
  'board-of-review',
]);
const courts = new Set(['trial-judge', 'state-appellate-judge', 'justice-of-the-peace']);
const boards = new Set([
  ...districts,
  'pension-board',
  'coop-board',
  'board-of-review',
  'county-commission',
  'township-board',
  'city-council',
]);
const inventory = new Set(['nonPlaceholder', 'sized', 'seatLabel']);
const combined = new Map([
  ['headcountAgrees', ' seat-register'],
  ['occupied', ' seat-register'],
  ['holderAndPay', ' ' + pay],
  ['holderPayIssuesPowers', ' ' + pay + ' ' + authority],
  ['holderBasicsAndTarget', ' ' + filing + ' ' + canvass],
]);
const service = new Set(['startDate', 'termEnd']);
const compensation = new Set(['paySignal', 'citedPay', 'unpaid']);
const outcomes = new Set([
  'primaryEvidence',
  'certifiedOutcome',
  'winnerLink',
  'contestedMargin',
  'voteTarget',
  'nonEstimated',
]);
const filingFields = new Set([
  'upcoming',
  'track',
  'filingBasics',
  'nearBasics',
  'filingDestination',
  'cutoffTime',
  'filingThreshold',
  'nearThreshold',
]);

// Selection and unit are separate checks. In particular a party meeting is
// not a missing public primary. See data/templates/<state>/party.yaml.
const meetings = new Set(['DE', 'GA', 'HI', 'KY', 'MS', 'NH', 'NM', 'NV', 'OK', 'SC', 'UT', 'WI']);
const ballot = new Set([
  'AL',
  'AZ',
  'CA',
  'DC',
  'FL',
  'IL',
  'IN',
  'MD',
  'MI',
  'MT',
  'NJ',
  'NY',
  'OH',
  'PA',
  'SD',
  'TN',
  'TX',
  'WA',
  'WV',
]);

function precinct({ state, district }: Scope): Path {
  if (!district?.startsWith('tiger:vtd:')) {
    return ['precinct-map unit-register', 'resolve-party-unit-first'];
  }
  switch (state) {
    // A historic voting district is a lookup key. Never derive current capacity from it.
    case 'SD':
      return [
        'party-rules ballot-caption precinct-map party-roster',
        'verify-delegate-or-committee',
      ];
    case 'MT':
      return [
        'precinct-map ballot-caption appointment-order party-roster',
        'verify-election-or-appointment',
      ];
    case 'AZ':
      return [
        'precinct-map allocation-table registration-report party-roster',
        'verify-party-registration-cutoff',
      ];
    case 'FL':
      return [
        'party-rules precinct-map allocation-table party-roster',
        'verify-county-district-option',
      ];
    case 'IN':
      return ['ballot-caption party-rules precinct-map party-roster', 'verify-party-primary-cycle'];
    case 'MI':
      return ['allocation-table precinct-map party-roster', 'verify-county-delegate-allocation'];
    case 'NJ':
      return ['party-rules unit-register election-map party-roster', 'verify-representation-unit'];
    case 'WA':
      return ['precinct-map scheduled-races party-roster', 'verify-boundary-and-term'];
    case 'PA':
      return district.startsWith('tiger:vtd:42101')
        ? ['division-map ballot-caption party-roster', 'verify-two-seat-division']
        : ['party-rules ballot-caption precinct-map party-roster', 'verify-local-seat-count'];
    case 'NY':
      return [
        'apportionment election-map party-rules party-roster',
        'verify-assembly-election-district',
      ];
    case 'OH':
      return [
        'county-directory party-rules precinct-map party-roster',
        'precinct-ward-or-township',
      ];
    case 'IL':
      return [
        'county-directory precinct-map appointment-order party-roster',
        'verify-unit-and-appointment',
      ];
    default:
      return ['party-rules precinct-map allocation-table party-roster', 'party-unit-cycle'];
  }
}

// The two directory readers (state-local-rosters/{tx,sc}-party) list serving
// county chairs only. SC also expands state committee members on this same unit.
function directoryChair({ state, unit, office, seats, district }: Scope): boolean {
  if (
    seats !== 1 ||
    !office?.startsWith(state.toLowerCase() + '-') ||
    district !== 'county_approx:' + unit
  )
    return false;
  return (
    (state === 'TX' &&
      /^party:TX:48\d{3}:democratic$/u.test(unit) &&
      office.endsWith('-democratic-party-county-chair')) ||
    (state === 'SC' &&
      /^party:SC:45\d{3}:democratic$/u.test(unit) &&
      office.endsWith('-democratic-party-chairman'))
  );
}

function ohioCommittee({ state, unit, office, district, seats }: Scope) {
  if (state !== 'OH' || seats !== 1 || !office || !district) return false;
  const [, fips, party] = /^party:OH:(39\d{3}):(democratic|republican)$/u.exec(unit) ?? [];
  if (!fips || !party || !district.startsWith('tiger:vtd:' + fips)) return false;
  const county = ohioCommitteeCounties.get(fips) ?? ohioBatch4Counties.get(fips);
  if (!county) return false;
  return office.startsWith(
    'oh-' +
      county.toLowerCase().replace(/\s+/gu, '-') +
      '-county-' +
      party +
      '-party-county-central-committee-member-precinct-',
  );
}

function party(scope: Scope, holder: boolean): Path | undefined {
  const { type, state, field } = scope;
  const isPrecinct = type === 'party-precinct-committee';
  const meeting = meetings.has(state);
  if (holder || inventory.has(field)) {
    if (isPrecinct && holder && ohioCommittee(scope))
      return [
        'state-directory precinct-map party-roster appointment-order',
        'verify-current-precinct-member',
      ];
    if (!isPrecinct && holder && directoryChair(scope))
      return ['state-directory party-roster organization-minutes', 'verify-single-chair'];
    if (meeting) {
      return holder
        ? [
            'roster-page party-roster organization-minutes party-rules',
            'verify-organizing-meeting-role',
          ]
        : ['party-rules unit-register organization-minutes', 'verify-committee-allocation'];
    }
    if (isPrecinct) {
      const [sources, rule] = precinct(scope);
      return holder && rule !== 'resolve-party-unit-first'
        ? [sources + ' roster-page', rule]
        : [sources, rule];
    }
    if (!holder)
      return [
        'party-rules ballot-caption allocation-table unit-register',
        'verify-committee-allocation',
      ];
    return ['roster-page party-roster election-office organization-minutes', 'verify-party-role'];
  }
  if (outcomes.has(field) || filingFields.has(field)) {
    if (meeting) return ['party-rules organization-minutes', 'verify-meeting-selection'];
    if (!ballot.has(state)) return ['party-rules election-office', 'verify-selection-method'];
    if (isPrecinct && !scope.district?.startsWith('tiger:vtd:')) return precinct(scope);
    if (outcomes.has(field)) {
      const extra =
        field === 'winnerLink'
          ? ' candidate-register'
          : field === 'voteTarget' || field === 'nonEstimated'
            ? ' election-rule'
            : '';
      return [
        'primary-canvass certified-results ballot-caption' + extra,
        'verify-party-and-ballot-unit',
      ];
    }
    if (field === 'upcoming')
      return ['election-calendar scheduled-races party-rules', 'verify-party-primary-cycle'];
    const threshold = field === 'filingThreshold' || field === 'nearThreshold';
    return [
      filing + (threshold ? ' fee-schedule petition-form' : '') + ' party-rules election-office',
      threshold ? 'cited-threshold' : 'verify-party-filing-route',
    ];
  }
  if (service.has(field) || field === 'priorLead')
    return [
      'organization-minutes appointment-order archived-roster party-rules',
      'verify-party-service-period',
    ];
  if (field === 'electorate')
    return ['registration-report party-rules election-map', 'verify-party-and-registration-date'];
  if (
    field === 'powers' ||
    field === 'citedAuthority' ||
    field === 'eligibility' ||
    field === 'termLength' ||
    field === 'termLimit' ||
    field === 'partisan'
  )
    return ['party-rules statute', 'verify-party-and-role-rule'];
  if (field === 'contact' || field === 'bodyPage')
    return ['body-page roster-page party-roster', 'official-channel'];
  return;
}

function current(scope: Scope): Path | undefined {
  if (
    scope.state === 'NY' &&
    scope.unit === 'census:194805' &&
    scope.type === 'city-council' &&
    scope.seats === 1 &&
    /^ward:3651000:district-(?:[1-9]|[1-4]\d|5[01])$/u.test(scope.district ?? '')
  )
    return ['state-directory district-map roster-page', 'verify-council-district'];
  const { state, type, office, seats } = scope;
  if (
    state === 'DC' &&
    type === 'city-council' &&
    (!office || office.includes('-advisory-neighborhood-commissioner-'))
  )
    return ['anc-profile ' + roster, 'require-commission-and-smd'];
  if (state === 'MN' && (type === 'township-board' || type === 'township-officer'))
    return ['county-directory township-minutes roster-page body-page', 'verify-township-term'];
  if (
    state === 'WI' &&
    (type === 'county-clerk' ||
      ((type === 'city-officer' || type === 'township-officer') &&
        (!office || office.endsWith('-clerk'))))
  )
    return ['clerk-directory ' + roster, 'verify-unit-and-clerk'];
  if (
    type === 'county-row-other' &&
    ((state === 'WI' && (!office || office.endsWith('-clerk-of-circuit-court'))) ||
      (state === 'IL' && office?.endsWith('-clerk-of-the-circuit-court')))
  )
    return ['court-directory ' + roster, 'verify-circuit-clerk'];
  if (courts.has(type))
    return ['court-directory roster-page body-page', 'verify-court-and-division'];
  if (type === 'coop-board' || type === 'pension-board')
    return ['roster-page body-page organization-minutes', 'verify-elected-board-seat'];
  if (districts.has(type) || type === 'school-superintendent') {
    // CO DOLA officials require an owner save. Try published board pages first.
    const sources =
      state === 'CO' ? 'roster-page body-page district-roster' : 'district-roster ' + roster;
    return [
      sources,
      type === 'school-superintendent' ? 'verify-superintendent-role' : 'verify-district-role',
    ];
  }
  if (county.has(type)) {
    if (
      (state === 'MO' && type !== 'county-executive' && type !== 'board-of-review') ||
      (state === 'SD' &&
        [
          'county-clerk',
          'county-treasurer',
          'county-row-other',
          'district-attorney',
          'sheriff',
        ].includes(type))
    )
      return ['official-manual ' + roster, 'exact-county-role'];
    if (
      state === 'TN' &&
      (type === 'county-assessor' || type === 'county-treasurer' || type === 'sheriff')
    )
      return [roster, 'verify-county-and-current-year'];
    if (boards.has(type))
      return ['roster-page body-page state-directory', 'verify-county-and-seat'];
    return [roster, 'exact-county-role'];
  }
  if (municipal.has(type)) {
    const sources =
      state === 'CA' || state === 'PA' || state === 'MD' ? roster : 'roster-page body-page';
    if (boards.has(type))
      return [sources, seats && seats > 1 ? 'distinct-current-seats' : 'verify-ward-or-at-large'];
    return [sources, type === 'mayor' ? 'verify-serving-mayor' : 'verify-municipal-title'];
  }
  return;
}

function other(scope: Scope): Path | undefined {
  const { type, field, state } = scope;
  const town = municipal.has(type);
  const board = boards.has(type);
  const court = courts.has(type);
  if (inventory.has(field)) {
    // VA schedules and NC forms describe seats, not incumbents.
    if (
      (state === 'VA' && (town || type === 'county-commission' || type === 'school-board')) ||
      (state === 'NC' && (type === 'city-council' || type === 'mayor'))
    )
      return ['state-directory district-map charter seat-register', 'verify-seat-and-cycle'];
    if (court)
      return ['court-directory district-map statute seat-register', 'verify-court-and-division'];
    if (board) {
      if (scope.district?.startsWith('parent_fallback:'))
        return ['district-map seat-register ballot-caption', 'verify-district-boundary'];
      if (town)
        return ['charter district-map seat-register roster-page', 'verify-ward-or-at-large'];
      return ['district-map seat-register roster-page', 'verify-seat-and-cycle'];
    }
  }
  if (service.has(field)) {
    if (court)
      return ['court-directory appointment-order service-register', 'dated-judicial-service'];
    if ((state === 'PA' || state === 'MD') && field === 'termEnd' && (town || county.has(type)))
      return ['state-directory roster-page service-register', 'verify-term-precision'];
    if (board) return ['roster-page minutes oath-record appointment-order', 'verify-seat-and-term'];
  }
  if (compensation.has(field)) {
    if (town)
      return [
        'salary-ordinance pay-schedule compensation-resolution budget',
        'explicit-rate-period',
      ];
    if (board)
      return [
        'pay-schedule compensation-resolution minutes budget',
        'verify-board-rate-and-period',
      ];
    if (court) return ['pay-schedule statute budget', 'verify-court-rate-and-period'];
  }
  if (
    field === 'powers' ||
    field === 'citedAuthority' ||
    field === 'termLength' ||
    field === 'termLimit'
  ) {
    if (town) return ['charter statute ordinance', 'verify-municipal-authority'];
    if (court) return ['statute election-rule', 'verify-court-jurisdiction'];
  }
  if (board && (field === 'voteLinked' || field === 'yesNo'))
    return ['minutes roll-call member-register', 'dated-member-vote'];
  if (
    court &&
    (field === 'upcoming' ||
      field === 'track' ||
      field === 'filingBasics' ||
      field === 'nearBasics')
  )
    return [
      'election-calendar candidate-guide filing-notice statute',
      'verify-retention-or-election',
    ];
  return;
}

// Cache only static source sequences, never offices, units or districts.
const sequences = new Map<string, string[]>();
function methods(sources: string): string[] {
  let list = sequences.get(sources);
  if (!list) {
    list = [...new Set(sources.split(' '))];
    sequences.set(sources, list);
  }
  return [...list];
}

export function playbook(scope: Scope): Plan {
  const plan = routes.get(scope.field);
  if (!plan) return { methods: ['scope-review'], refreshDays: 30, rule: 'unknown-field' };
  const holder = plan.methods[0] === 'state-directory';
  const partisan = scope.type === 'party-committee' || scope.type === 'party-precinct-committee';
  const match = partisan ? party(scope, holder) : holder ? current(scope) : other(scope);
  if (!match) return { ...plan, methods: [...plan.methods] };
  const [sources, rule] = match;
  // Preserve the remaining evidence requirements of a combined field.
  const extra = combined.get(scope.field);
  if (extra && rule !== 'resolve-party-unit-first') {
    const meeting =
      partisan && meetings.has(scope.state) && scope.field === 'holderBasicsAndTarget';
    return {
      methods: methods(sources + (meeting ? ' party-rules organization-minutes' : extra)),
      rule: meeting ? 'verify-meeting-selection' : plan.rule,
      refreshDays: plan.refreshDays,
    };
  }
  return { methods: methods(sources), refreshDays: plan.refreshDays, rule };
}
