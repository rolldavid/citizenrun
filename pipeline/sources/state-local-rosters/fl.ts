// Florida's state-published directory of local officials is the Department of State's (its
// Division of Elections' lists of county and local officers). The Department's terms forbid
// copying or republishing material from any site it owns or controls, except for personal,
// non-commercial use, so no site of the Department gets an automated request (D-331 rule 6, the
// refusal recorded for dos.fl.gov and results.elections.myflorida.com). The reader therefore makes
// no request and reports the refusal; Florida's local holders come from the other sources until the
// Department gives written permission.
import type { DirectoryRead, DirectorySource } from './types.ts';

export const FL_DOS: DirectorySource = {
  key: 'fl-dos-officials',
  state: 'FL',
  name: 'Division of Elections officials lists',
  publisher: 'Florida Department of State',
  url: 'https://dos.fl.gov/elections/',
  hosts: ['dos.fl.gov', 'dos.elections.myflorida.com'],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'refuse',
    url: 'https://dos.fl.gov/',
    sentence:
      'No material from this site or any Web site owned, operated, licensed or controlled by THE STATE OF FLORIDA or DOS may be copied, reproduced, republished, uploaded, posted, transmitted, or distributed in any way, except that you may download the materials on any single computer for your personal, non-commercial use only',
    readOn: '2026-12-06',
  },
  fields: [],
  notes: "Not read: the Department's terms forbid republishing its material (D-331 rule 6).",
};

/** The Department's terms refuse automated use, so nothing is requested. */
export function readFloridaDos(): DirectoryRead {
  return { kind: 'terms_refused', directory: FL_DOS.key, sentence: FL_DOS.terms.sentence ?? '' };
}
