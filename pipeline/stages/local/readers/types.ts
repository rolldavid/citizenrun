import type { BJurisdiction } from '@citizenrun/shared';
import type { RunContext } from '../../../lib/runner.ts';
import type { PaExportSession } from '../../../sources/state-local-rosters/pa.ts';
import type { DirectoryRead } from '../../../sources/state-local-rosters/types.ts';

/** A browser form session the process opens on first use (PIPE-browser), for the PA export. */
export type LocalBrowser = () => Promise<PaExportSession>;

/** A directory's key and its reader, through the fetcher. */
export type DirectoryReader = readonly [
  directory: string,
  read: (
    ctx: RunContext,
    browser: LocalBrowser | null,
    units?: readonly BJurisdiction[],
  ) => Promise<DirectoryRead>,
];
