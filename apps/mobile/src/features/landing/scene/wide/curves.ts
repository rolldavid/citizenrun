import { motion } from '@citizenrun/shared';

export function clamp(value: number, least = 0, most = 1): number {
  return Math.min(most, Math.max(least, value));
}
export function between(from: number, to: number, share: number): number {
  return from + (to - from) * share;
}

export type Curve = (share: number) => number;

function bezier([x1, y1, x2, y2]: readonly [number, number, number, number]): Curve {
  const on = (first: number, second: number, t: number): number =>
    3 * (1 - t) * (1 - t) * t * first + 3 * (1 - t) * t * t * second + t * t * t;
  return (share) => {
    if (share <= 0 || share >= 1) return share <= 0 ? 0 : 1;
    let [low, high] = [0, 1];
    for (let halving = 0; halving < 20; halving += 1) {
      const middle = (low + high) / 2;
      if (on(x1, x2, middle) < share) low = middle;
      else high = middle;
    }
    return on(y1, y2, (low + high) / 2);
  };
}

export const straight: Curve = (share) => share;
export const out = bezier(motion.easing.out);
export const entrance = bezier(motion.easing.entrance);
export const drift = bezier(motion.easing.drift);
/** A spring that goes past its goal by a tenth, once. */
export const spring: Curve = (t) =>
  t <= 0
    ? 0
    : t >= 1
      ? 1
      : 1 - Math.exp(-6.2 * t) * (Math.cos(8 * t) + 0.775 * Math.sin(8 * t)) * (1 - t * t * t);

/** How far something that lasts from `from` to `to` has come at `now`. */
export function along(now: number, from: number, to: number, curve: Curve = out): number {
  return curve(clamp((now - from) / (to - from)));
}
