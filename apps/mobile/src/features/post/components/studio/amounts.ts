import { STUDIO_SCALE } from '@citizenrun/cards/slide';

import { CROP_MAX_ZOOM } from '@/ui/components/cropper-geometry';

// A size and a zoom as the place of a slider's thumb, 0 to 100. Each step of the slider multiplies
// by the same amount, so a step looks as large at one end as at the other.

const MOST = 100;

function toPlace(value: number, least: number, most: number): number {
  return Math.round((MOST * Math.log(value / least)) / Math.log(most / least));
}

function fromPlace(place: number, least: number, most: number): number {
  return least * (most / least) ** (place / MOST);
}

export function sizePlace(scale: number): number {
  return toPlace(Math.max(scale, STUDIO_SCALE.min), STUDIO_SCALE.min, STUDIO_SCALE.max);
}

export function sizeAt(place: number): number {
  return fromPlace(place, STUDIO_SCALE.min, STUDIO_SCALE.max);
}

export function zoomPlace(zoom: number): number {
  return toPlace(Math.max(zoom, 1), 1, CROP_MAX_ZOOM);
}

export function zoomAt(place: number): number {
  return fromPlace(place, 1, CROP_MAX_ZOOM);
}
