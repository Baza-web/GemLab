import type { Stone, StoneColour, StoneShape } from "../../lib/stone";

type Point = [x: number, y: number];

const CENTRE = 200;
const REACH = 190;
/** The stone's outline from above: how far from the middle at each angle,
 * as a point on a stone one unit long and one unit wide. */
function outline(shape: StoneShape, angle: number): Point {
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const power = shape === "cushion" ? 2.9 : shape === "square" ? 9 : 2;
  const k = Math.pow(Math.abs(c) ** power + Math.abs(s) ** power, -1 / power);
  if (shape === "marquise") return [c, s * Math.abs(s) ** 0.45];
  // The point is on the left, the round end on the right.
  if (shape === "pear") return [c, s * (c < 0 ? (1 + c) ** 0.4 : 1)];
  return [k * c, k * s];
}

function brilliant(shape: StoneShape, ratio: number): Point[][] {
  const step = Math.PI / 8;
  const at = (reach: number, angle: number): Point => {
    const [x, y] = outline(shape, angle);
    return [CENTRE + REACH * reach * x, CENTRE + REACH * ratio * reach * y];
  };
  const ring = (reach: number, turn: number) => Array.from({ length: 8 }, (_, i) => at(reach, step * (2 * i + turn)));
  const table = ring(0.5, 1);
  const star = ring(0.7, 2);
  const girdle = ring(1, 1);
  const between = ring(1, 2);
  const culet = ring(0.27, 2);
  return table.flatMap((corner, i) => {
    const next = (i + 1) % 8;
    const before = (i + 7) % 8;
    return [
      [corner, star[i], girdle[i], star[before]],
      [corner, table[next], star[i]],
      [star[i], girdle[i], between[i]],
      [star[i], between[i], girdle[next]],
      [corner, table[next], culet[i]],
      [table[next], culet[i], culet[next]],
      [culet[i], culet[next], [CENTRE, CENTRE] as Point],
    ];
  });
}

function stepCut(ratio: number): Point[][] {
  const octagon = (reach: number): Point[] => {
    const w = REACH * reach;
    const h = REACH * ratio * reach;
    const c = 52 * reach * ratio;
    return (
      [[-w + c, -h], [w - c, -h], [w, -h + c], [w, h - c], [w - c, h], [-w + c, h], [-w, h - c], [-w, -h + c]] as Point[]
    ).map(([x, y]) => [CENTRE + x, CENTRE + y]);
  };
  const steps = [1, 0.84, 0.69, 0.54].map(octagon);
  const facets = steps.slice(0, 3).flatMap((outer, j) =>
    outer.map((corner, i) => [corner, outer[(i + 1) % 8], steps[j + 1][(i + 1) % 8], steps[j + 1][i]]),
  );
  // Through the flat top you see the long keel at the bottom of the stone.
  const top = steps[3];
  const keel: Point[] = [[CENTRE - 48, CENTRE], [CENTRE + 48, CENTRE]];
  facets.push([top[7], top[0], keel[0]], [top[0], top[1], keel[1], keel[0]], [top[1], top[2], keel[1]]);
  facets.push([top[2], top[3], keel[1]], [top[3], top[4], keel[1]], [top[4], top[5], keel[0], keel[1]]);
  facets.push([top[5], top[6], keel[0]], [top[6], top[7], keel[0]]);
  return facets;
}

/** The same "random" for the same facet, so a page looks alike each time. */
function flicker(n: number): number {
  const x = Math.sin(n * 91.7) * 4375.5;
  return x - Math.floor(x);
}

function shade(facet: Point[], i: number, { hue, saturation, light }: StoneColour): string {
  const x = facet.reduce((sum, point) => sum + point[0], 0) / facet.length - CENTRE;
  const y = facet.reduce((sum, point) => sum + point[1], 0) / facet.length - CENTRE;
  // Lit from the upper left, more so towards the edge, with some facets
  // flashing, as in a real stone.
  const lit = Math.cos(Math.atan2(y, x) + 2.3) * 13 * (Math.hypot(x, y) / 200 + 0.3);
  const flash = flicker(i + 9) > 0.88 ? 20 : 0;
  const lightness = Math.max(light * 0.38, Math.min(92, light + lit + (flicker(i) - 0.5) * 28 + flash));
  return `hsl(${Math.round(hue + (flicker(i + 50) - 0.5) * 14)} ${saturation}% ${Math.round(lightness)}%)`;
}

const points = (facet: Point[]) => facet.map((point) => point.map((value) => value.toFixed(1)).join()).join(" ");

/** Shown when there is no stone to draw: the view through an empty loupe. It
 * must not look like any cut. */
function Loupe() {
  const marks = Array.from({ length: 72 }, (_, i) => {
    const angle = (i * Math.PI) / 36;
    const from = i % 6 === 0 ? 148 : 160;
    return `M${(CENTRE + from * Math.cos(angle)).toFixed(1)} ${(CENTRE + from * Math.sin(angle)).toFixed(1)}L${(CENTRE + 170 * Math.cos(angle)).toFixed(1)} ${(CENTRE + 170 * Math.sin(angle)).toFixed(1)}`;
  });
  return (
    <svg viewBox="0 0 400 400" aria-hidden="true" className="line">
      <circle cx={CENTRE} cy={CENTRE} r={190} />
      <circle cx={CENTRE} cy={CENTRE} r={170} />
      <path d={marks.join("")} />
    </svg>
  );
}

/** The stone as the certificate describes it, seen from above. `plain` draws
 * only its lines: for a certificate that is not valid, or when the colour is
 * not clear. */
export function StoneDrawing({ stone, plain }: { stone: Stone; plain: boolean }) {
  const { shape, dome, colour, ratio } = stone;
  if (!shape) return <Loupe />;

  // Cropped to the stone, so that words can follow right under it.
  const half = REACH * ratio + 4;
  const viewBox = `0 ${(CENTRE - half).toFixed(1)} 400 ${(2 * half).toFixed(1)}`;
  const filled = colour && !plain ? colour : null;

  if (dome) {
    const tone = (lightness: number) =>
      filled ? `hsl(${filled.hue} ${filled.saturation}% ${Math.max(6, Math.min(97, filled.light + lightness))}%)` : "none";
    return (
      <svg viewBox={viewBox} aria-hidden="true" className={filled ? undefined : "line"}>
        <defs>
          <radialGradient id="dome" cx="34%" cy="28%" r="80%">
            <stop offset="0" stopColor={tone(34)} />
            <stop offset="0.16" stopColor={tone(14)} />
            <stop offset="0.62" stopColor={tone(0)} />
            <stop offset="1" stopColor={tone(-24)} />
          </radialGradient>
        </defs>
        <ellipse cx={CENTRE} cy={CENTRE} rx={REACH} ry={REACH * ratio} fill={filled ? "url(#dome)" : "none"} />
      </svg>
    );
  }

  const facets = shape === "step" ? stepCut(ratio) : brilliant(shape, ratio);
  return (
    <svg viewBox={viewBox} aria-hidden="true" className={filled ? "facets" : "line"}>
      {facets.map((facet, i) => (
        <polygon key={i} points={points(facet)} fill={filled ? shade(facet, i, filled) : "none"} />
      ))}
    </svg>
  );
}
