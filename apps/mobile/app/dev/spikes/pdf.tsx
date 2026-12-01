import { useLocalSearchParams } from 'expo-router';

// The module itself, not the feature's index, so the route and its folder leave together.
import { PdfSpikeScreen } from '@/features/dev/spikes/pdf-spike-screen';

export default function PdfSpikeRoute() {
  const { manifest } = useLocalSearchParams<{ manifest?: string }>();
  return <PdfSpikeScreen manifestUrl={typeof manifest === 'string' ? manifest : null} />;
}
