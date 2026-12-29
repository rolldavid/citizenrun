import type { RecordSectionData } from '../view-models/record-section.types';
import { useStalled } from '../view-models/use-stalled';

/**
 * Whether the newest votes still hold back what stands under them. A request that never ends holds
 * nothing back for good.
 */
export function useVotesHoldBack(votes: RecordSectionData['votes']): boolean {
  const loading = votes?.status === 'loading';
  const { stalled } = useStalled(loading ? 'votes' : null);
  return loading && !stalled;
}
