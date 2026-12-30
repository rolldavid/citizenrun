import type { TFunction } from '@citizenrun/shared';
import * as words from '@citizenrun/shared/pages/person-parts';

import type { FactLine, RoleLine } from '@/lib/view-models/over-time.types';

import { PERSON_TEST_IDS } from './person-test-ids';

/** One line under the portrait: a kind of fact and its words, as a row of the page. */
export type AboutLine = words.AboutLine & { testID: string };

const asRow = (line: words.AboutLine): AboutLine => ({
  ...line,
  testID: `${PERSON_TEST_IDS.about}-${line.kind}`,
});

/** The roles inside a body as one line, where more is known of them than the line under the name says. */
export function presentAboutRoles(
  roles: readonly RoleLine[],
  t: TFunction,
  locale: string,
): AboutLine | null {
  const line = words.presentAboutRoles(roles, t, locale);
  return line === null ? null : asRow(line);
}

/** What is known of a person beside the office, one line for each kind. */
export function presentAbout(facts: readonly FactLine[], t: TFunction): AboutLine[] {
  return words.presentAbout(facts, t).map(asRow);
}
