// Render every profile card twice (light and dark) into profile/cards/ and write README.md.
// Usage: node profile/render.mjs
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import * as simpleIcons from 'simple-icons';
import subsetFont from 'subset-font';

const ROOT = new URL('./', import.meta.url);
const CARDS = new URL('cards/', ROOT);
const config = JSON.parse(await readFile(new URL('config.json', ROOT), 'utf8'));

// ---------------------------------------------------------------- data

let data;
let sample = false;
try {
  data = JSON.parse(await readFile(new URL('data/github.json', ROOT), 'utf8'));
} catch {
  data = sampleData();
  sample = true;
  console.log('render: no profile/data/github.json, using sample data (cards are labelled "Sample data")');
}

function sampleData() {
  const rand = rng(7);
  const today = new Date();
  const days = [];
  for (let i = 364; i >= 0; i--) {
    const d = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate() - i));
    const active = rand() < 0.55;
    const count = active ? 1 + Math.floor(rand() ** 2 * 14) : 0;
    days.push({ date: d.toISOString().slice(0, 10), count, level: count === 0 ? 0 : count < 3 ? 1 : count < 6 ? 2 : count < 10 ? 3 : 4 });
  }
  return {
    login: config.username,
    fetchedAt: today.toISOString(),
    commits: 420, pullRequests: 24, issues: 9, stars: 12, repos: 18, followers: 10,
    repositories: [
      { name: 'sample-a', stars: 0, languages: [{ name: 'Python', color: '#3572A5', size: 520 }, { name: 'TypeScript', color: '#3178c6', size: 300 }] },
      { name: 'sample-b', stars: 0, languages: [{ name: 'Go', color: '#00ADD8', size: 90 }, { name: 'Shell', color: '#89e051', size: 40 }, { name: 'CSS', color: '#663399', size: 50 }] },
    ],
    calendar: { total: days.reduce((s, d) => s + d.count, 0), days },
  };
}

// ---------------------------------------------------------------- small utils

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f = (v) => String(+(+v).toFixed(2));
const CHAR = 0.6; // JetBrains Mono advance width, in em
// The embedded Latin subset has no U+2192, but JetBrains Mono draws "->" as an arrow ligature.
const glyphs = (s) => String(s).replace(/→/g, '->');
const textWidth = (s, size, ls = 0) => [...glyphs(s)].length * (CHAR * size + ls);
const seedOf = (s) => createHash('sha1').update(String(s)).digest().readUInt32BE(0);
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const utc = (iso) => new Date(iso.slice(0, 10) + 'T00:00:00Z');
const fmtNum = (n) => n.toLocaleString('en-US');

// colour: hex <-> OKLab, for the face ramp and a few derived colours
const toLin = (c) => ((c /= 255) <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (v) => Math.round(255 * Math.min(1, Math.max(0, v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)));
function hexToLab(hex) {
  const n = parseInt(hex.slice(1), 16);
  const [r, g, b] = [n >> 16, (n >> 8) & 255, n & 255].map(toLin);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
function labToHex([L, a, b]) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s];
  return '#' + rgb.map((v) => toSrgb(v).toString(16).padStart(2, '0')).join('');
}
const mix = (a, b, t) => { const A = hexToLab(a), B = hexToLab(b); return labToHex(A.map((v, i) => v + (B[i] - v) * t)); };

function makeTheme(mode) {
  const t = config.theme[mode];
  const sq = t.squares;
  // ramp over the non-empty squares: 0 -> squares[1], 1 -> squares[4]
  const ramp = (u) => { const seg = Math.min(2, Math.floor(u * 3)); return mix(sq[1 + seg], sq[2 + seg], u * 3 - seg); };
  return {
    mode, ...t, sq,
    // 7 face shades, index 0 = darkest part of the photo. Flipped per mode so the face always reads as a positive image.
    face: Array.from({ length: 7 }, (_, i) => ramp(mode === 'dark' ? i / 6 : 1 - i / 6)),
    other: mix(t.muted, t.bg, mode === 'dark' ? 0.45 : 0.3),
    flash: mode === 'dark' ? '#ffffff' : sq[3],
    sheen: mode === 'dark' ? 'rgba(255,255,255,.55)' : 'rgba(255,255,255,.75)',
  };
}
const THEMES = { light: makeTheme('light'), dark: makeTheme('dark') };

// ---------------------------------------------------------------- fonts (JetBrains Mono, subset per card)

const FONT_FILES = new URL('../node_modules/@fontsource/jetbrains-mono/files/', ROOT);
const FONTS = {
  400: await readFile(new URL('jetbrains-mono-latin-400-normal.woff2', FONT_FILES)),
  700: await readFile(new URL('jetbrains-mono-latin-700-normal.woff2', FONT_FILES)),
};
async function fontFaces(usage) {
  let css = '';
  for (const weight of [400, 700]) {
    const chars = [...usage[weight]].join('');
    if (!chars) continue;
    const woff2 = await subsetFont(FONTS[weight], chars, { targetFormat: 'woff2' });
    css += `@font-face{font-family:JBM;font-weight:${weight};src:url(data:font/woff2;base64,${woff2.toString('base64')}) format('woff2')}`;
  }
  return css;
}

// ---------------------------------------------------------------- icons

const ICONS = new Map();
for (const icon of Object.values(simpleIcons)) {
  if (!icon || typeof icon !== 'object' || !icon.path) continue;
  ICONS.set(icon.slug, icon);
  ICONS.set(icon.title.toLowerCase(), icon);
}
// Drawn here because simple-icons does not ship them (trademark removals) or a generic glyph reads better.
const CUSTOM_ICONS = {
  java: (c) => `<g fill="none" stroke="${c}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M5 10.5h11v3.5a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5z"/><path d="M16 11.6h1.3a2.4 2.4 0 0 1 0 4.8h-1.8"/><path d="M4 21.6h14"/><path d="M9 2.6c-1.3 1.5 1 2.5-.2 4.4M12.6 2.6c-1.3 1.5 1 2.5-.2 4.4"/></g>`,
  aws: (c, card) => `${card.text(12, 12.2, 'aws', { size: 9.4, weight: 700, fill: c, anchor: 'middle' })}<g fill="none" stroke="${c}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.4 16.3c5 3 11.8 3.1 16.8.1"/><path d="M17.4 14.7l3.1 1.6-1.5 3"/></g>`,
  linkedin: (c, card) => `<rect x="2" y="2" width="20" height="20" rx="4.5" fill="${c}"/><g fill="${card.th.bg}"><circle cx="7.5" cy="7.4" r="1.65"/><rect x="6.1" y="9.7" width="2.8" height="8.4"/><path d="M10.9 9.7h2.7v1.2c.5-.8 1.5-1.4 2.8-1.4 2.2 0 3.1 1.4 3.1 3.7v4.9h-2.8v-4.5c0-1.1-.3-1.8-1.3-1.8s-1.7.8-1.7 1.9v4.4h-2.8z"/></g>`,
  email: (c) => `<g fill="none" stroke="${c}" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><rect x="2.5" y="5" width="19" height="14" rx="2.6"/><path d="M3.6 6.6l8.4 6.5 8.4-6.5"/></g>`,
};
function icon(card, name, x, y, size, color) {
  const key = name.toLowerCase();
  let inner;
  if (CUSTOM_ICONS[key]) inner = CUSTOM_ICONS[key](color, card);
  else if (ICONS.has(key)) inner = `<path d="${ICONS.get(key).path}" fill="${color}"/>`;
  else { // letter tile fallback for anything unknown
    inner = `<rect x="1.5" y="1.5" width="21" height="21" rx="5" fill="none" stroke="${color}" stroke-width="1.8"/>${card.text(12, 15.6, name.slice(0, 2), { size: 10, weight: 700, fill: color, anchor: 'middle' })}`;
  }
  return `<g transform="translate(${f(x)} ${f(y)}) scale(${f(size / 24)})">${inner}</g>`;
}

// ---------------------------------------------------------------- card builder

class Card {
  constructor({ id, mode, w, h, T = 12, title, desc }) {
    Object.assign(this, { id, mode, w, h, T, title, desc });
    this.th = THEMES[mode];
    this.parts = [];
    this.defs = [];
    this.css = [];
    this.keyframes = new Map();
    this.chars = { 400: new Set(), 700: new Set() };
  }
  add(...s) { this.parts.push(...s); }
  text(x, y, str, { size = 20, weight = 400, fill = this.th.text, anchor, ls, cls } = {}) {
    str = glyphs(str);
    for (const ch of str) this.chars[weight].add(ch);
    let a = `x="${f(x)}" y="${f(y)}" font-size="${size}"`;
    if (weight !== 400) a += ` font-weight="${weight}"`;
    a += ` fill="${fill}"`;
    if (anchor) a += ` text-anchor="${anchor}"`;
    if (ls) a += ` letter-spacing="${ls}"`;
    if (cls) a += ` class="${cls}"`;
    return `<text ${a}>${esc(str)}</text>`;
  }
  // A CSS animation from [seconds, css] frames on this card's loop. Identical frame lists share one class.
  frames(list, { origin = '50% 50%', ease = 'cubic-bezier(.2,.8,.25,1)' } = {}) {
    const body = list.map(([t, css]) => `${f(Math.min(100, Math.max(0, (t / this.T) * 100)))}%{${css}}`).join('');
    const key = body + origin + ease;
    let name = this.keyframes.get(key);
    if (!name) {
      name = 'k' + this.keyframes.size.toString(36);
      this.keyframes.set(key, name);
      this.css.push(`@keyframes ${name}{${body}}.${name}{animation:${name} ${this.T}s ${ease} infinite;transform-box:fill-box;transform-origin:${origin}}`);
    }
    return name;
  }
  // Build at `s` seconds, hold, clear near the end of the loop. The element's own attributes are the finished state.
  reveal(s, { from = 'opacity:0;transform:scale(.3)', to = 'opacity:1;transform:none', d = 0.45, origin, ease } = {}) {
    s = Math.round(s / 0.02) * 0.02;
    const c = this.T - 1.3 + s * 0.08;
    return this.frames([[0, from], [s, from], [s + d, to], [c, to], [c + 0.35, 'opacity:0'], [this.T, 'opacity:0']], { origin, ease });
  }
  fadeIn(s, dx = -12, d = 0.5) { return this.reveal(s, { from: `opacity:0;transform:translateX(${dx}px)`, d }); }
  fadeUp(s, d = 0.5) { return this.reveal(s, { from: 'opacity:0;transform:translateY(10px)', d }); }

  frame() {
    const { w, h, th } = this;
    return `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="16" fill="${th.bg}" stroke="${th.border}" stroke-width="2"/>`;
  }
  // Section label: a lit square, the title, and a muted note (or the "Sample data" pill) on the right.
  label(x, y, title, note, { usesData = false, right = this.w - x } = {}) {
    const { th } = this;
    this.add(`<rect x="${x}" y="${y - 14}" width="14" height="14" rx="3.5" fill="${th.sq[4]}" class="${this.reveal(0.05)}"/>`);
    this.add(this.text(x + 26, y, title.toUpperCase(), { size: 18, weight: 700, ls: 2.2, cls: this.fadeIn(0.15) }));
    if (usesData && sample) {
      const pw = textWidth('Sample data', 15) + 22;
      this.add(`<g class="${this.fadeIn(0.25, 12)}"><rect x="${f(right - pw)}" y="${y - 20}" width="${f(pw)}" height="27" rx="13.5" fill="none" stroke="${th.accent}" stroke-width="1.5"/>${this.text(right - pw / 2, y - 1.5, 'Sample data', { size: 15, fill: th.accent, anchor: 'middle' })}</g>`);
    } else if (note) {
      this.add(this.text(right, y, note, { size: 16, fill: th.muted, anchor: 'end', cls: this.fadeIn(0.25, 12) }));
    }
  }
  async svg() {
    const style =
      (await fontFaces(this.chars)) +
      'text{font-family:JBM,ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}' +
      this.css.join('') +
      '@media (prefers-reduced-motion:reduce){*{animation:none!important}}';
    return (
      `<svg xmlns="http://www.w3.org/2000/svg" width="${this.w}" height="${this.h}" viewBox="0 0 ${this.w} ${this.h}" role="img" aria-labelledby="title desc">` +
      `<title id="title">${esc(this.title)}</title><desc id="desc">${esc(this.desc)}</desc>` +
      `<style>${style}</style>` +
      (this.defs.length ? `<defs>${this.defs.join('')}</defs>` : '') +
      this.frame() + this.parts.join('') + '</svg>\n'
    );
  }
}

// ---------------------------------------------------------------- photo -> 40x40 squares

// The photo has a dark navy gradient background and near-black hair, so a brightness threshold cannot separate
// them. Instead: fit a smooth background model from the border, mark pixels far from it (and not navy-ish) as the
// person, keep the largest blob, fill its holes, then shade each cell by luminance inside the mask.
async function photoCells() {
  const { file, crop, grid: N } = config.photo;
  const { data: px, info } = await sharp(fileURLToPath(new URL(file, ROOT))).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  const at = (x, y) => { const i = (y * W + x) * 3; return [px[i], px[i + 1], px[i + 2]]; };
  const luma = ([r, g, b]) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

  const feats = (x, y) => { const u = x / W - 0.5, v = y / H - 0.5; return [1, u, v, u * u, v * v, u * v]; };
  const fit = (samples) => {
    const A = Array.from({ length: 6 }, () => new Array(6).fill(0));
    const B = [0, 1, 2].map(() => new Array(6).fill(0));
    for (const [x, y, c] of samples) {
      const fe = feats(x, y);
      for (let i = 0; i < 6; i++) { for (let j = 0; j < 6; j++) A[i][j] += fe[i] * fe[j]; for (let k = 0; k < 3; k++) B[k][i] += fe[i] * c[k]; }
    }
    return B.map((b) => solve(A.map((r) => [...r]), [...b]));
  };
  const band = Math.round(W * 0.03);
  let samples = [];
  for (let y = 0; y < H; y += 6) for (let x = 0; x < W; x += 6) if (x < band || y < band || x >= W - band) samples.push([x, y, at(x, y)]);
  let model = fit(samples);
  const bgDist = (x, y) => { const fe = feats(x, y), c = at(x, y); return Math.hypot(...model.map((m, k) => c[k] - m.reduce((s, v, i) => s + v * fe[i], 0))); };
  for (let it = 0; it < 3; it++) {
    samples = [];
    for (let y = 0; y < H; y += 6) for (let x = 0; x < W; x += 6) if (bgDist(x, y) < 14) samples.push([x, y, at(x, y)]);
    model = fit(samples);
  }
  const mask = new Uint8Array(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const c = at(x, y);
    const navy = c[2] - c[0] > 22 && luma(c) < 100; // the background glow behind the head
    mask[y * W + x] = bgDist(x, y) > 26 && !navy ? 1 : 0;
  }
  keepLargestAndFill(mask, W, H);

  const S = crop.size, x0 = Math.round(crop.centerX - S / 2), cs = S / N;
  const cells = [];
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
    let n = 0; const vals = [];
    for (let y = Math.floor(crop.top + r * cs); y < Math.floor(crop.top + (r + 1) * cs); y++) {
      for (let x = Math.floor(x0 + c * cs); x < Math.floor(x0 + (c + 1) * cs); x++) { n++; if (mask[y * W + x]) vals.push(luma(at(x, y))); }
    }
    vals.sort((a, b) => a - b);
    const mean = vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0;
    const p25 = vals.length ? vals[Math.floor(vals.length * 0.25)] : 0;
    cells.push({ r, c, on: vals.length / n >= 0.5, L: (mean + p25) / 2 }); // lean dark so eyes and brows survive
  }
  // local contrast so features read at 40x40
  const base = cells.map((q) => q.L);
  for (const q of cells) {
    if (!q.on) continue;
    let s = 0, m = 0;
    for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
      const rr = q.r + dr, cc = q.c + dc;
      if (rr < 0 || cc < 0 || rr >= N || cc >= N || !cells[rr * N + cc].on) continue;
      s += base[rr * N + cc]; m++;
    }
    q.L = base[q.r * N + q.c] + (base[q.r * N + q.c] - s / m);
  }
  const on = cells.filter((q) => q.on).map((q) => q.L).sort((a, b) => a - b);
  const lo = on[Math.floor(on.length * 0.02)], hi = on[Math.floor(on.length * 0.98)];
  for (const q of cells) if (q.on) q.shade = Math.max(0, Math.min(6, Math.round(6 * Math.max(0, Math.min(1, (q.L - lo) / (hi - lo))) ** 1.3)));
  return cells;
}
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]]; [b[i], b[p]] = [b[p], b[i]];
    for (let r = i + 1; r < n; r++) { const k = A[r][i] / A[i][i]; for (let c = i; c < n; c++) A[r][c] -= k * A[i][c]; b[r] -= k * b[i]; }
  }
  const x = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c]; x[i] = s / A[i][i]; }
  return x;
}
function keepLargestAndFill(mask, W, H) {
  const label = (val) => {
    const lab = new Int32Array(W * H).fill(-1), sizes = [], stack = [];
    for (let s = 0; s < W * H; s++) {
      if (mask[s] !== val || lab[s] >= 0) continue;
      const id = sizes.length; let n = 0; lab[s] = id; stack.push(s);
      while (stack.length) {
        const p = stack.pop(); n++;
        const x = p % W, y = (p - x) / W;
        for (const q of [x > 0 ? p - 1 : -1, x < W - 1 ? p + 1 : -1, y > 0 ? p - W : -1, y < H - 1 ? p + W : -1]) {
          if (q >= 0 && mask[q] === val && lab[q] < 0) { lab[q] = id; stack.push(q); }
        }
      }
      sizes.push(n);
    }
    return { lab, sizes };
  };
  let { lab, sizes } = label(1);
  const biggest = sizes.indexOf(Math.max(...sizes));
  for (let i = 0; i < W * H; i++) mask[i] = lab[i] === biggest ? 1 : 0;
  ({ lab } = label(0));
  const outside = new Set();
  for (let x = 0; x < W; x++) { outside.add(lab[x]); outside.add(lab[(H - 1) * W + x]); }
  for (let y = 0; y < H; y++) { outside.add(lab[y * W]); outside.add(lab[y * W + W - 1]); }
  for (let i = 0; i < W * H; i++) if (mask[i] === 0 && !outside.has(lab[i])) mask[i] = 1;
}

// ---------------------------------------------------------------- 5x7 pixel font for the name

const GLYPHS = {
  A: '.###.|#...#|#...#|#####|#...#|#...#|#...#', B: '####.|#...#|#...#|####.|#...#|#...#|####.', C: '.####|#....|#....|#....|#....|#....|.####',
  D: '####.|#...#|#...#|#...#|#...#|#...#|####.', E: '#####|#....|#....|####.|#....|#....|#####', F: '#####|#....|#....|####.|#....|#....|#....',
  G: '.####|#....|#....|#.###|#...#|#...#|.###.', H: '#...#|#...#|#...#|#####|#...#|#...#|#...#', I: '#####|..#..|..#..|..#..|..#..|..#..|#####',
  J: '..###|...#.|...#.|...#.|#..#.|#..#.|.##..', K: '#...#|#..#.|#.#..|##...|#.#..|#..#.|#...#', L: '#....|#....|#....|#....|#....|#....|#####',
  M: '#...#|##.##|#.#.#|#.#.#|#...#|#...#|#...#', N: '#...#|##..#|#.#.#|#..##|#...#|#...#|#...#', O: '.###.|#...#|#...#|#...#|#...#|#...#|.###.',
  P: '####.|#...#|#...#|####.|#....|#....|#....', Q: '.###.|#...#|#...#|#...#|#.#.#|#..#.|.##.#', R: '####.|#...#|#...#|####.|#.#..|#..#.|#...#',
  S: '.####|#....|#....|.###.|....#|....#|####.', T: '#####|..#..|..#..|..#..|..#..|..#..|..#..', U: '#...#|#...#|#...#|#...#|#...#|#...#|.###.',
  V: '#...#|#...#|#...#|#...#|#...#|.#.#.|..#..', W: '#...#|#...#|#...#|#.#.#|#.#.#|##.##|#...#', X: '#...#|#...#|.#.#.|..#..|.#.#.|#...#|#...#',
  Y: '#...#|#...#|.#.#.|..#..|..#..|..#..|..#..', Z: '#####|....#|...#.|..#..|.#...|#....|#####', ' ': '...|...|...|...|...|...|...',
};

// ---------------------------------------------------------------- cards

async function headerCard(mode, cells) {
  const { header } = config;
  const card = new Card({ id: 'header', mode, w: 1280, h: 420, T: 13, title: `${header.name}: ${header.role}`, desc: `${header.role}, ${header.location}. ${header.subline} Portrait drawn in contribution squares.` });
  const { th } = card;

  // portrait: an empty 40x40 graph with the face built on top of it
  const N = config.photo.grid, cell = 360 / N, sq = f(cell * 0.82), rx = f(cell * 0.19), px0 = 34, py0 = 30;
  card.css.push(th.face.map((c, i) => `.f${i}{fill:${c}}`).join(''));
  card.defs.push(`<pattern id="empty" x="${px0}" y="${py0}" width="${cell}" height="${cell}" patternUnits="userSpaceOnUse"><rect width="${sq}" height="${sq}" rx="${rx}" fill="${th.sq[0]}"/></pattern>`);
  card.add(`<rect x="${px0}" y="${py0}" width="${N * cell}" height="${N * cell}" fill="url(#empty)"/>`);
  const rand = rng(seedOf(config.username + 'face'));
  for (const q of cells) {
    if (!q.on) continue;
    const x = f(px0 + q.c * cell), y = f(py0 + q.r * cell);
    card.add(`<rect x="${x}" y="${y}" width="${sq}" height="${sq}" rx="${rx}" class="f${q.shade} ${card.reveal(0.1 + (q.r / N) * 1.4 + rand() * 0.3, { d: 0.4 })}"/>`);
  }

  // name: a 7-row contribution graph; random activity first, then the letters light up left to right
  const letters = [...header.name.toUpperCase()].map((ch) => (GLYPHS[ch] ?? GLYPHS[' ']).split('|'));
  const lit = new Set();
  let col = 0;
  for (const g of letters) {
    for (let r = 0; r < 7; r++) for (let c = 0; c < g[r].length; c++) if (g[r][c] === '#') lit.add(`${col + c},${r}`);
    col += g[0].length + 1;
  }
  const gx = 452, gy = 50, gc = 26, gs = 22;
  const cols = Math.max(col - 1, Math.floor((1240 - gx + (gc - gs)) / gc));
  const sweepAt = (c) => 1.35 + c * 0.04;
  const noise = rng(seedOf(config.username + 'graph'));
  const clip = [];
  for (let c = 0; c < cols; c++) for (let r = 0; r < 7; r++) {
    const x = gx + c * gc, y = gy + r * gc;
    const rect = `x="${x}" y="${y}" width="${gs}" height="${gs}" rx="4.5"`;
    clip.push(`<rect ${rect}/>`);
    card.add(`<rect ${rect} fill="${th.sq[0]}"/>`);
    const level = noise() < 0.62 ? 1 + Math.floor(noise() * 4) : 0;
    const s = 0.1 + c * 0.028 + noise() * 0.18, w = sweepAt(c);
    if (level) {
      const k = card.frames([[0, 'opacity:0;transform:scale(.3)'], [s, 'opacity:0;transform:scale(.3)'], [s + 0.35, 'opacity:1;transform:none'], [w, 'opacity:1;transform:none'], [w + 0.3, 'opacity:0;transform:scale(.8)'], [card.T, 'opacity:0']]);
      card.add(`<rect ${rect} fill="${th.sq[level]}" opacity="0" class="${k}"/>`);
    }
    if (lit.has(`${c},${r}`)) {
      const c0 = card.T - 1.3 + w * 0.08;
      const k = card.frames([[0, `opacity:0;fill:${th.flash}`], [w, `opacity:0;transform:scale(.6);fill:${th.flash}`], [w + 0.14, `opacity:1;transform:scale(1.1);fill:${th.flash}`], [w + 0.7, `opacity:1;transform:none;fill:${th.sq[4]}`], [c0, 'opacity:1'], [c0 + 0.35, 'opacity:0'], [card.T, 'opacity:0']]);
      card.add(`<rect ${rect} fill="${th.sq[4]}" class="${k}"/>`);
    }
  }
  // soft light sweep across the graph, clipped to the squares
  card.defs.push(`<clipPath id="cells">${clip.join('')}</clipPath><linearGradient id="sheen" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#fff" stop-opacity="0"/><stop offset=".5" stop-color="${th.sheen}"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>`);
  const bw = 150, center = (t) => gx + gs / 2 + ((t - 1.35) / 0.04) * gc - bw / 2 - gx;
  const sweep = card.frames([[0, `opacity:0;transform:translateX(${f(center(1.0))}px)`], [1.0, `opacity:0;transform:translateX(${f(center(1.0))}px)`], [1.25, `opacity:1;transform:translateX(${f(center(1.25))}px)`], [sweepAt(cols) + 0.1, `opacity:1;transform:translateX(${f(center(sweepAt(cols) + 0.1))}px)`], [sweepAt(cols) + 0.4, `opacity:0;transform:translateX(${f(center(sweepAt(cols) + 0.4))}px)`], [card.T, 'opacity:0']], { ease: 'linear' });
  card.add(`<g clip-path="url(#cells)"><rect x="${gx}" y="${gy}" width="${bw}" height="${7 * gc}" fill="url(#sheen)" opacity="0" class="${sweep}"/></g>`);

  // role, location, subline
  const tx = gx, t0 = sweepAt(cols) - 0.2;
  card.add(card.text(tx, 294, header.role, { size: 34, weight: 700, cls: card.fadeUp(t0) }));
  const pin = `<path transform="translate(${tx + 1} 314)" fill="${th.accent}" fill-rule="evenodd" d="M8 0a7.5 7.5 0 0 0-7.5 7.5C.5 12.8 8 20 8 20s7.5-7.2 7.5-12.5A7.5 7.5 0 0 0 8 0zm0 4.6a2.9 2.9 0 1 1 0 5.8 2.9 2.9 0 0 1 0-5.8z"/>`;
  card.add(`<g class="${card.fadeUp(t0 + 0.15)}">${pin}${card.text(tx + 26, 333, header.location, { size: 21, fill: th.accent, weight: 700 })}</g>`);
  card.add(card.text(tx, 372, header.subline, { size: 21, fill: th.muted, cls: card.fadeUp(t0 + 0.3) }));
  return card;
}

function aboutCard(mode) {
  const items = config.about;
  const rowH = 46, top = 112;
  const h = top + (items.length - 1) * rowH + 54;
  const card = new Card({ id: 'about', mode, w: 1280, h, T: 13, title: 'About', desc: items.map((i) => `${i.message} (${i.date})`).join('. ') });
  const { th } = card;
  card.label(40, 52, 'About', 'git log --graph');
  const gx = 60, step = 0.26, first = 0.35;
  // branch line draws down as the commits appear
  const lineTop = top - 6, lineBottom = top + (items.length - 1) * rowH - 6;
  card.add(`<rect x="${gx - 1.5}" y="${lineTop}" width="3" height="${lineBottom - lineTop}" rx="1.5" fill="${th.sq[2]}" class="${card.reveal(first, { from: 'transform:scaleY(0)', to: 'transform:none', d: (items.length - 1) * step, origin: '50% 0', ease: 'linear' })}"/>`);
  items.forEach((item, i) => {
    const y = top + i * rowH, s = first + i * step, head = i === 0;
    const hash = createHash('sha1').update(item.message).digest('hex').slice(0, 7);
    card.add(`<rect x="${gx - 8}" y="${y - 14}" width="16" height="16" rx="4" fill="${head ? th.sq[4] : th.sq[3]}" class="${card.reveal(s, { d: 0.35 })}"/>`);
    if (head) card.add(`<rect x="${gx - 12}" y="${y - 18}" width="24" height="24" rx="6.5" fill="none" stroke="${th.sq[4]}" stroke-width="1.6" opacity=".55" class="${card.reveal(s + 0.1)}"/>`);
    let x = 92;
    const row = [card.text(x, y, hash, { size: 20, fill: th.accent })];
    x += textWidth(hash, 20) + 16;
    if (head) {
      row.push(card.text(x, y, '(HEAD -> main)', { size: 20, weight: 700, fill: th.text }));
      x += textWidth('(HEAD -> main)', 20) + 14;
    }
    row.push(card.text(x, y, item.message, { size: 20 }));
    row.push(card.text(1240, y, item.date, { size: 18, fill: th.muted, anchor: 'end' }));
    card.add(`<g class="${card.fadeIn(s + 0.05)}">${row.join('')}</g>`);
  });
  return card;
}

function stackCard(mode) {
  const items = config.stack, perRow = 8, P = 40, gap = 14, tileH = 112, top = 84;
  const tileW = (1280 - 2 * P - (perRow - 1) * gap) / perRow;
  const rows = Math.ceil(items.length / perRow);
  const card = new Card({ id: 'stack', mode, w: 1280, h: top + rows * tileH + (rows - 1) * gap + 40, T: 12, title: 'Stack', desc: items.join(', ') });
  const { th } = card;
  card.label(P, 52, 'Stack', 'languages · frameworks · data · cloud');
  items.forEach((name, i) => {
    const x = P + (i % perRow) * (tileW + gap), y = top + Math.floor(i / perRow) * (tileH + gap);
    const k = card.reveal(0.3 + i * 0.09, { from: 'opacity:0;transform:scaleX(0)', d: 0.42 });
    card.add(`<g class="${k}"><rect x="${f(x)}" y="${y}" width="${f(tileW)}" height="${tileH}" rx="12" fill="${th.sq[0]}"/>` +
      icon(card, name, x + tileW / 2 - 19, y + 18, 38, th.accent) +
      card.text(x + tileW / 2, y + 89, name, { size: 16, anchor: 'middle' }) + '</g>');
  });
  return card;
}

const STAT_LABELS = { commits: 'commits', pullRequests: 'PRs', issues: 'issues', stars: 'stars', repos: 'repos', followers: 'followers' };
function statsCard(mode) {
  const keys = config.stats;
  const values = keys.map((k) => data[k] ?? 0);
  const card = new Card({ id: 'stats', mode, w: 630, h: 440, T: 12, title: 'GitHub stats', desc: (sample ? 'Sample data. ' : '') + keys.map((k, i) => `${fmtNum(values[i])} ${STAT_LABELS[k]}`).join(', ') + ' (public, all time; tower heights on a log scale).' });
  const { th } = card;
  const P = 32;
  card.label(P, 50, 'GitHub stats', 'public · all-time · log scale', { usesData: true });
  const max = Math.max(1, ...values), Hmax = 11, cell = 20, sqs = 16, base = 352;
  const slot = (630 - 2 * P) / keys.length;
  card.add(`<rect x="${P}" y="${base + 10}" width="${630 - 2 * P}" height="2" rx="1" fill="${th.border}"/>`);
  keys.forEach((k, t) => {
    const v = values[t];
    const rows = v > 0 ? Math.max(1, Math.round((Hmax * Math.log10(v + 1)) / Math.log10(max + 1))) : 0;
    const cx = P + slot * t + slot / 2, x0 = cx - (3 * cell - (cell - sqs)) / 2;
    if (rows === 0) for (let c = 0; c < 3; c++) card.add(`<rect x="${f(x0 + c * cell)}" y="${base - sqs}" width="${sqs}" height="${sqs}" rx="3.5" fill="${th.sq[0]}"/>`);
    for (let r = 0; r < rows; r++) for (let c = 0; c < 3; c++) {
      const level = 1 + Math.min(3, Math.floor((4 * r) / Hmax));
      const s = 0.3 + t * 0.12 + r * 0.075 + c * 0.02;
      card.add(`<rect x="${f(x0 + c * cell)}" y="${base - sqs - r * cell}" width="${sqs}" height="${sqs}" rx="3.5" fill="${th.sq[level]}" class="${card.reveal(s, { from: 'opacity:0;transform:translateY(-70px)', d: 0.4, ease: 'cubic-bezier(.3,1.25,.5,1)' })}"/>`);
    }
    const topY = base - sqs - Math.max(rows, 1) * cell + cell;
    card.add(card.text(cx, topY - 16, fmtNum(v), { size: 28, weight: 700, anchor: 'middle', cls: card.fadeUp(0.45 + t * 0.12 + rows * 0.075) }));
    card.add(card.text(cx, base + 44, STAT_LABELS[k] ?? k, { size: 17, fill: th.muted, anchor: 'middle', cls: card.fadeUp(0.3 + t * 0.12) }));
  });
  return card;
}

function languageShares() {
  const exclude = new Set(config.languages.excludeRepos ?? []);
  const sizes = new Map();
  for (const repo of data.repositories) {
    if (exclude.has(repo.name)) continue;
    for (const l of repo.languages) sizes.set(l.name, (sizes.get(l.name) ?? 0) + l.size);
  }
  const total = [...sizes.values()].reduce((a, b) => a + b, 0) || 1;
  const sorted = [...sizes].sort((a, b) => b[1] - a[1]);
  const top = sorted.slice(0, config.languages.top).map(([name, size]) => ({ name, size }));
  const rest = sorted.slice(config.languages.top).reduce((s, [, v]) => s + v, 0);
  if (rest > 0) top.push({ name: 'Other', size: rest, other: true });
  // largest remainder so the squares add up to exactly 100
  for (const l of top) { l.pct = (100 * l.size) / total; l.squares = Math.floor(l.pct); }
  let left = 100 - top.reduce((s, l) => s + l.squares, 0);
  for (const l of [...top].sort((a, b) => (b.pct % 1) - (a.pct % 1))) if (left-- > 0) l.squares++;
  return top;
}
function languagesCard(mode) {
  const langs = languageShares();
  const card = new Card({ id: 'languages', mode, w: 630, h: 440, T: 12, title: 'Languages', desc: (sample ? 'Sample data. ' : '') + 'Share of code by bytes: ' + langs.map((l) => `${l.name} ${l.pct.toFixed(1)}%`).join(', ') });
  const { th } = card;
  const P = 32;
  card.label(P, 50, 'Languages', 'by bytes · public repos', { usesData: true });
  const colors = langs.map((l, i) => (l.other ? th.other : th.sq[Math.max(1, 4 - i)]));
  const cell = 24, sqs = 20, gx = P, gy = 104;
  let n = 0;
  langs.forEach((l, i) => {
    for (let k = 0; k < l.squares; k++, n++) {
      const r = Math.floor(n / 10), c = n % 10;
      card.add(`<rect x="${gx + c * cell}" y="${gy + r * cell}" width="${sqs}" height="${sqs}" rx="4" fill="${colors[i]}" class="${card.reveal(0.3 + n * 0.018, { d: 0.35 })}"/>`);
    }
  });
  for (; n < 100; n++) card.add(`<rect x="${gx + (n % 10) * cell}" y="${gy + Math.floor(n / 10) * cell}" width="${sqs}" height="${sqs}" rx="4" fill="${th.sq[0]}"/>`);
  card.add(card.text(gx, gy + 10 * cell + 30, '1 square = 1%', { size: 15, fill: th.muted, cls: card.fadeUp(2.2) }));
  const lx = 314, ly = 128, rowH = 44;
  let done = 0;
  langs.forEach((l, i) => {
    done += l.squares;
    const y = ly + i * rowH;
    card.add(`<g class="${card.fadeIn(0.3 + done * 0.018, 12)}"><rect x="${lx}" y="${y - 16}" width="18" height="18" rx="4" fill="${colors[i]}"/>` +
      card.text(lx + 32, y, l.name, { size: 18 }) +
      card.text(630 - P, y, `${l.pct.toFixed(1)}%`, { size: 18, fill: th.muted, anchor: 'end' }) + '</g>');
  });
  return card;
}

function streakInfo() {
  const days = data.calendar.days;
  let longest = { len: 0 }, run = 0, start = 0;
  days.forEach((d, i) => {
    if (d.count > 0) { if (!run) start = i; run++; if (run >= longest.len) longest = { len: run, start, end: i }; } else run = 0;
  });
  let end = days.length - 1;
  if (end >= 0 && days[end].count === 0) end--; // today is not over yet
  let k = end;
  while (k >= 0 && days[k].count > 0) k--;
  const current = end - k > 0 ? { len: end - k, start: k + 1, end } : { len: 0 };
  return { days, longest, current };
}
function dateRange(days, a, b) {
  if (a === undefined) return 'no streak yet';
  const A = utc(days[a].date), B = utc(days[b].date), thisYear = utc(days.at(-1).date).getUTCFullYear();
  const one = (d, withYear) => `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${withYear ? ', ' + d.getUTCFullYear() : ''}`;
  if (a === b) return one(A, A.getUTCFullYear() !== thisYear);
  const sameYear = A.getUTCFullYear() === B.getUTCFullYear();
  return `${one(A, !sameYear)} – ${one(B, B.getUTCFullYear() !== thisYear || !sameYear)}`;
}
function streakCard(mode) {
  const { days, longest, current } = streakInfo();
  const plural = (n) => `${n} day${n === 1 ? '' : 's'}`;
  const card = new Card({
    id: 'streak', mode, w: 1280, h: 320, T: 14, title: 'Contributions',
    desc: (sample ? 'Sample data. ' : '') + `${fmtNum(data.calendar.total)} contributions in the last year. Current streak ${plural(current.len)}${current.len ? ` (${dateRange(days, current.start, current.end)})` : ''}. Longest streak ${plural(longest.len)}${longest.len ? ` (${dateRange(days, longest.start, longest.end)})` : ''}.`,
  });
  const { th } = card;
  card.label(40, 52, 'Contributions', 'last 12 months', { usesData: true });
  const cell = 15.5, sqs = 12.5, gx = 88, gy = 112;
  const wd0 = utc(days[0].date).getUTCDay();
  const pos = (i) => ({ c: Math.floor((i + wd0) / 7), r: (i + wd0) % 7 });
  const cols = pos(days.length - 1).c + 1;
  ['Mon', 'Wed', 'Fri'].forEach((d, i) => card.add(card.text(gx - 12, gy + (1 + 2 * i) * cell + sqs - 1.5, d, { size: 13, fill: th.muted, anchor: 'end', cls: card.fadeIn(0.2) })));
  let lastLabel = -3;
  days.forEach((d, i) => {
    const { c, r } = pos(i), date = utc(d.date);
    if (date.getUTCDate() === 1 && c - lastLabel >= 3 && c < cols - 1) {
      card.add(card.text(gx + c * cell, gy - 12, MONTHS[date.getUTCMonth()], { size: 13, fill: th.muted, cls: card.fadeIn(0.2 + c * 0.025) }));
      lastLabel = c;
    }
    card.add(`<rect x="${f(gx + c * cell)}" y="${f(gy + r * cell)}" width="${sqs}" height="${sqs}" rx="2.6" fill="${th.sq[d.level]}" class="${card.reveal(0.2 + c * 0.028 + r * 0.012, { d: 0.35 })}"/>`);
  });
  // the longest streak lights up day by day
  const lightAt = 2.0, step = longest.len ? Math.min(0.09, 1.8 / longest.len) : 0;
  for (let i = longest.start ?? 0, j = 0; longest.len && i <= longest.end; i++, j++) {
    const { c, r } = pos(i);
    card.add(`<rect x="${f(gx + c * cell)}" y="${f(gy + r * cell)}" width="${sqs}" height="${sqs}" rx="2.6" fill="${th.sq[4]}" class="${card.reveal(lightAt + j * step, { from: 'opacity:0;transform:scale(.4)', d: 0.3 })}"/>`);
  }
  // and an outline is drawn around it, through the gaps between the squares
  if (longest.len) {
    const m = 2.2, gap = cell - sqs;
    const L = (c) => gx + c * cell - m, R = (c) => gx + c * cell + sqs + m, mid = (c) => gx + c * cell - gap / 2;
    const T = (r) => gy + r * cell - m, B = (r) => gy + r * cell + sqs + m;
    const a = pos(longest.start), b = pos(longest.end);
    const pts = a.c === b.c
      ? [[L(a.c), T(a.r)], [R(a.c), T(a.r)], [R(a.c), B(b.r)], [L(a.c), B(b.r)]]
      : [[L(a.c), T(a.r)], [mid(a.c + 1), T(a.r)], [mid(a.c + 1), T(0)], [R(b.c), T(0)], [R(b.c), B(b.r)], [mid(b.c), B(b.r)], [mid(b.c), B(6)], [L(a.c), B(6)]];
    const len = pts.reduce((s, p, i) => { const q = pts[(i + 1) % pts.length]; return s + Math.hypot(q[0] - p[0], q[1] - p[1]); }, 0);
    const d = 'M' + pts.map(([x, y]) => `${f(x)} ${f(y)}`).join('L') + 'Z';
    card.add(`<path d="${d}" fill="none" stroke="${th.text}" stroke-width="1.6" stroke-linejoin="round" stroke-dasharray="${f(len)}" class="${card.reveal(lightAt, { from: `stroke-dashoffset:${f(len)}`, to: 'stroke-dashoffset:0', d: Math.max(0.6, longest.len * step), ease: 'linear' })}"/>`);
  }
  // legend
  const legendY = gy + 7 * cell + 22, legendRight = gx + cols * cell - (cell - sqs);
  const lx = legendRight - 5 * cell - textWidth('More', 13) - 8;
  card.add(`<g class="${card.fadeIn(1.6)}">` + card.text(lx - 8, legendY + 10.5, 'Less', { size: 13, fill: th.muted, anchor: 'end' }) +
    th.sq.map((c, i) => `<rect x="${f(lx + i * cell)}" y="${legendY}" width="${sqs}" height="${sqs}" rx="2.6" fill="${c}"/>`).join('') +
    card.text(lx + 5 * cell + 5, legendY + 10.5, 'More', { size: 13, fill: th.muted }) + '</g>');
  const keyX = gx, keyW = sqs;
  card.add(`<g class="${card.fadeIn(lightAt)}"><rect x="${keyX}" y="${legendY}" width="${keyW}" height="${keyW}" rx="2.6" fill="${th.sq[4]}"/><rect x="${keyX - 2.2}" y="${legendY - 2.2}" width="${keyW + 4.4}" height="${keyW + 4.4}" rx="4" fill="none" stroke="${th.text}" stroke-width="1.6"/>${card.text(keyX + 26, legendY + 10.5, 'longest streak', { size: 13, fill: th.muted })}</g>`);

  // numbers beside the graph
  const sx = 960;
  card.add(`<rect x="${sx - 26}" y="${gy - 22}" width="2" height="${7 * cell + 54}" rx="1" fill="${th.border}"/>`);
  card.add(`<g class="${card.fadeIn(0.6, 12)}">` + card.text(sx, gy + 18, fmtNum(data.calendar.total), { size: 40, weight: 700 }) + card.text(sx, gy + 46, 'contributions in the last year', { size: 15, fill: th.muted }) + '</g>');
  const block = (y, title, s, k) =>
    `<g class="${card.fadeIn(k, 12)}">` + card.text(sx, y, title, { size: 15, fill: th.muted }) +
    card.text(sx, y + 30, plural(s.len), { size: 24, weight: 700, fill: title.startsWith('Longest') ? th.accent : th.text }) +
    card.text(sx + textWidth(plural(s.len), 24) + 14, y + 30, s.len ? dateRange(days, s.start, s.end) : '', { size: 15, fill: th.muted }) + '</g>';
  card.add(block(gy + 92, 'Current streak', current, 0.9));
  card.add(block(gy + 158, 'Longest streak', longest, lightAt + longest.len * step));
  return card;
}

function projectsHeadingCard(mode) {
  const card = new Card({ id: 'projects', mode, w: 1280, h: 104, T: 12, title: 'Projects', desc: 'Selected projects. Each card links to its repository.' });
  const { th } = card;
  card.label(40, 48, 'Projects', '');
  card.add(card.text(40, 80, 'Selected work. Each card opens the repository.', { size: 17, fill: th.muted, cls: card.fadeIn(0.35) }));
  const n = 12, cell = 22, x0 = 1240 - n * cell + 4;
  for (let i = 0; i < n; i++) card.add(`<rect x="${x0 + i * cell}" y="42" width="18" height="18" rx="4" fill="${th.sq[1 + Math.floor((i * 4) / n)]}" class="${card.reveal(0.3 + i * 0.06)}"/>`);
  return card;
}

const LANG_COLORS = { TypeScript: '#3178c6', Python: '#3572A5', JavaScript: '#f1e05a', Go: '#00ADD8', Java: '#b07219' };
function wrap(text, max) {
  const lines = [''];
  for (const word of text.split(' ')) {
    const cur = lines.at(-1);
    if (cur && (cur + ' ' + word).length > max) lines.push(word);
    else lines[lines.length - 1] = cur ? cur + ' ' + word : word;
  }
  return lines;
}
function projectCard(mode, p) {
  const card = new Card({ id: `project-${p.name.toLowerCase()}`, mode, w: 630, h: 230, T: 12, title: `${p.name} (${p.language})`, desc: `${p.description.replace(/\.$/, '')}. Tags: ${p.tags.join(', ')}.` });
  const { th } = card;
  const P = 32;
  const repoIcon = ['####.', '#..#.', '#..#.', '####.', '#.#..'];
  repoIcon.forEach((row, r) => [...row].forEach((ch, c) => {
    if (ch === '#') card.add(`<rect x="${P + c * 6.4}" y="${36 + r * 6.4}" width="5.2" height="5.2" rx="1.2" fill="${th.sq[3]}" class="${card.reveal(0.1 + (r + c) * 0.05, { d: 0.3 })}"/>`);
  }));
  card.add(card.text(P + 44, 60, p.name, { size: 25, weight: 700, fill: th.accent, cls: card.fadeIn(0.35) }));
  card.add(`<g fill="none" stroke="${th.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${card.fadeIn(0.45, 12)}"><path d="M584 52l12-12M586 40h10v10"/></g>`);
  // largest size at which the description fits on two lines
  const desc = glyphs(p.description);
  const size = [18, 17, 16, 15].find((s) => wrap(desc, Math.floor((630 - 2 * P) / (CHAR * s))).length <= 2) ?? 15;
  const lines = wrap(desc, Math.floor((630 - 2 * P) / (CHAR * size)));
  if (lines.length > 2) console.warn(`render: description of ${p.name} needs ${lines.length} lines; shorten it in config.json`);
  lines.slice(0, 2).forEach((line, i) => card.add(card.text(P, 108 + i * 29, line, { size, cls: card.fadeIn(0.55 + i * 0.12) })));
  const fy = 188;
  const langColor = data.repositories?.flatMap((r) => r.languages).find((l) => l.name === p.language)?.color ?? LANG_COLORS[p.language] ?? th.accent;
  card.add(`<g class="${card.fadeIn(0.85)}"><rect x="${P}" y="${fy - 13}" width="14" height="14" rx="3.5" fill="${langColor}"/>${card.text(P + 22, fy, p.language, { size: 16, fill: th.muted })}</g>`);
  let x = P + 22 + textWidth(p.language, 16) + 22;
  p.tags.slice(0, 3).forEach((tag, i) => {
    const w = textWidth(tag, 15) + 22;
    card.add(`<g class="${card.reveal(1.0 + i * 0.12, { from: 'opacity:0;transform:scale(.6)', d: 0.35 })}"><rect x="${f(x)}" y="${fy - 20}" width="${f(w)}" height="28" rx="8" fill="${th.sq[0]}"/>${card.text(x + w / 2, fy - 1, tag, { size: 15, anchor: 'middle' })}</g>`);
    x += w + 8;
  });
  return card;
}

function linkCard(mode, link) {
  const card = new Card({ id: `link-${link.label.toLowerCase()}`, mode, w: 300, h: 84, T: 12, title: link.label, desc: `${link.label}: ${link.url.replace(/^mailto:/, '')}` });
  const { th } = card;
  card.add(`<g class="${card.reveal(0.15)}">${icon(card, link.icon, 24, 25, 34, th.accent)}</g>`);
  card.add(card.text(74, 51, link.label, { size: 22, weight: 700, cls: card.fadeIn(0.3) }));
  card.add(`<g fill="none" stroke="${th.muted}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${card.fadeIn(0.45, 10)}"><path d="M258 50l12-12M260 38h10v10"/></g>`);
  return card;
}

function footerCard(mode) {
  const updated = data.fetchedAt.slice(0, 10);
  const card = new Card({ id: 'footer', mode, w: 1280, h: 200, T: 11, title: 'git push origin main', desc: `git push origin main. Everything up-to-date. Cards rebuilt daily, last update ${updated}.` });
  const { th } = card;
  const P = 40;
  const cmd = 'git push origin main';
  card.add(card.text(P, 62, '$', { size: 22, weight: 700, fill: th.accent, cls: card.fadeIn(0.1, 0) }));
  // typed command: a cover rect slides off in character steps
  const cx = P + textWidth('$ ', 22), cw = textWidth(cmd, 22);
  card.add(card.text(cx, 62, cmd, { size: 22 }));
  card.add(`<rect x="${f(cx - 2)}" y="38" width="${f(cw + 6)}" height="34" fill="${th.bg}" class="${card.frames([[0, 'transform:none'], [0.3, 'transform:none;animation-timing-function:steps(' + cmd.length + ',end)'], [1.3, 'transform:scaleX(0)'], [card.T - 1.2, 'transform:scaleX(0)'], [card.T - 1.19, 'transform:none'], [card.T, 'transform:none']], { origin: '100% 50%' })}" opacity="0"/>`);
  // reduced motion: the cover rect is transparent (opacity 0); while animating it must be opaque
  card.css.push(`@media (prefers-reduced-motion:no-preference){.${[...card.keyframes.values()].at(-1)}{opacity:1}}`);
  const n = 40, cell = 20, by = 92;
  for (let i = 0; i < n; i++) {
    card.add(`<rect x="${P + i * cell}" y="${by}" width="16" height="16" rx="3.5" fill="${th.sq[0]}"/>`);
    card.add(`<rect x="${P + i * cell}" y="${by}" width="16" height="16" rx="3.5" fill="${th.sq[1 + Math.floor((i * 4) / n)]}" class="${card.reveal(1.5 + i * 0.035, { d: 0.25 })}"/>`);
  }
  card.add(card.text(P + n * cell + 12, by + 14, 'done', { size: 17, fill: th.muted, cls: card.fadeIn(1.5 + n * 0.035) }));
  const msg = 'Everything up-to-date';
  card.add(card.text(P, 150, msg, { size: 22, weight: 700, cls: card.fadeIn(3.1) }));
  const blink = card.frames([[0, 'opacity:1'], [card.T * 0.5, 'opacity:1'], [card.T * 0.51, 'opacity:0'], [card.T, 'opacity:0']], { ease: 'steps(1,end)' });
  card.css.push(`.${blink}{animation-duration:1s}`);
  card.add(`<g class="${card.fadeIn(3.1, 0)}"><rect x="${P + textWidth(msg, 22) + 10}" y="133" width="12" height="20" rx="2" fill="${th.sq[4]}" class="${blink}"/></g>`);
  card.add(card.text(1240, 150, `rebuilt daily by GitHub Actions · last update ${updated}`, { size: 15, fill: th.muted, anchor: 'end', cls: card.fadeIn(3.3, 12) }));
  return card;
}

// ---------------------------------------------------------------- render everything

await mkdir(CARDS, { recursive: true });
for (const file of await readdir(CARDS)) if (file.endsWith('.svg')) await rm(new URL(file, CARDS));

const cells = await photoCells();
const written = {};
async function emit(build) {
  let card;
  for (const mode of ['light', 'dark']) {
    card = await build(mode);
    const svg = await card.svg();
    await writeFile(new URL(`${card.id}-${mode}.svg`, CARDS), svg);
    written[`${card.id}-${mode}.svg`] = svg.length;
  }
  return card;
}
const header = await emit((m) => headerCard(m, cells));
const about = await emit(aboutCard);
const stack = await emit(stackCard);
const stats = await emit(statsCard);
const langs = await emit(languagesCard);
const streak = await emit(streakCard);
const projectsHead = await emit(projectsHeadingCard);
const projects = [];
for (const p of config.projects) projects.push([p, await emit((m) => projectCard(m, p))]);
const links = [];
for (const l of config.links) links.push([l, await emit((m) => linkCard(m, l))]);
const footer = await emit(footerCard);

// ---------------------------------------------------------------- README

const pic = (card, width, alt) =>
  `<picture><source media="(prefers-color-scheme: dark)" srcset="profile/cards/${card.id}-dark.svg"><img src="profile/cards/${card.id}-light.svg" width="${width}" alt="${esc(alt ?? `${card.title}. ${card.desc}`)}"></picture>`;
const linked = (url, html) => `<a href="${esc(url)}">${html}</a>`;
const pairs = (list) => { const out = []; for (let i = 0; i < list.length; i += 2) out.push(list.slice(i, i + 2)); return out; };
// Each row is a <div> HTML block, so GitHub does not wrap it in <p> and every gap is the same small line gap.
const row = (...items) => ['<div align="center">', ...items, '</div>', ''];
const readme = [
  '<!-- Generated by profile/render.mjs. Edit profile/config.json, not this file. -->',
  '',
  ...row(pic(header, '100%', `${config.header.name}, ${config.header.role}, ${config.header.location}. ${config.header.subline}`)),
  ...row(pic(about, '100%')),
  ...row(pic(stack, '100%')),
  ...row(pic(stats, '49%'), pic(langs, '49%')),
  ...row(pic(streak, '100%')),
  ...row(pic(projectsHead, '100%')),
  ...pairs(projects).flatMap((pair) => row(...pair.map(([p, c]) => linked(p.url, pic(c, '49%', `${p.name}: ${p.description} (${p.language})`))))),
  ...row(...links.map(([l, c]) => linked(l.url, pic(c, '23%', l.label)))),
  ...row(pic(footer, '100%')),
].join('\n');
await writeFile(new URL('../README.md', ROOT), readme);

const total = Object.values(written).reduce((a, b) => a + b, 0);
const largest = Object.entries(written).sort((a, b) => b[1] - a[1])[0];
console.log(`render: wrote ${Object.keys(written).length} SVGs (${(total / 1024).toFixed(0)} KB total, largest ${largest[0]} ${(largest[1] / 1024).toFixed(0)} KB) and README.md${sample ? ' using SAMPLE data' : ''}`);
