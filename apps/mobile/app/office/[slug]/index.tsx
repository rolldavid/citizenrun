import { useLocalSearchParams } from 'expo-router';

// Keep development fixtures outside the public office route.
import { OfficeScreen } from '@/features/office/screens/office-screen';

export default function OfficeRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  return <OfficeScreen slug={slug} />;
}
