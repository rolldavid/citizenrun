// Colorado's statewide results (`co-sos-results`): the Secretary of State's Clarity election sites
// listed in data/clarity-elections.yaml, resolved through the contest inventory (PIPE-results-state).
import { claritySource } from './clarity.ts';
import type { StateResultsSource } from './types.ts';

export const SOURCE_IDS = ['co-sos-results'] as const;

export const SOURCE: StateResultsSource = claritySource('CO', 'statewide');
