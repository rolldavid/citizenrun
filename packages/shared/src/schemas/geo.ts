import { z } from 'zod';
import {
  GEO_LABEL_MAX,
  GEO_QUERY_MAX,
  GEO_QUERY_MIN,
  GEO_SUGGESTIONS_MAX,
} from '../constants/geo.ts';
import { LocationStateSchema, ViewerDistrictSchema } from './me.ts';

/** One address or place suggestion (GeoSuggestion). */
export const GeoSuggestionSchema = z
  .object({
    /** What the user sees. */
    label: z.string().min(1).max(GEO_LABEL_MAX),
    /** Degrees, rounded to 6 decimals; zod refuses NaN and the infinities. */
    lat: z.number(),
    lng: z.number(),
    /** `exact` only for a street-address result (L-geo-provider). */
    precision: z.enum(['exact', 'approx']),
    kind: z.enum(['address', 'city', 'county', 'township', 'zip']),
  })
  .meta({ id: 'GeoSuggestion' });

export type GeoSuggestion = z.infer<typeof GeoSuggestionSchema>;

/** The answer of E-GEO-01: never paged, so `nextCursor` is always null. */
export const GeoSuggestionsPageSchema = z
  .object({
    items: z.array(GeoSuggestionSchema).max(GEO_SUGGESTIONS_MAX),
    nextCursor: z.null(),
    /** The credit the client shows beside the list (D-212); null for places and for an empty list. */
    attribution: z.enum(['geoapify', 'mapbox']).nullable(),
  })
  .meta({ id: 'GeoSuggestionsPage' });

export type GeoSuggestionsPage = z.infer<typeof GeoSuggestionsPageSchema>;

/** The body of E-GEO-01: the typed text travels only here (INV-40). */
export const SuggestPlacesBodySchema = z
  .object({
    q: z.string().trim().min(GEO_QUERY_MIN).max(GEO_QUERY_MAX),
    /** `address`: the location field; `place`: Explore's jump. */
    kind: z.enum(['address', 'place']),
  })
  .meta({ id: 'SuggestPlacesBody' });

export type SuggestPlacesBody = z.infer<typeof SuggestPlacesBodySchema>;

/** A five-digit ZIP code; it travels only in a request body (E-GEO-02, E-EXP-02, E-EXP-06). */
export const ZipCodeSchema = z.string().regex(/^[0-9]{5}$/);

/** The body of `POST /v1/geo/zip` (E-GEO-02). */
export const LookupZipBodySchema = z.object({ zip: ZipCodeSchema }).meta({ id: 'LookupZipBody' });

export type LookupZipBody = z.infer<typeof LookupZipBodySchema>;

/** The decimals of a position a client sends for the nearest ZIP code: about a kilometre. */
export const NEAR_POSITION_DECIMALS = 2;

/** The body of `POST /v1/geo/near`: a position rounded on the device; it travels only here. */
export const FindNearestZipBodySchema = z
  .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
  .meta({ id: 'FindNearestZipBody' });

export type FindNearestZipBody = z.infer<typeof FindNearestZipBodySchema>;

/** The ZIP code nearest to a position; null when none is near. */
export const NearestZipSchema = z.object({ zip: ZipCodeSchema.nullable() }).meta({
  id: 'NearestZip',
});

export type NearestZip = z.infer<typeof NearestZipSchema>;

/**
 * The districts at the centre of a ZIP code (E-GEO-02). A ZIP code can cross a district line, so
 * `precision` is always `approx` and the app says so. The code itself is not sent back.
 */
export const ZipPlaceSchema = z
  .object({
    state: z.string().regex(/^[A-Z]{2}$/),
    /** The city, township or county at the centre; null when none is known. */
    placeName: z.string().nullable(),
    districts: z.array(ViewerDistrictSchema),
    /** The extent of the districts, for the map's camera; null when none has a boundary. */
    bbox: LocationStateSchema.shape.bbox,
    officeCount: z.number().int().min(0),
    precision: z.literal('approx'),
  })
  .meta({ id: 'ZipPlace' });

export type ZipPlace = z.infer<typeof ZipPlaceSchema>;
