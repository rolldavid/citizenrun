import { onPhone } from './on-phone';

/** Whether this version of the app can encrypt on this device. */
export const PRIVATE_CORE_RUNS_HERE: boolean = onPhone !== null;
