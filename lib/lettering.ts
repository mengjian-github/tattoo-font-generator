import { parse, type Font as OpenTypeFont } from "opentype.js";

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

// One set of absolute outline coordinates drives the specimen and each file.
// Font metrics use the font's own units. Coordinates from getPath already
// point down the page, so only the PDF needs its y-axis reversed.
const DPI = 300;
const MM = 25.4;
const PT = 72 / MM;
const pxPerPoint = DPI / 72;
type Command = { type: string; x: number; y: number; x1: number; y1: number; x2: number; y2: number };
export type Paper = "A4" | "Letter";
export type SpecimenResult = {
  styleId: LetteringStyleId;
  missing: string[];
  svg: string;
  widthPx: number;
  heightPx: number;
  ink: [number, number, number, number];
  pdfPaths: string;
  mirror: boolean;
};
export type Print = { paper: Paper; widthMm: number };
export type Kind = "png" | "svg" | "pdf";
export type ExportResult = { blob: Blob; filename: string };

function dec(n: number) {
  if (!Number.isFinite(n)) throw new Error("invalid-geometry");
  return String(Math.round(n * 100000) / 100000);
}

function contours(commands: Command[]) {
  let svg = "", pdf = "", x = 0, y = 0, mx = 0, my = 0;
  for (const c of commands) {
    const point = (a: number, b: number) => dec(a) + " " + dec(b);
    if (c.type === "Z") {
      svg += "Z";
      pdf += "h\n";
      x = mx;
      y = my;
      continue;
    }
    const p = point(c.x, c.y);
    if (c.type === "M" || c.type === "L") {
      if (c.type === "M") { mx = c.x; my = c.y; }
      svg += c.type + p;
      pdf += p + (c.type === "M" ? " m\n" : " l\n");
    } else if (c.type === "Q" || c.type === "C") {
      // A quadratic starts where the preceding path command ended.
      const u = c.type === "Q" ? point((x + 2*c.x1)/3, (y + 2*c.y1)/3) : point(c.x1,c.y1);
      const v = c.type === "Q" ? point((c.x + 2*c.x1)/3, (c.y + 2*c.y1)/3) : point(c.x2,c.y2);
      const coords = u + " " + v + " " + p;
      svg += "C" + coords;
      pdf += coords + " c\n";
    } else throw new Error("unknown-outline-command");
    x = c.x;
    y = c.y;
  }
  return { svg, pdf };
}

export async function renderSpecimen(styleId: LetteringStyleId, input: {
  text: string; size: number; tracking: number; mirror: boolean;
}): Promise<SpecimenResult> {
  const { font } = await loadFont(styleId);
  const size = input.size * pxPerPoint;
  const scale = size / font.unitsPerEm;
  const missing = new Set<string>();
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  let cursor = 0, svgPaths = "", pdfPaths = "";
  let previous: ReturnType<typeof font.charToGlyph> | undefined;
  for (const ch of input.text) {
    if (!font.charToGlyphIndex(ch)) {
      missing.add(ch);
      // Keep a visible space at an unsupported position. Never substitute
      // another glyph and never let this incomplete preview be saved.
      cursor += size * .7;
      previous = undefined;
      continue;
    }
    const glyph = font.charToGlyph(ch);
    if (previous) {
      const kern = font.getKerningValue(previous, glyph);
      cursor += (Number.isFinite(kern) ? kern * scale : 0) + input.tracking * pxPerPoint;
    }
    const path = glyph.getPath(cursor, 0, size);
    if (path.commands.length) {
      const box = path.getBoundingBox();
      left = Math.min(left, box.x1); top = Math.min(top, box.y1);
      right = Math.max(right, box.x2); bottom = Math.max(bottom, box.y2);
      const d = contours(path.commands);
      svgPaths += '<path d="' + d.svg + '"/>';
      pdfPaths += d.pdf + "f\n";
    } else if (ch.trim()) missing.add(ch);
    cursor += (glyph.advanceWidth ?? font.unitsPerEm) * scale;
    previous = glyph;
  }
  const ink: [number,number,number,number] = [left,top,right,bottom];
  if (!(right > left && bottom > top)) {
    return { styleId, missing: [...missing], svg: "", widthPx: 0, heightPx: 0, ink, pdfPaths: "", mirror: input.mirror };
  }
  const widthPx = Math.ceil(right-left)+8, heightPx = Math.ceil(bottom-top)+8;
  const tx = input.mirror ? widthPx - 4 + left : 4-left;
  const transform = 'translate(' + dec(tx) + ' ' + dec(4-top) + ')' + (input.mirror ? " scale(-1 1)" : "");
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + widthPx + '" height="' + heightPx +
    '" viewBox="0 0 ' + widthPx + ' ' + heightPx + '"><g fill="black" transform="' + transform +
    '">' + svgPaths + '</g></svg>';
  return { styleId, svg, widthPx, heightPx, missing: [...missing], ink, pdfPaths, mirror: input.mirror };
}

function svgContent(spec: SpecimenResult): string {
  const xml = new DOMParser().parseFromString(spec.svg, "image/svg+xml");
  if (xml.documentElement.localName !== "svg" || !xml.querySelector("path") ||
      xml.querySelector("parsererror") || /NaN|Infinity/.test(spec.svg) ||
      Array.from(xml.querySelectorAll("*")).some((e) => !["svg","g","path"].includes(e.localName))) {
    throw new Error("invalid-vector");
  }
  return spec.svg;
}

function crc(chunk: Uint8Array) {
  let n = 0xffffffff;
  for (const byte of chunk) {
    n ^= byte;
    for (let bit=0; bit<8; bit++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  }
  return (n ^ 0xffffffff) >>> 0;
}

function printResolution(bytes: Uint8Array): Blob {
  const chunk = new Uint8Array(21), view = new DataView(chunk.buffer);
  view.setUint32(0, 9);
  chunk.set([112,72,89,115],4); // pHYs
  const density = Math.round(DPI * 1000 / MM);
  view.setUint32(8, density); view.setUint32(12, density); chunk[16] = 1;
  view.setUint32(17, crc(chunk.subarray(4,17)));
  const parts: Uint8Array[] = [bytes.slice(0,33), chunk];
  const input = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i=33; i+12<=bytes.length;) {
    const end = i+12+input.getUint32(i);
    if (end > bytes.length) throw new Error("invalid-chunk");
    if (input.getUint32(i+4) !== 0x70485973) parts.push(bytes.slice(i,end));
    i = end;
  }
  return new Blob(parts as BlobPart[], { type:"image/png" });
}

async function pngFile(spec: SpecimenResult) {
  const { widthPx: w, heightPx: h } = spec;
  if (w > 16384 || h > 16384 || w*h > 16000000) throw new Error("raster-too-large");
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svgContent(spec)], {type:"image/svg+xml"}));
  try {
    img.src = url;
    await img.decode();
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext("2d", {willReadFrequently:true});
    if (!ctx) throw new Error("canvas");
    ctx.drawImage(img, 0, 0);
    const stream = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!stream) throw new Error("png");
    const blob = printResolution(new Uint8Array(await stream.arrayBuffer()));
    const header = new DataView(await blob.slice(0,54).arrayBuffer());
    if (header.getUint32(16)!==w || header.getUint32(20)!==h ||
        header.getUint32(41)!==11811 || header.getUint32(45)!==11811 || header.getUint8(49)!==1) throw new Error("density");
    const decoded = await createImageBitmap(blob);
    try {
      ctx.clearRect(0,0,w,h);
      ctx.drawImage(decoded,0,0);
      const pixels = ctx.getImageData(0,0,w,h).data;
      let ink = 0;
      for (let i=3; i<pixels.length; i+=4) if (pixels[i]) ink++;
      if (!ink || pixels[3]!==0) throw new Error("empty-or-opaque");
    } finally { decoded.close(); }
    return blob;
  } finally { URL.revokeObjectURL(url); }
}

export function fits(spec: SpecimenResult, print: Print) {
  const [left,top,right,bottom] = spec.ink;
  const width = print.widthMm;
  const [w,h] = print.paper === "Letter" ? [215.9,279.4] : [210,297];
  return !!spec.svg && Number.isFinite(width) && width >= 1 && width <= w-20+1e-6 && (bottom-top)*width/(right-left) <= h-40;
}

// True outline PDF. The print width applies to actual ink, excluding the
// transparent border on the PNG. A separate 100 mm rule never scales.
function pdfFile(spec: SpecimenResult, print: Print) {
  if (!fits(spec,print)) throw new Error("paper");
  const [left,top,right,bottom] = spec.ink;
  const width = print.widthMm * PT, ratio = width / (right-left);
  const [pw,ph] = print.paper === "Letter" ? [612,792] : [210*PT,297*PT];
  const x = (pw - width)/2 + (spec.mirror ? right : -left)*ratio;
  const y = ph/2 + 10*PT + (top+bottom)*ratio/2;
  const ink = [spec.mirror?-ratio:ratio,0,0,-ratio,x,y].map(dec).join(" ");
  const bar = ((pw-100*PT)/2), base = 15*PT;
  const rule = [dec(bar),dec(base),"m",dec(bar+100*PT),dec(base),"l S"].join(" ");
  const stream = "q " + ink + " cm\n" + spec.pdfPaths + "Q\n0.85 w 0 J " + rule + "\n";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 " + dec(pw) + " " + dec(ph) + "] /Resources << >> /Contents 4 0 R >>",
    "<< /Length " + stream.length + " >>\nstream\n" + stream + "endstream",
  ];
  // Only ASCII geometry is written, so string lengths are byte offsets.
  let body = "%PDF-1.4\n", entries = "0000000000 65535 f \n";
  objects.forEach((object,index) => {
    entries += String(body.length).padStart(10,"0") + " 00000 n \n";
    body += String(index+1) + " 0 obj\n" + object + "\nendobj\n";
  });
  const offset = body.length;
  body += "xref\n0 5\n" + entries + "trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n" + offset + "\n%%EOF\n";
  const matrix = body.match(/stream\nq ([-\d.]+) 0 0 ([-\d.]+) [-\d.]+ [-\d.]+ cm/);
  const measure = body.match(/0 J ([\d.]+) [\d.]+ m ([\d.]+) [\d.]+ l S/);
  if (!matrix || !measure || Math.abs(Math.abs(Number(matrix[1]))*(right-left)-width) > .05 ||
      Math.abs(Number(measure[2])-Number(measure[1])-100*PT) > .001 || !body.includes("f\n")) throw new Error("print-scale");
  return new Blob([body], {type:"application/pdf"});
}

export async function makeFile(spec: SpecimenResult, words: string, kind: Kind, print: Print): Promise<ExportResult> {
  if (!spec.svg || spec.missing.length) throw new Error("missing-glyph");
  const blob = kind === "png" ? await pngFile(spec) : kind === "svg"
    ? new Blob([svgContent(spec)], {type:"image/svg+xml"})
    : pdfFile(spec, print);
  const name = words.replace(/[^a-z0-9_-]+/gi,"-").replace(/^-|-$/g,"").slice(0,45) || "lettering";
  return { blob, filename: name + "-" + spec.styleId + (spec.mirror?"-mirrored":"") + "." + kind };
}

