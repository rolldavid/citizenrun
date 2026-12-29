import type { Enqueue } from '../queue/enqueue.ts';

/** Queues nothing, for a fixture that only needs what a function writes. */
export const noJobs: Enqueue = () => Promise.resolve(null);
