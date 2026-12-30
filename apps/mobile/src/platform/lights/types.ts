import type { ViewInstance } from 'react-native';

type Pair = readonly [number, number];
type Ink = readonly [red: number, green: number, blue: number];

/** What the map is made of, in kilometres: points as `x,y` pairs, a line as its first point and the steps from it. */
export type LightsData = {
  home: Pair;
  points: string;
  states: readonly string[];
  /** Round home, from it. */
  near: readonly string[];
  district: readonly Pair[];
};

/** How the map is seen at one moment; lengths in points of the window unless said otherwise. */
export type LightsFrame = {
  /** The place, in kilometres, that stands at `ax`, `ay`, and the points for each kilometre there. */
  x: number;
  y: number;
  zoom: number;
  ax: number;
  ay: number;
  /** In radians. */
  tilt: number;
  turn: number;
  far: number;
  unit: number;
  /** From 0 to 1: all of it, the lines of the states, the places round home, and the points that are no office. */
  light: number;
  lines: number;
  near: number;
  dim: number;
  /** How far the offices stand up from the ground, and how high that is. */
  rise: number;
  height: number;
  /** Where the hero's ground ends and the last one begins. */
  skyTop: number;
  skyBottom: number;
  /** How far the first wave has come, in kilometres, and the wave of a notice with its strength. */
  wave: number;
  ping: number;
  pingLight: number;
  rings: readonly { at: number; width: number; light: number }[];
  /** Up to where the words need a quiet ground: from the left, or from the right where it is below 0. */
  veil: number;
  veilShare: number;
  soft: number;
  fog: number;
  /** In this box, by its middle and half its sides, there is no map; it comes back within `ease`. */
  quiet: {
    x: number;
    y: number;
    halfWidth: number;
    halfHeight: number;
    easeX: number;
    easeY: number;
  };
  /** From 0 to 1: how quiet it is there. */
  quietShare: number;
  isDark: boolean;
  onSky: Ink;
  onPage: Ink;
};

export interface LightMap {
  resize(width: number, height: number): void;
  draw(frame: LightsFrame): void;
  close(): void;
}

export interface Lights {
  /**
   * Draws a map of light in `host` until it is closed. Null where this device cannot, and `onLost` is
   * called when it stops being able to.
   */
  open(host: ViewInstance, data: LightsData, onLost: () => void): LightMap | null;
}
