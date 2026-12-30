import { PERSON_CONTROLS } from '@citizenrun/shared';
import { expect, it } from 'vitest';

import { PERSON_TEST_IDS } from './person-test-ids';

// What was pressed on the page the server drew is carried out on the app's control of the same name.
it("the controls of the server's first view are the page's own", () => {
  const { share, follow, claim, part } = PERSON_TEST_IDS;
  expect(PERSON_CONTROLS).toEqual({ share, follow, claim, part, discuss: 'discuss' });
});
