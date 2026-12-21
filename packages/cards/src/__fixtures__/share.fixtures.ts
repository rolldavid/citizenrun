import type { RunAgainstData } from '../model/run-against.ts';
import { RUN_AGAINST_FIXTURES } from './office.fixtures.ts';

// CARD-tests: the fixtures of the shared image. The office is the invented fixture office, and both
// hosts are on a reserved test domain.

/** One shared image: the office's data, and the link of its page. */
export type ShareFixture = { data: RunAgainstData; link: { host: string; path: string } };

/** The shared image: the office with its link too long to print, and with a link that just fits. */
export const SHARE_FIXTURES: Readonly<Record<'share' | 'shareShortLink', ShareFixture>> = {
  // A known office with a holder since 2019, no photo and no open seat. Its link is longer than a
  // shared image prints, so the image carries the caution line and the wordmark alone.
  share: {
    data: RUN_AGAINST_FIXTURES.known,
    link: { host: 'app.example.test', path: '/office/fixture-county-treasurer' },
  },
  // The same office under a link of exactly the most characters a shared image prints.
  shareShortLink: {
    data: RUN_AGAINST_FIXTURES.known,
    link: { host: 'x.test', path: '/office/abcdefgh' },
  },
};
