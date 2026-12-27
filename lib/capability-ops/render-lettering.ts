import { LETTERING_STYLES, renderSpecimen } from "@/lib/lettering";
import type {
  CapabilityResult,
  CapabilityRunContext,
  CapabilityValue,
} from "../capability-runtime";

// Renders the visitor's lettering in every style the workbench carries and
// reports each style's measured ink width, so the visitor can compare the
// result against the stencil width they set before they print.

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

export async function renderLetteringSet(values: Record<string, CapabilityValue>) {
  const text = typeof values.text === "string" ? values.text : "";
  const size = clamp(Number(values.size) || 60, 20, 120);
  const spacing = clamp(Number(values.spacing) || 0, -20, 40);
  const results: { specimen: Awaited<ReturnType<typeof renderSpecimen>>; styleId: string; widthMm: number; missing: string[] }[] = [];
  for (const style of LETTERING_STYLES) {
    const specimen = await renderSpecimen(style.id, { text, size, tracking: spacing, mirror: values.mirror === "on" });
    results.push({ specimen, styleId: style.id, widthMm: (specimen.ink[2]-specimen.ink[0])*25.4/300, missing: specimen.missing });
  }
  return results;
}

export async function run(
  values: Record<string, CapabilityValue>,
  _context: CapabilityRunContext,
): Promise<CapabilityResult & {cards?: Awaited<ReturnType<typeof renderSpecimen>>[]}> {
  const text = typeof values.text === "string" ? values.text.trim() : "";
  if (!text) return { status: "empty", message: "Type the words to letter first." };

  const unit = values.unit === "in" ? "in" : "cm";
  const unitValue = Number(values.width);
  const widthMm = clamp(
    Number.isFinite(unitValue) ? (unit === "in" ? unitValue * 25.4 : unitValue * 10) : 120,
    30,
    215,
  );

  const rendered = await renderLetteringSet(values);
  const diagnostics = rendered.map((entry) => ({
    label: entry.styleId,
    value: `${entry.widthMm.toFixed(1)} mm${entry.missing.length ? " — missing glyphs: " + entry.missing.join(", ") : ""}`,
  }));

  const widest = Math.max(...rendered.map((entry) => entry.widthMm));
  return {
    status: "success", cards: rendered.map(r=>r.specimen),
    text: `${rendered.length} styles rendered`,
    diagnostics: [
      ...diagnostics,
      { label: "Target stencil width", value: `${widthMm.toFixed(0)} mm` },
      { label: "Widest style", value: `${widest.toFixed(1)} mm` },
    ],
  };
}
