// Point to the workflow that collects the input. Individual adapters still determine coverage.
const lanes = new Map<string, string>();
function register(lane: string, methods: string): void {
  for (const method of methods.split(' ')) lanes.set(method, lane);
}

register(
  'pipeline-local',
  'state-directory district-roster anc-profile official-manual court-directory clerk-directory charter',
);
register('pipeline-base', 'pay-schedule registration-report district-map licensed-portrait');
register(
  'pipeline-crawl',
  'body-page roster-page filing-notice candidate-guide election-calendar election-notice fee-schedule petition-form salary-ordinance benefit-policy',
);
register('pipeline-crawl-daily', 'meeting-calendar agenda statute');
register('pipeline-results', 'contest-inventory certified-results canvass-report primary-canvass');
register('pipeline-filings', 'candidate-register');
register('pipeline-snapshots', 'scheduled-races');
register('pipeline-records', 'roll-call bill-version member-register minutes');
register('pipeline-money', 'finance-report committee-register');

export function routeFor(method: string): string {
  return lanes.get(method) ?? 'source-review';
}

// Only rotate a leading run of equivalent sources. Leave prerequisites and subsequent work in place.
const alternatives = [
  ['state-directory', 'roster-page', 'body-page'],
  ['candidate-guide', 'filing-notice'],
  ['statute', 'charter'],
  ['pay-schedule', 'salary-ordinance'],
];

export function rotateMethods(methods: readonly string[], flatEditions: number): string[] {
  const first = methods[0];
  if (!first || !Number.isSafeInteger(flatEditions) || flatEditions < 2) return [...methods];
  const family = alternatives.find((group) => group.includes(first));
  if (!family) return [...methods];
  let end = 1;
  while (end < methods.length && family.includes(methods[end] ?? '')) end++;
  const offset = Math.floor(flatEditions / 2) % end;
  return [...methods.slice(offset, end), ...methods.slice(0, offset), ...methods.slice(end)];
}
