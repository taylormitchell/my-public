// The Ensō app icon: one brushed ring, open at the top right, on a 1024 canvas. The ring's inner edge is offset
// up and right of its outer edge, so the brush is heavy at the lower left and thin at the top.

export type Palette = { bg: [string, string]; ink: string };

export const LIGHT: Palette = { bg: ["#f8f2e7", "#e7dcc8"], ink: "#24211d" };
export const DARK: Palette = { bg: ["#2c2d31", "#0e0f11"], ink: "#efe6d8" };
export const TINTED: Palette = { bg: ["#2a2a2c", "#0c0c0d"], ink: "#f2f2f2" };

const OUTER = { x: 512, y: 512, r: 250 };
const GAP_DEGREES: [number, number] = [-70, -35];
// The ink's centre of mass sits 37 px left and 33 px below the canvas centre; a third of that nudge toward the gap
// balances the heavy lower-left stroke without making the circle itself look off-centre.
const OPTICAL = { x: 12, y: -12 };

function rayHit(c: { x: number; y: number; r: number }, deg: number) {
  const dx = Math.cos((deg * Math.PI) / 180);
  const dy = Math.sin((deg * Math.PI) / 180);
  const ox = OUTER.x - c.x;
  const oy = OUTER.y - c.y;
  const b = ox * dx + oy * dy;
  const t = -b + Math.sqrt(b * b - (ox * ox + oy * oy - c.r * c.r));
  return { x: OUTER.x + t * dx, y: OUTER.y + t * dy };
}

/** The ring as one filled path. `weight` 1 is the chosen art; small sizes thicken the brush by shrinking the inner edge. */
export function ensoPath(weight = 1): string {
  const inner = { x: 528, y: 500, r: 250 - (250 - 196) * weight };
  const f = (n: number) => n.toFixed(1);
  const [a, b] = GAP_DEGREES;
  const o1 = rayHit(OUTER, b);
  const o2 = rayHit(OUTER, a);
  const i2 = rayHit(inner, a);
  const i1 = rayHit(inner, b);
  return [
    `M${f(o1.x)} ${f(o1.y)}`,
    `A${OUTER.r} ${OUTER.r} 0 1 1 ${f(o2.x)} ${f(o2.y)}`,
    `L${f(i2.x)} ${f(i2.y)}`,
    `A${f(inner.r)} ${f(inner.r)} 0 1 0 ${f(i1.x)} ${f(i1.y)}`,
    "Z",
  ].join(" ");
}

const glyph = (fill: string, weight = 1, scale = 1) => {
  const t = 512 * (1 - scale);
  return `<path transform="translate(${t + OPTICAL.x * scale} ${t + OPTICAL.y * scale}) scale(${scale})" d="${ensoPath(weight)}" fill="${fill}"/>`;
};

/** The flat white glyph that Icon Composer recolours per appearance. */
export function glyphSvg(): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024">${glyph("#ffffff")}</svg>\n`;
}

/** A full icon: gradient paper and ink, with corner radius `rx` (0 for full bleed) and the glyph scaled by `scale`. */
export function iconSvg(p: Palette, { rx = 0, weight = 1, scale = 1 } = {}): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024" width="1024" height="1024"><defs><linearGradient id="bg" x1="0.15" y1="0" x2="0.85" y2="1"><stop offset="0" stop-color="${p.bg[0]}"/><stop offset="1" stop-color="${p.bg[1]}"/></linearGradient></defs><rect width="1024" height="1024" rx="${rx}" fill="url(#bg)"/>${glyph(p.ink, weight, scale)}</svg>\n`;
}

/** The browser favicon: light paper by default, dark paper when the system is dark, with a heavier brush for tab sizes. */
export function faviconSvg(): string {
  const stops = (p: Palette) => `--a:${p.bg[0]};--b:${p.bg[1]};--ink:${p.ink}`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><style>svg{${stops(LIGHT)}}@media (prefers-color-scheme:dark){svg{${stops(DARK)}}}.a{stop-color:var(--a)}.b{stop-color:var(--b)}.ink{fill:var(--ink)}</style><defs><linearGradient id="bg" x1="0.15" y1="0" x2="0.85" y2="1"><stop class="a" offset="0"/><stop class="b" offset="1"/></linearGradient></defs><rect width="1024" height="1024" rx="228" fill="url(#bg)"/><path class="ink" transform="translate(${OPTICAL.x} ${OPTICAL.y})" d="${ensoPath(1.5)}"/></svg>\n`;
}

const color = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return `srgb:${[(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => (c / 255).toFixed(5)).join(",")},1.00000`;
};

/** Icon Composer's icon.json: the paper is the background fill and the ink is one Liquid Glass layer. */
export function iconJson(): string {
  const doc = {
    "fill-specializations": [
      { value: { "linear-gradient": LIGHT.bg.map(color) } },
      { appearance: "dark", value: { "linear-gradient": DARK.bg.map(color) } },
    ],
    groups: [
      {
        name: "Enso",
        layers: [
          {
            name: "Ink",
            "image-name": "enso.svg",
            glass: true,
            "fill-specializations": [
              { value: { solid: color(LIGHT.ink) } },
              { appearance: "dark", value: { solid: color(DARK.ink) } },
              { appearance: "tinted", value: { solid: color(TINTED.ink) } },
            ],
          },
        ],
        shadow: { kind: "neutral", opacity: 0.4 },
        translucency: { enabled: false, value: 0.5 },
      },
    ],
    "supported-platforms": { squares: "shared" },
  };
  return JSON.stringify(doc, null, 2) + "\n";
}
