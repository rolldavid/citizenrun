// Minnesota's state-published directory of local officials is the Secretary of State's (the county
// government listing of its Legislative Manual). The Secretary's Web Site Terms and Conditions of
// Use prohibit data scraping and data collection with or without automatic tools, so no site of the
// Secretary gets an automated request (D-331 rule 6, the refusal recorded for the Secretary's
// candidate filings). The reader therefore makes no request and reports the refusal; Minnesota's
// local holders come from the other sources until the Secretary grants an exemption.
import type { DirectoryRead, DirectorySource } from './types.ts';

export const MN_SOS: DirectorySource = {
  key: 'mn-sos-county-governments',
  state: 'MN',
  name: 'Legislative Manual: county governments',
  publisher: 'Minnesota Secretary of State',
  url: 'https://www.sos.mn.gov/media/2ffbxp13/county-govs-2025.pdf',
  hosts: ['www.sos.mn.gov', 'sos.mn.gov'],
  form: 'pdf',
  cadence: 'on_publication',
  terms: {
    decision: 'refuse',
    url: 'https://www.sos.mn.gov/about-the-office/about-the-office/web-site-terms-and-conditions-of-use/',
    sentence:
      'Data scraping and data collection by Users, either with or without the use of “bots” (automatic tools) is strictly prohibited',
    readOn: '2026-12-06',
  },
  fields: [],
  notes: "Not read: the Secretary's terms forbid automated data collection (D-331 rule 6).",
};

/** The Secretary's terms refuse automated collection, so nothing is requested. */
export function readMinnesotaSos(): DirectoryRead {
  return { kind: 'terms_refused', directory: MN_SOS.key, sentence: MN_SOS.terms.sentence ?? '' };
}
