// Discovery order and suggested retry intervals. Source permissions and evidence checks apply separately.
export type Scope = {
  state: string;
  unit: string;
  district: string | null;
  type: string;
  field: string;
};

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

function precise(scope: Scope, holder: boolean): [string, string] | undefined {
  const { state, type, district, unit } = scope;
  if (type === 'party-precinct-committee') {
    if (!district?.startsWith('tiger:vtd:')) {
      return ['precinct-map unit-register', 'resolve-party-unit-first'];
    }
    switch (state) {
      // A historic voting district is a lookup key. Never derive current capacity from it.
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
        return [
          'ballot-caption party-rules precinct-map party-roster',
          'verify-party-primary-cycle',
        ];
      case 'MI':
        return ['allocation-table precinct-map party-roster', 'verify-county-delegate-allocation'];
      case 'NJ':
        return [
          'party-rules unit-register election-map party-roster',
          'verify-representation-unit',
        ];
      case 'WA':
        return ['precinct-map scheduled-races party-roster', 'verify-boundary-and-term'];
      case 'PA':
        return district.startsWith('tiger:vtd:42101')
          ? ['division-map ballot-caption party-roster', 'verify-two-seat-division']
          : ['party-rules ballot-caption precinct-map party-roster', 'verify-local-seat-count'];
      case 'NY':
        return ['apportionment election-map party-rules', 'verify-assembly-election-district'];
      case 'OH':
        return ['county-directory party-rules precinct-map', 'precinct-ward-or-township'];
      case 'IL':
        return ['county-directory precinct-map appointment-order', 'verify-unit-and-appointment'];
      default:
        return ['party-rules precinct-map allocation-table party-roster', 'party-unit-cycle'];
    }
  }
  if (!holder) return;
  if (type === 'party-committee') {
    if ((state === 'TX' || state === 'SC') && unit.endsWith(':democratic')) {
      return ['state-directory party-roster organization-minutes', 'verify-single-chair'];
    }
    return ['election-office organization-minutes', 'verify-party-role'];
  }
  if (state === 'DC' && type === 'city-council') {
    return ['anc-profile', 'require-commission-and-smd'];
  }
  if (
    state === 'MO' &&
    /^(county-(assessor|commission|clerk|treasurer|row-other)|district-attorney|sheriff)$/.test(
      type,
    )
  ) {
    return ['official-manual', 'exact-county-role'];
  }
  if (state === 'MN' && (type === 'township-board' || type === 'township-officer')) {
    return ['county-directory township-minutes roster-page body-page', 'verify-township-term'];
  }
  if (state === 'WI') {
    if (type === 'county-row-other') return ['court-directory', 'verify-circuit-clerk'];
    if (type === 'county-clerk' || type === 'city-officer' || type === 'township-officer') {
      return ['clerk-directory', 'verify-unit-and-clerk'];
    }
  }
  if (districts.has(type)) return ['district-roster', 'verify-district-role'];
  return;
}

export function playbook(scope: Scope): Plan {
  const plan = routes.get(scope.field);
  if (!plan) return { methods: ['scope-review'], refreshDays: 30, rule: 'unknown-field' };
  const holder = plan.methods[0] === 'state-directory';
  const inventory = ['nonPlaceholder', 'sized', 'seatLabel'].includes(scope.field);
  const match = holder || inventory ? precise(scope, holder) : undefined;
  if (!match) return { ...plan, methods: [...plan.methods] };
  const [sources, rule] = match;
  const fallback =
    scope.type.startsWith('party-') || rule === 'verify-township-term' ? [] : plan.methods;
  return { methods: [...sources.split(' '), ...fallback], refreshDays: plan.refreshDays, rule };
}
