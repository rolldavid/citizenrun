// The court offices Ohio's courts fixtures run the module on, as data/templates/oh/courts.yaml writes them.
import type { RulesFixture } from '../../../types.ts';

type FixtureOffice = RulesFixture['cases'][number]['office'];

/** A judge of the Tenth District Court of Appeals (Franklin County alone, R.C. 2501.01(J)). */
export const APPEALS_TENTH: FixtureOffice = {
  templateKey: 'tenth-district-court-of-appeals-judge',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: true,
  population: null,
  schedule: 'oh_judicial',
  trackSet: 'oh_court_appeals',
};

/** A justice of the Supreme Court, who files with the Secretary of State. */
export const SUPREME_COURT_JUSTICE: FixtureOffice = {
  templateKey: 'justice-of-the-supreme-court',
  officeTypeId: 'state-appellate-judge',
  jurisdictionKind: 'state',
  partisan: true,
  population: null,
  schedule: 'oh_judicial',
  trackSet: 'oh_judicial',
};

/** A judge of the Franklin County Court of Common Pleas, nominated at the party primaries. */
export const COMMON_PLEAS_FRANKLIN: FixtureOffice = {
  templateKey: 'common-pleas-judge-franklin',
  officeTypeId: 'trial-judge',
  jurisdictionKind: 'county',
  partisan: false,
  population: null,
  schedule: 'oh_judicial',
  trackSet: 'oh_judicial',
};
