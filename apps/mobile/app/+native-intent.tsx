import { rewriteSystemPath } from '@/lib/native-intent';
import { closeRunPlanSheet } from '@/lib/navigation';

// PM-auth: Apple's Android return reaches the router as a deep link; runs on cold and warm starts.
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  const target = rewriteSystemPath(path);
  closeRunPlanSheet(target);
  return target;
}
