import { useState } from 'react';
import type { ComponentType, JSX } from 'react';
import type { OutlineInput } from '@citizenrun/shared';
import type { DistrictMapStyle } from '@/lib/view-models/district-map';
import { useTheme } from '@/ui/theme';
import { MiniMapStill } from './mini-map-still';
import type { MiniMapStillProps } from './mini-map-still';

type Status = 'loading' | 'ready' | 'unsupported' | 'error';
type Parts = {
  DistrictMap: ComponentType<{
    outline: OutlineInput;
    styleUrl: string;
    sources: DistrictMapStyle['sources'];
    testID: string;
    accessibilityLabel: string;
    onStateChange: (status: Status) => void;
  }>;
  DistrictMapCredit: ComponentType<{ testID: string }>;
};
type Props = MiniMapStillProps & { style: DistrictMapStyle | null; parts: Parts | null };

function LiveCard({
  parts,
  style,
  outline,
  creditRoom = null,
  ...card
}: MiniMapStillProps & {
  parts: Parts;
  style: DistrictMapStyle;
  outline: OutlineInput;
}): JSX.Element {
  const [status, setStatus] = useState<Status>('loading');
  const theme = useTheme();
  const failed = status === 'error' || status === 'unsupported';
  return (
    <MiniMapStill
      {...card}
      outline={outline}
      mapReady={status === 'ready'}
      map={
        failed ? null : (
          <parts.DistrictMap
            outline={outline}
            styleUrl={theme.name === 'dark' ? style.styleUrlDark : style.styleUrl}
            sources={style.sources}
            testID={`${card.testID}-map`}
            accessibilityLabel={card.mapAlt ?? card.placeName}
            onStateChange={setStatus}
          />
        )
      }
      credit={<parts.DistrictMapCredit testID={`${card.testID}-credit`} />}
      // A map that cannot be drawn has no credit to hold a place for.
      creditRoom={failed ? null : creditRoom}
    />
  );
}

// Unmount the live surface on blur. A different style or outline starts with a fresh still.
export function DistrictCard({ parts, style, ...card }: Props): JSX.Element {
  const theme = useTheme();
  if (!style || !parts || !card.outline) return <MiniMapStill {...card} />;
  const url = theme.name === 'dark' ? style.styleUrlDark : style.styleUrl;
  return (
    <LiveCard
      key={`${url}:${card.outline.svg}:${card.outline.bbox.join(',')}`}
      {...card}
      parts={parts}
      style={style}
      outline={card.outline}
    />
  );
}
