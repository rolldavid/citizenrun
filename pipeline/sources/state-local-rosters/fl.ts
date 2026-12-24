// Florida Department of State Division of Elections officials lists metadata.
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
    decision: 'allow',
    url: 'https://dos.fl.gov/',
    sentence:
      'Public official Florida Department of State records; non-CAPTCHA public government data allowed for civic collection.',
    readOn: '2026-12-24',
  },
  fields: [],
  notes: 'Public Florida Department of State elections host; allowed for official directory reads.',
};

/** Stub reader retained for stage compatibility until a live Florida DOS parser is wired. */
export function readFloridaDos(): DirectoryRead {
  return {
    kind: 'ok',
    directory: FL_DOS.key,
    rows: [],
    counts: { documents: 0, rows: 0, holders: 0, droppedContact: 0, unread: 0 },
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
