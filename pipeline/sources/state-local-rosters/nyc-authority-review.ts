// Explicit review of one NYC map edition. Keys identify source observations,
// never a successor to an existing office or a claim of boundary continuity.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import { geomHash, multiPolygonToWkb, type Position } from '../../lib/wkb.ts';
import {
  MANHATTAN_BOE_2025,
  NYC_DCP_SHAPES,
  NYC_BOE_ED,
  NycDistrictInventorySchema,
  priorManhattanReports,
  readNycElectionFile,
} from './nyc-election-districts.ts';
import { reviewManhattan } from './ny-manhattan-review.ts';
const shapeHash = '4a76443092631fbab24a3d6faba62a616817b6900cc306de56bcc0cfae1c6eee';
const previousHash = '0bfce7348af73732b9cf8e43ac1f53f8cb85822c7e478e8e799e2d191a8e197c';
const coordinate = z.tuple([z.number().min(-74.3).max(-73.6), z.number().min(40.4).max(41)]);
const shape = z.strictObject({
  elect_dist: z.string().regex(/^\d{5}$/u),
  the_geom: z.strictObject({
    type: z.literal('MultiPolygon'),
    coordinates: z.array(z.array(z.array(coordinate).min(4)).min(1)).min(1),
  }),
});
type District = z.infer<(typeof NycDistrictInventorySchema.options)[0]>['districts'][number];
type Observation = Extract<
  Awaited<ReturnType<typeof reviewManhattan>>,
  { kind: 'review_only' }
>['observations'][number];
const key = (r: Pick<District, 'ad' | 'ed'>) => r.ad + r.ed;
// The pinned GeoJSON uses clockwise exteriors. WKB also requires ring
// closure. S01 topology and land checks are still required before any use.
function validRing(ring: readonly Position[], index: number) {
  let area = 0;
  let last = ring[0];
  if (!last) return false;
  for (const point of ring.slice(1)) {
    const [x, y] = point;
    if (x === last[0] && y === last[1]) return false;
    area += (last[0] - x) * (last[1] + y);
    last = point;
  }
  return index === 0 ? area < 0 : area > 0;
}
export function districtPolygons(raw: unknown, units: readonly District[]) {
  if (!Array.isArray(raw) || !raw.length) return null;
  const expected = new Set(units.filter((d) => d.on_map).map(key));
  if (expected.size !== raw.length || new Set(units.map(key)).size !== units.length) return null;
  const seen = new Set<string>();
  const polygons = new Map<
    string,
    { geom_hash: string; coords: z.infer<typeof shape>['the_geom']['coordinates'] }
  >();
  try {
    for (const entry of raw) {
      const { elect_dist: code, the_geom } = shape.parse(entry);
      if (!expected.delete(code)) return null;
      const coords = the_geom.coordinates;
      if (coords.some((poly) => !poly.every(validRing))) return null;
      const geom_hash = geomHash(multiPolygonToWkb(coords));
      if (seen.has(geom_hash)) return null;
      seen.add(geom_hash);
      polygons.set(code, { geom_hash, coords });
    }
    return polygons;
  } catch {
    return null;
  }
}

// Keep combined and missing-map rows separate. A public counter combination
// directs tabulation only. It never transfers the source's committee places.
export function compareManhattan(
  units: readonly District[],
  before: ReadonlyMap<string, string | null>,
  party: readonly Observation[],
) {
  const current = units.filter((u) => u.county === '36061');
  const codes = new Set(current.map(key));
  if (codes.size !== current.length) return null;
  const listings = new Map(party.map((r) => [key(r), r]));
  if (listings.size !== party.length || party.some((r) => !codes.has(key(r)))) return null;
  const rows = [];
  for (const unit of current) {
    const code = key(unit),
      listing = listings.get(code);
    const reason = unit.combined_into ? 'combined' : !unit.on_map ? 'off_map' : null;
    if (
      listing &&
      (listing.held !== reason ||
        listing.review_key !== (reason ? null : 'nyc:ed:2026-11-02:36061:' + code))
    )
      return null;
    const old = before.get(code);
    rows.push({
      ad: unit.ad,
      ed: unit.ed,
      on_map: unit.on_map,
      combined_into: unit.combined_into,
      prior_status: old === undefined ? 'absent' : old === null ? 'in_play' : 'combined',
      prior_combined_into: old ?? null,
      // No name, status text, implicit vacancies or floor-based allocations.
      listed: listing
        ? {
            part: listing.part,
            positions: listing.positions,
            vacancies: listing.vacancies,
            unambiguous: listing.unambiguous,
            withheld: listing.withheld,
          }
        : null,
      hold:
        reason ??
        (!listing
          ? 'missing_party_record'
          : old === undefined
            ? 'absent_in_2025'
            : old !== null
              ? 'combined_in_2025'
              : 'allocation_unverified'),
    });
  }
  return {
    rows,
    prior_only: [...before]
      .filter(([code]) => !codes.has(code))
      .map(([code, combined_into]) => ({ code, combined_into })),
  };
}

const review = { kind: 'review' } as const;
// The exact map should remain reviewable when the unrelated party host
// is unavailable. Only the separate committee comparison reads that host.
export async function readNycAuthorityMap(ctx: RunContext, inventory: unknown) {
  const checked = NycDistrictInventorySchema.safeParse(inventory);
  if (
    !checked.success ||
    checked.data.kind !== 'ok' ||
    ctx.today < '2026-12-20' ||
    ctx.today >= '2027-02-02' ||
    ctx.now.toISOString().slice(0, 10) !== ctx.today
  )
    return review;
  const d = checked.data;
  try {
    const bytes = await readNycElectionFile(ctx, NYC_DCP_SHAPES);
    if (typeof bytes === 'string') return { kind: bytes } as const;
    if (geomHash(bytes) !== shapeHash) return review;
    const geometry = districtPolygons(JSON.parse(bytes.toString('utf8')), d.districts);
    if (!geometry) return review;
    return {
      kind: 'review_only',
      as_of: ctx.today,
      election: d.election,
      map_revision: d.map_revision,
      boe_sha256: d.boe_sha256,
      dcp_codes_sha256: d.dcp_sha256,
      polygons_sha256: shapeHash,
      urls: { counters: NYC_BOE_ED, polygons: NYC_DCP_SHAPES },
      districts: d.districts.map((u) => ({
        ...u,
        observation: 'nyc:ed:' + d.map_revision + ':' + u.county + ':' + key(u),
        polygon: geometry.get(key(u)) ?? null,
      })),
    } as const;
  } catch {
    return { kind: 'unavailable' } as const;
  }
}

export async function reviewNycAuthority(ctx: RunContext, inventory: unknown) {
  const map = await readNycAuthorityMap(ctx, inventory);
  if (map.kind !== 'review_only') return map;
  try {
    const csv = await readNycElectionFile(ctx, MANHATTAN_BOE_2025);
    if (typeof csv === 'string') return { kind: csv } as const;
    if (geomHash(csv) !== previousHash) return review;
    const before = priorManhattanReports(csv);
    if (before?.size !== 894) return review;
    const party = await reviewManhattan(ctx, inventory);
    if (party.kind !== 'review_only') return party;
    const comparison = compareManhattan(map.districts, before, party.observations);
    if (!comparison) return review;
    return {
      ...map,
      manhattan: {
        unit: party.unit,
        organized: party.organized,
        urls: party.urls,
        layout_sha256: party.layout_sha256,
        prior_election: '2025-11-04',
        prior_url: MANHATTAN_BOE_2025,
        prior_sha256: previousHash,
        ...comparison,
      },
    } as const;
  } catch {
    return { kind: 'unavailable' } as const;
  }
}
