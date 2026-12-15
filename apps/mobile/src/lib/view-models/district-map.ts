import type { DistrictRef, MapMeta, OfficeSummary } from '@citizenrun/shared';
import type { MapVectorSource } from '@/platform/map';

export type DistrictMapStyle = {
  styleUrl: string;
  styleUrlDark: string;
  sources: readonly MapVectorSource[];
};
export type DistrictMapModel = {
  district: DistrictRef;
  outline: OfficeSummary['outline'];
  style: DistrictMapStyle | null;
  onOpen: (() => void) | null;
};

export function districtMapStyle(meta: MapMeta | null): DistrictMapStyle | null {
  return meta === null
    ? null
    : {
        styleUrl: `${meta.styles.light}?v=${meta.tileVersion}`,
        styleUrlDark: `${meta.styles.dark}?v=${meta.tileVersion}`,
        sources: meta.sources
          .filter((source) => source.layer === 'mask')
          .map(({ id, tiles, minzoom, maxzoom }) => ({ id, tiles: [tiles], minzoom, maxzoom })),
      };
}

export function districtMapModel(
  { slug, district, outline }: Pick<OfficeSummary, 'slug' | 'district' | 'outline'>,
  meta: MapMeta | null,
  open: (slug: string) => void,
): DistrictMapModel {
  return {
    district,
    outline,
    style: outline === null ? null : districtMapStyle(meta),
    onOpen:
      outline === null
        ? null
        : () => {
            open(slug);
          },
  };
}
