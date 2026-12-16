// The offices the Texas courts fixtures ask about: one appellate office of each kind the courts
// part tells apart, stating only the keys the part reads. Not a fixture file; the fixtures import it.
import type { RulesFixture } from '../../../types.ts';

export type FixtureOfficeRef = RulesFixture['cases'][number]['office'];

function appellate(templateKey: string): FixtureOfficeRef {
  return {
    templateKey,
    officeTypeId: 'state-appellate-judge',
    jurisdictionKind: 'state',
    partisan: true,
    schedule: 'tx_state_general',
    trackSet: 'tx_court_partisan',
  };
}

/** A justice of the Supreme Court (an office elected statewide). */
export const SUPREME_COURT_JUSTICE = appellate('supreme-court-justice-place-2');
/** A judge of the Court of Criminal Appeals (an office elected statewide). */
export const CRIMINAL_APPEALS_JUDGE = appellate('court-of-criminal-appeals-judge-place-7');
/** A justice of a court of appeals whose district holds a county of more than 1.2 million. */
export const THIRD_COURT_JUSTICE = appellate('court-of-appeals-3-justice-place-2');
/** A justice of a court of appeals whose district holds no such county. */
export const EIGHTH_COURT_JUSTICE = appellate('court-of-appeals-8-justice-place-2');

/** Every appellate office the fixtures file cases for, by name. */
export const APPELLATE_OFFICES = {
  supremeCourt: SUPREME_COURT_JUSTICE,
  criminalAppeals: CRIMINAL_APPEALS_JUDGE,
  thirdCourt: THIRD_COURT_JUSTICE,
  eighthCourt: EIGHTH_COURT_JUSTICE,
} as const satisfies Record<string, FixtureOfficeRef>;
