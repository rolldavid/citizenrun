import type { PushWiringInput } from '@/lib/push-wiring';

/** The web has no push (D-173), so it neither wires it nor holds the code that would. */
export const usePushWiring: (input: PushWiringInput) => void = () => undefined;
