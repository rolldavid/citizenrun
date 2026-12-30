import { OFFICE_CONTROLS } from '@citizenrun/shared';
import { expect, it } from 'vitest';

import { OFFICE_TEST_IDS } from './office-test-ids';

// What was pressed on the page the server drew is carried out on the app's control of the same name.
it("the controls of the server's first view are the page's own", () => {
  expect(Object.values(OFFICE_TEST_IDS)).toEqual(
    expect.arrayContaining(Object.values(OFFICE_CONTROLS).filter((id) => id !== 'discuss')),
  );
  expect(OFFICE_CONTROLS.discuss).toBe('discuss');
});
