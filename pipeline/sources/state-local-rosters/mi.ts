// Michigan: the Department of State publishes no statewide directory of local officials. Its
// Bureau of Elections keeps the county, city and township clerks on file, but the public finds a
// clerk only through the Voter Information Center's lookup by a voter's address, a search form a
// reader may not fill with addresses; no list, export or report of clerks or other local officials
// is linked from the Department's election pages. The Department's host also answers an automated
// request with an Access Denied page. The reader therefore makes no request and reports that the
// directory is not there; Michigan's local holders come from the other sources (the bodies' own
// pages, Legistar, results). Should the Department publish a list, its reader goes here.
import type { DirectoryRead, DirectorySource } from './types.ts';

export const MI_SOS_ELECTIONS_PAGE = 'https://www.michigan.gov/sos/elections';

export const MI_SOS: DirectorySource = {
  key: 'mi-sos-local-officials',
  state: 'MI',
  name: 'Election officials (county, city and township clerks)',
  publisher: 'Michigan Department of State',
  url: MI_SOS_ELECTIONS_PAGE,
  hosts: ['www.michigan.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-14' },
  fields: [],
  notes:
    'Not read: the Department publishes no list of local officials (clerks are found by an address lookup only), and its host refuses automated requests.',
};

/** No directory is published, so nothing is requested. */
export function readMichiganSos(): DirectoryRead {
  return { kind: 'not_found', directory: MI_SOS.key, url: MI_SOS_ELECTIONS_PAGE };
}
