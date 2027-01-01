import { still } from './__fixtures__/sealed';
import type { StillYours } from './places.types';

// The question which of the other places are still theirs.

export const stillOne: StillYours = still.one;
export const stillFive: StillYours = still.five;
export const stillRemoving: StillYours = still.removing;
export const stillRemovingPasskey: StillYours = still.removingPasskey;
export const stillRemovingBusy: StillYours = still.removingBusy;
export const stillRemovingFailed: StillYours = still.removingFailed;
export const stillLeaving: StillYours = still.leaving;
export const stillOffline: StillYours = still.offline;
export const stillHourOver: StillYours = still.hourOver;
