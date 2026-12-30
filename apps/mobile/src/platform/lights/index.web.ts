import { radius } from '@citizenrun/shared';

import { area, line, point, ring, stem } from './shaders';
import type { LightMap, Lights, LightsData, LightsFrame } from './types';

/** A canvas is drawn at most this sharp: finer is not seen and costs the graphics chip. */
const SHARPEST = 2;
const RING_PARTS = 160;
/** The share of the points that stand for an office, and the few round home. */
const OFFICE_SHARE = 0.17;
const NEAR_POINTS = 46;
const NONE = 0.003;

type Program = {
  program: WebGLProgram;
  place: (name: string) => WebGLUniformLocation | null;
};
type Mesh = { buffer: WebGLBuffer; size: number; count: number };

/** The same number between 0 and 1 for a seed each time. */
function share(seed: number): number {
  const value = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function pairsOf(text: string): [number, number][] {
  return text.split(' ').map((pair) => {
    const [x, y] = pair.split(',').map(Number);
    return [x ?? 0, y ?? 0];
  });
}

/** Each piece of a line given as its first point and steps, moved by `by`. */
function piecesOf(lines: readonly string[], by: readonly [number, number]): number[] {
  const out: number[] = [];
  for (const text of lines) {
    let [x, y] = by;
    let last: [number, number] | null = null;
    for (const [byX, byY] of pairsOf(text)) {
      x += byX;
      y += byY;
      if (last !== null) out.push(last[0], last[1], x, y);
      last = [x, y];
    }
  }
  return out;
}

/** Every point as its place, a seed (over 1 round home) and its height, and the stem under each office. */
function pointsOf({ home, points }: LightsData): { points: number[]; stems: number[] } {
  const all: number[] = [];
  const stems: number[] = [];
  const add = (x: number, y: number, seed: number, height: number): void => {
    all.push(x, y, seed, height);
    if (height > 0) stems.push(x, y, 0, height, x, y, 1, height);
  };
  pairsOf(points).forEach(([x, y], index) => {
    const isOffice = share(index) < OFFICE_SHARE && Math.hypot(x - home[0], y - home[1]) > 26;
    add(x, y, share(index + 500), isOffice ? 0.35 + 0.65 * share(index + 9000) : 0);
  });
  for (let index = 0; index < NEAR_POINTS; index += 1) {
    const turn = share(index + 70) * 2 * Math.PI;
    const away = 30 + 105 * Math.sqrt(share(index + 170));
    add(
      home[0] + Math.cos(turn) * away,
      home[1] + Math.sin(turn) * away,
      2 + share(index),
      0.4 + 0.6 * share(index + 270),
    );
  }
  return { points: all, stems };
}

function build(
  gl: WebGLRenderingContext,
  { vertex, fragment }: { vertex: string; fragment: string },
): Program | null {
  const program = gl.createProgram();
  for (const [kind, text] of [
    [gl.VERTEX_SHADER, vertex],
    [gl.FRAGMENT_SHADER, fragment],
  ] as const) {
    const shader = gl.createShader(kind);
    if (shader === null) return null;
    gl.shaderSource(shader, text);
    gl.compileShader(shader);
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (gl.getProgramParameter(program, gl.LINK_STATUS) !== true) return null;
  const known = new Map<string, WebGLUniformLocation | null>();
  return {
    program,
    place: (name) => {
      const held = known.get(name);
      if (held !== undefined) return held;
      const found = gl.getUniformLocation(program, name);
      known.set(name, found);
      return found;
    },
  };
}

function meshOf(gl: WebGLRenderingContext, size: number, values: readonly number[]): Mesh {
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(values), gl.STATIC_DRAW);
  return { buffer, size, count: values.length / size };
}

function open(
  host: Parameters<Lights['open']>[0],
  data: LightsData,
  onLost: () => void,
): LightMap | null {
  const canvas = document.createElement('canvas');
  const gl = canvas.getContext('webgl', {
    alpha: true,
    antialias: true,
    premultipliedAlpha: true,
    powerPreference: 'low-power',
    failIfMajorPerformanceCaveat: true,
  });
  if (gl === null) return null;
  const programs = {
    point: build(gl, point),
    line: build(gl, line),
    stem: build(gl, stem),
    ring: build(gl, ring),
    area: build(gl, area),
  };
  const { point: points, line: lines, stem: stems, ring: rings, area: areas } = programs;
  if (points === null || lines === null || stems === null || rings === null || areas === null) {
    return null;
  }
  const made = pointsOf(data);
  const round: number[] = [];
  for (let part = 0; part <= RING_PARTS; part += 1) {
    const turn = (part / RING_PARTS) * 2 * Math.PI;
    const [x, y] = [Math.cos(turn), Math.sin(turn)];
    round.push(x, y, 0, x, y, 1);
  }
  const mesh = {
    points: meshOf(gl, 4, made.points),
    stems: meshOf(gl, 4, made.stems),
    states: meshOf(gl, 2, piecesOf(data.states, [0, 0])),
    near: meshOf(gl, 2, piecesOf(data.near, data.home)),
    district: meshOf(
      gl,
      2,
      data.district.flatMap(([x, y]) => [data.home[0] + x, data.home[1] + y]),
    ),
    ring: meshOf(gl, 3, round),
  };
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.enableVertexAttribArray(0);

  Object.assign(canvas.style, { position: 'absolute', inset: '0', width: '100%', height: '100%' });
  (host as unknown as HTMLElement).append(canvas);
  const lost = (event: Event): void => {
    event.preventDefault();
    onLost();
  };
  canvas.addEventListener('webglcontextlost', lost);

  let [width, height, dpr] = [0, 0, 1];
  const show = (
    { program, place }: Program,
    { buffer, size, count }: Mesh,
    how: number,
    f: LightsFrame,
    alpha = 1,
  ): void => {
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    const at = gl.getAttribLocation(program, 'a');
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, size, gl.FLOAT, false, 0, 0);
    gl.uniform4f(place('cam'), f.x, f.y, f.zoom, f.ay);
    gl.uniform4f(place('per'), f.tilt, f.far, f.ax, f.turn);
    gl.uniform2f(place('res'), width, height);
    gl.uniform2f(place('size'), width, height);
    gl.uniform4f(place('sky'), f.skyTop, f.skyBottom, radius.hero, 0);
    gl.uniform2f(place('home'), data.home[0], data.home[1]);
    gl.uniform1f(place('dpr'), dpr);
    gl.uniform4f(place('wave'), f.wave, 0, f.ping, f.pingLight);
    gl.uniform4f(place('look'), f.rise, f.dim, f.light, f.height);
    gl.uniform1f(place('unit'), f.unit);
    gl.uniform2f(place('veil'), f.veil, f.veilShare);
    gl.uniform2f(place('fog'), f.soft, f.fog);
    const { quiet } = f;
    gl.uniform4f(place('quiet'), quiet.x, quiet.y, quiet.halfWidth, quiet.halfHeight);
    gl.uniform3f(place('hush'), quiet.easeX, quiet.easeY, f.quietShare);
    gl.uniform3f(place('onSky'), ...f.onSky);
    gl.uniform3f(place('onPage'), ...f.onPage);
    gl.uniform1f(place('add'), f.isDark ? 1 : 0);
    gl.uniform1f(place('alpha'), alpha);
    gl.drawArrays(how, 0, count);
  };

  return {
    resize: (nextWidth, nextHeight) => {
      [width, height] = [nextWidth, nextHeight];
      dpr = Math.min(window.devicePixelRatio || 1, SHARPEST);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      gl.viewport(0, 0, canvas.width, canvas.height);
    },
    draw: (f) => {
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      if (f.light < NONE) return;
      if (f.lines > NONE) show(lines, mesh.states, gl.LINES, f, f.lines * f.light);
      if (f.near > NONE) {
        const all = f.near * f.light;
        show(lines, mesh.near, gl.LINES, f, all * 0.5);
        show(areas, mesh.district, gl.TRIANGLE_FAN, f, all * (f.isDark ? 0.3 : 0.14));
        show(areas, mesh.district, gl.LINE_LOOP, f, all * 0.95);
      }
      for (const { at, width: wide, light } of f.rings) {
        if (light < NONE || at <= 0) continue;
        gl.useProgram(rings.program);
        gl.uniform2f(rings.place('rad'), at, wide);
        show(rings, mesh.ring, gl.TRIANGLE_STRIP, f, light * f.light);
      }
      if (f.rise > NONE) show(stems, mesh.stems, gl.LINES, f, f.rise * 0.55 * f.light);
      show(points, mesh.points, gl.POINTS, f);
    },
    close: () => {
      canvas.removeEventListener('webglcontextlost', lost);
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      canvas.remove();
    },
  };
}

export const lights: Lights = { open };

export type * from './types';
