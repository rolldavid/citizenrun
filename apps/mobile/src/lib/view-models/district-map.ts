import type { DistrictRef, MapMeta, OfficeSummary } from '@citizenrun/shared';
import type { MapVectorSource } from '@/platform/map';

export type DistrictMapStyle = {
  styleUrl: string;
  styleUrlDark: string;
  sources: readonly MapVectorSource[];
};
export type DistrictMapModel = {
  /** The state it lies in, and the kind of seat it elects: where it is in its state. */
  state: string;
  officeTypeId: string;
  district: DistrictRef;
  outline: OfficeSummary['outline'];
  style: DistrictMapStyle | null;
  onOpen: (() => void) | null;
};

/**
 * The style of a page's own map of one place, with the source of the places' names. A tile version
 * that has that source has a base style without names of its own, so no place is named twice.
 */
export function districtMapStyle(meta: MapMeta | null): DistrictMapStyle | null {
  if (meta === null) return null;
  const styles = meta.baseStyles ?? meta.styles;
  return {
    styleUrl: `${styles.light}?v=${meta.tileVersion}`,
    styleUrlDark: `${styles.dark}?v=${meta.tileVersion}`,
    sources: meta.sources
      .filter((source) => source.layer === 'labels')
      .map(({ id, tiles, minzoom, maxzoom }) => ({ id, tiles: [tiles], minzoom, maxzoom })),
  };
}

export function districtMapModel(
  {
    slug,
    state,
    officeTypeId,
    district,
    outline,
  }: Pick<OfficeSummary, 'slug' | 'state' | 'officeTypeId' | 'district' | 'outline'>,
  meta: MapMeta | null,
  open: (slug: string) => void,
): DistrictMapModel {
  return {
    state,
    officeTypeId,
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
