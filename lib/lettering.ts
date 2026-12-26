import { parse, Font, type Font as OpenTypeFont, type Path as OpenTypePath } from "opentype.js";

export type LetteringStyleId =
  | "flowing"
  | "bold"
  | "fine"
  | "blackletter";

export interface LetteringStyleDef {
  id: LetteringStyleId;
  /** The sample words the plan's acceptance case renders. */
  sample: string;
  fontPath: string;
  /** font-size scale so every style sits on one cap height. */
  sizeScale: number;
  /** em units to raise the baseline (italic/scripts need it). */
  baselineShift: number;
  /** stroke for fine styles, 0 for filled. */
  stroke: number;
}

export const LETTERING_STYLES: LetteringStyleDef[] = [
  {
    id: "flowing",
    sample: "Flowing script",
    fontPath: "/fonts/ttf/Yellowtail-Regular.ttf",
    sizeScale: 1.26,
    baselineShift: -0.24,
    stroke: 0,
  },
  {
    id: "bold",
    sample: "Bold traditional",
    fontPath: "/fonts/ttf/PirataOne-Regular.ttf",
    sizeScale: 1.0,
    baselineShift: 0,
    stroke: 0,
  },
  {
    id: "fine",
    sample: "Fine line",
    fontPath: "/fonts/ttf/CourierPrime-Regular.ttf",
    sizeScale: 0.98,
    baselineShift: 0,
    stroke: 0,
  },
  {
    id: "blackletter",
    sample: "Blackletter",
    fontPath: "/fonts/ttf/UnifrakturCook-Bold.ttf",
    sizeScale: 0.97,
    baselineShift: 0,
    stroke: 0,
  },
];

export const SAMPLE_TEXT = "STAY BOLD";

/* ------------------------------------------------------------------ *
 * Fonts
 * ------------------------------------------------------------------ */

interface LoadedFont {
  font: OpenTypeFont;
}

const cache = new Map<string, LoadedFont>();

export async function loadFont(styleId: LetteringStyleId): Promise<LoadedFont> {
  const def = LETTERING_STYLES.find((s) => s.id === styleId);
  if (!def) throw new Error("unknown-style");
  const hit = cache.get(def.fontPath);
  if (hit) return hit;
  const res = await fetch(def.fontPath);
  if (!res.ok) throw new Error("font-missing");
  const buf = await res.arrayBuffer();
  const font = parse(buf);
  const entry: LoadedFont = { font };
  cache.set(def.fontPath, entry);
  return entry;
}

/* ------------------------------------------------------------------ *
 * Glyph layout
 * ------------------------------------------------------------------ */

export interface GlyphPlacement {
  char: string;
  x: number; // baseline start, em units
  path: string; // d attribute, font units
  advance: number; // em units
  outline: boolean;
}

export interface LayoutResult {
  placements: GlyphPlacement[];
  /** pen width of the line, em units, spacing included */
  widthEm: number;
  /** ascent of the tallest glyph, em units */
  topEm: number;
  /** descent below baseline, em units (positive) */
  bottomEm: number;
  /** unique characters with no glyph in this font */
  missing: string[];
}

const UPEM = 1000;

export async function layoutLine(
  styleId: LetteringStyleId,
  text: string,
  tracking: number
): Promise<LayoutResult> {
  const def = LETTERING_STYLES.find((s) => s.id === styleId);
  if (!def) throw new Error("unknown-style");
  const { font } = await loadFont(styleId);
  const scale = def.sizeScale;
  const spacing = tracking / 1000; // tracking is in em/1000
  const chars = Array.from(text);
  const placements: GlyphPlacement[] = [];
  const missingSet = new Set<string>();
  let pen = 0;
  let topEm = 0;
  let bottomEm = 0;

  for (const ch of chars) {
    if (ch === " ") {
      const space = font.charToGlyph(" ");
      pen += (space.advanceWidth / UPEM) * scale + spacing;
      continue;
    }
    let glyph;
    try {
      glyph = font.charToGlyph(ch);
    } catch {
      glyph = undefined;
    }
    if (!glyph || glyph.unicode === undefined || glyph.name === ".notdef") {
      missingSet.add(ch);
      const space = font.charToGlyph(" ");
      pen += (space.advanceWidth / UPEM) * scale + spacing;
      continue;
    }
    let d = "";
    try {
      const path = glyph.getPath(0, 0, UPEM);
      d = pathToBezier(path);
    } catch {
      d = "";
    }
    if (!d) {
      missingSet.add(ch);
      const space = font.charToGlyph(" ");
      pen += (space.advanceWidth / UPEM) * scale + spacing;
      continue;
    }
    const advance = (glyph.advanceWidth / UPEM) * scale;
    placements.push({ char: ch, x: pen, path: d, advance, outline: false });
    // ink extent in em units after the style scale
    const yMax = ((glyph.yMax ?? UPEM * 0.7) / UPEM) * scale;
    const yMin = ((glyph.yMin ?? 0) / UPEM) * scale;
    topEm = Math.max(topEm, yMax);
    bottomEm = Math.max(bottomEm, -yMin);
    pen += advance + spacing;
  }

  const widthEm = Math.max(0, pen - spacing);
  return {
    placements,
    widthEm,
    topEm: topEm || 0.72 * scale,
    bottomEm: bottomEm || 0.06 * scale,
    missing: Array.from(missingSet),
  };
}

/** Convert an opentype.js Path (quadratic) to cubic bezier `d`, scaled to em units. */
function pathToBezier(path: OpenTypePath): string {
  const k = 1 / UPEM;
  const parts: string[] = [];
  const cmds = path.commands;
  for (const c of cmds) {
    if (c.type === "M") {
      parts.push(`M${r(c.x * k)} ${r(c.y * k)}`);
    } else if (c.type === "L") {
      parts.push(`L${r(c.x * k)} ${r(c.y * k)}`);
    } else if (c.type === "C") {
      parts.push(
        `C${r(c.x1 * k)} ${r(c.y1 * k)} ${r(c.x2 * k)} ${r(c.y2 * k)} ${r(c.x * k)} ${r(c.y * k)}`
      );
    } else if (c.type === "Q") {
      const cx = c.x1;
      const cy = c.y1;
      const x = c.x;
      const y = c.y;
      // quadratic -> cubic control points
      const c1x = c.px + (2 / 3) * (cx - c.px);
      const c1y = c.py + (2 / 3) * (cy - c.py);
      const c2x = x + (2 / 3) * (cx - x);
      const c2y = y + (2 / 3) * (cy - y);
      parts.push(
        `C${r(c1x * k)} ${r(c1y * k)} ${r(c2x * k)} ${r(c2y * k)} ${r(x * k)} ${r(y * k)}`
      );
    } else if (c.type === "Z") {
      parts.push("Z");
    }
  }
  return parts.join("");
}

function r(n: number): number {
  return Math.round(n * 10000) / 10000;
}

/* ------------------------------------------------------------------ *
 * Document
 * ------------------------------------------------------------------ */

export interface SpecimenInput {
  text: string;
  size: number; // cap height in px @300dpi (24..144)
  tracking: number; // em/1000 (-20..40)
  leading: number; // percent of size (80..140)
}

export interface SpecimenResult {
  styleId: LetteringStyleId;
  /** single-line SVG (transparent, paths only) */
  svg: string;
  /** bounding box in px at 300 dpi */
  widthPx: number;
  heightPx: number;
  /** ink width in mm for the calibration readout */
  widthMm: number;
  missing: string[];
}

const DPI = 300;
const MM_PER_IN = 25.4;
const PX_PER_MM = DPI / MM_PER_IN; // 11.811

export function pxToMm(px: number): number {
  return px / PX_PER_MM;
}

export function mmToPx(mm: number): number {
  return mm * PX_PER_MM;
}

export async function renderSpecimen(
  styleId: LetteringStyleId,
  input: SpecimenInput
): Promise<SpecimenResult> {
  const def = LETTERING_STYLES.find((s) => s.id === styleId)!;
  const layout = await layoutLine(styleId, input.text, input.tracking);

  // font-size in px so the cap height equals input.size
  const fontSizePx = input.size / (layout.topEm || 0.7);
  const emScale = fontSizePx; // 1 em unit -> px
  const baseline = layout.topEm * emScale;
  const heightPx = Math.ceil(baseline + layout.bottomEm * emScale + 6);
  const widthPx = Math.ceil(layout.widthEm * emScale + 6);

  const parts: string[] = [];
  for (const g of layout.placements) {
    const tx = 3 + g.x * emScale;
    const ty = baseline;
    const s = emScale / UPEM;
    parts.push(
      `<path d="${g.path}" transform="translate(${r(tx)} ${r(ty)}) scale(${r(s)} ${r(-s)})"${
        def.stroke > 0
          ? ` fill="none" stroke="#000000" stroke-width="${r(
              def.stroke / s
            )}" stroke-linejoin="round"`
          : ` fill="#000000"`
      }/>`
    );
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthPx}" height="${heightPx}" ` +
    `viewBox="0 0 ${widthPx} ${heightPx}">` +
    `<g fill="#000000">${parts.join("")}</g></svg>`;

  return {
    styleId,
    svg,
    widthPx,
    heightPx,
    widthMm: pxToMm(widthPx),
    missing: layout.missing,
  };
}

/* ------------------------------------------------------------------ *
 * Exports
 * ------------------------------------------------------------------ */

export interface ExportResult {
  blob: Blob;
  filename: string;
  mime: string;
  /** self-check lines, already localized by the caller */
  widthMm: number;
}

async function svgToPngBlob(svg: string, width: number, height: number): Promise<Blob> {
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    const img = new Image();
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("svg-load-failed"));
      img.src = url;
    });
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("canvas-unavailable");
    ctx.clearRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0);
    const blob = await new Promise<Blob | null>((res) =>
      canvas.toBlob(res, "image/png")
    );
    if (!blob) throw new Error("png-encode-failed");
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function exportPng(
  result: SpecimenResult,
  text: string
): Promise<ExportResult> {
  const blob = await svgToPngBlob(result.svg, result.widthPx, result.heightPx);
  return {
    blob,
    filename: safeName(text) + ".png",
    mime: "image/png",
    widthMm: result.widthMm,
  };
}

export function exportSvg(result: SpecimenResult, text: string): ExportResult {
  return {
    blob: new Blob([result.svg], { type: "image/svg+xml;charset=utf-8" }),
    filename: safeName(text) + ".svg",
    mime: "image/svg+xml",
    widthMm: result.widthMm,
  };
}

export async function exportPdf(
  result: SpecimenResult,
  text: string
): Promise<ExportResult> {
  const png = await svgToPngBlob(result.svg, result.widthPx, result.heightPx);
  const pngBytes = new Uint8Array(await png.arrayBuffer());
  const wMm = result.widthMm;
  const hMm = pxToMm(result.heightPx);
  const blob = buildPdf(pngBytes, wMm, hMm);
  return {
    blob,
    filename: safeName(text) + ".pdf",
    mime: "application/pdf",
    widthMm: wMm,
  };
}

function safeName(text: string): string {
  const base = text.trim().replace(/[^\w-]+/g, "-").replace(/^-+|-+$/g, "");
  return (base || "lettering").slice(0, 48).toLowerCase();
}

/* ------------------------------------------------------------------ *
 * Minimal PDF 1.4 writer: one page, one raster image, mm-accurate box
 * ------------------------------------------------------------------ */

function buildPdf(png: Uint8Array, widthMm: number, heightMm: number): Blob {
  const enc = new TextEncoder();
  const wPt = (widthMm / MM_PER_IN) * 72;
  const hPt = (heightMm / MM_PER_IN) * 72;
  // A4 page, artwork centred
  const pageW = 595.276;
  const pageH = 841.89;
  const x = (pageW - wPt) / 2;
  const y = (pageH - hPt) / 2;

  const objects: Uint8Array[] = [];
  const add = (s: string | Uint8Array) => {
    objects.push(typeof s === "string" ? enc.encode(s) : s);
  };

  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("<< /Type /Pages /Kids [3 0 R] /Count 1 >>");
  add(
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${r(pageW)} ${r(pageH)}] ` +
      `/Resources << /XObject << /Im0 5 0 R >> >> /Contents 4 0 R >>`
  );
  const content =
    `q ${r(wPt)} 0 0 ${r(hPt)} ${r(x)} ${r(y)} cm /Im0 Do Q\n`;
  add(`<< /Length ${content.length} >>\nstream\n${content}endstream`);
  add(
    `<< /Type /XObject /Subtype /Image /Width ${Math.round(
      (widthMm / MM_PER_IN) * 300
    )} /Height ${Math.round((heightMm / MM_PER_IN) * 300)} ` +
      `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode ` +
      `/Length ${png.length} >>\nstream\n`
  );
  const imgObjIdx = objects.length - 1;

  // Assemble with byte-accurate offsets
  const chunks: Uint8Array[] = [];
  let offset = 0;
  const offsets: number[] = [];
  const pushChunk = (b: Uint8Array) => {
    chunks.push(b);
    offset += b.length;
  };
  pushChunk(enc.encode("%PDF-1.4\n"));
  for (let i = 0; i < objects.length; i++) {
    offsets.push(offset);
    pushChunk(enc.encode(`${i + 1} 0 obj\n`));
    pushChunk(objects[i]);
    if (i === imgObjIdx) {
      // binary image payload goes right after its object header, then closes
      pushChunk(png);
      pushChunk(enc.encode("\nendstream"));
    }
    pushChunk(enc.encode("\nendobj\n"));
  }
  const xrefStart = offset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) {
    xref += `${String(o).padStart(10, "0")} 00000 n \n`;
  }
  xref += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  pushChunk(enc.encode(xref));

  return new Blob(chunks as BlobPart[], { type: "application/pdf" });
}
