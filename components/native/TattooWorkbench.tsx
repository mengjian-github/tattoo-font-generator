"use client";

/**
 * The site's tool: the lettering workbench. One bounded panel — the words,
 * the sample action, the settings that matter, the export actions and the four
 * style cards where the result appears. Everything renders and exports on the
 * visitor's device; nothing is sent anywhere.
 */

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { capabilityRunners } from "@/lib/capabilities";

import {
  LETTERING_STYLES,
  SAMPLE_TEXT,
  exportPdf,
  exportPng,
  exportSvg,
  loadFont,
  renderSpecimen,
  type LetteringStyleId,
  type SpecimenResult,
} from "@/lib/lettering";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";

type Status = { kind: "idle" | "loading" | "ready" | "render-error" | "exporting" | "done" | "error"; message: string };

const SIZE_MIN = 24;
const SIZE_MAX = 144;
const TRACK_MIN = -20;
const TRACK_MAX = 40;

function svgDataUri(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function blobSize(blob: Blob): string {
  const kb = blob.size / 1024;
  return kb >= 1024 ? `${(kb / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(kb))} KB`;
}

function formatBytes(name: string, size: string, t: UiStrings): string {
  return formatMessage(t.downloadDone, { name, size });
}

export default function TattooWorkbench({ s }: { s: UiStrings }) {
  const t = s;
  const [text, setText] = useState("");
  const [size, setSize] = useState(72);
  const [tracking, setTracking] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [unit, setUnit] = useState<"cm" | "in">("cm");
  const [more, setMore] = useState(false);
  const [leading, setLeading] = useState(100);
  const [widthMm, setWidthMm] = useState(120);
  const [paper, setPaper] = useState<"A4" | "Letter">("A4");
  const [results, setResults] = useState<Record<string, SpecimenResult>>({});
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: "idle", message: t.statusLoadingFonts });
  const [checks, setChecks] = useState<string[]>([]);
  const fontsReady = useRef(false);
  const runId = useRef(0);

  const renderAll = useCallback(async () => {
    const id = ++runId.current;
    const words = text.trim();
    if (!words) {
      setResults({});
      return;
    }
    try {
      // The declared capability runner renders every style first; the workbench
      // keeps its SVG cards from the same lettering engine for display.
      const run = await capabilityRunners["tattoo-lettering-workbench"](
        {
          text: words,
          size: String(size),
          spacing: String(tracking),
          mirror: mirror ? "on" : "off",
          width: String(unit === "cm" ? widthMm / 10 : +(widthMm / 25.4).toFixed(2)),
          unit,
          paper,
        },
        { params: {} },
      );
      if (run.status === "error") {
        if (id !== runId.current) return;
        setStatus({ kind: "error", message: t.statusRenderError });
        return;
      }
      const next: Record<string, SpecimenResult> = {};
      for (const style of LETTERING_STYLES) {
        await loadFont(style.id);
        const result = await renderSpecimen(style.id, {
          text: words,
          size,
          tracking,
          leading,
        });
        next[style.id] = result;
      }
      if (id !== runId.current) return;
      fontsReady.current = true;
      setResults(next);
      setStatus({ kind: "ready", message: t.statusReady });
    } catch {
      if (id !== runId.current) return;
      setStatus({ kind: "error", message: t.statusRenderError });
    }
  }, [text, size, tracking, leading, mirror, unit, widthMm, paper, t]);

  useEffect(() => {
    void renderAll();
  }, [renderAll]);

  const missing = useMemo(() => {
    const chars = new Set<string>();
    for (const r of Object.values(results)) for (const ch of r.missing) chars.add(ch);
    return Array.from(chars);
  }, [results]);

  const widthTooSmall = widthMm > (paper === "A4" ? 210 : 215.9) - 20;

  function applySample() {
    if (text.trim() === SAMPLE_TEXT) {
      setText("");
      return;
    }
    setText(SAMPLE_TEXT);
  }

  async function exportOne(styleId: LetteringStyleId, kind: "png" | "svg" | "pdf") {
    const words = text.trim();
    if (!words || busy) return;
    const result = results[styleId];
    if (!result) {
      setStatus({ kind: "error", message: t.statusExportError });
      return;
    }
    setBusy(true);
    setStatus({ kind: "exporting", message: t.statusExporting });
    try {
      const out =
        kind === "png" ? await exportPng(result, words)
        : kind === "svg" ? exportSvg(result, words)
        : await exportPdf(result, words);
      const url = URL.createObjectURL(out.blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = out.filename;
      a.click();
      URL.revokeObjectURL(url);
      const lines: string[] = [];
      if (kind === "png") lines.push(t.checkPngPass);
      if (kind === "svg") lines.push(t.checkSvgPass);
      if (kind === "pdf")
        lines.push(
          formatMessage(t.checkPdfPass, { width: String(Math.round(out.widthMm)) })
        );
      setChecks(lines);
      setStatus({
        kind: "done",
        message: formatBytes(out.filename, blobSize(out.blob), t),
      });
    } catch {
      setStatus({ kind: "error", message: t.statusExportError });
    } finally {
      setBusy(false);
    }
  }

  const words = text.trim();
  const readout = results[LETTERING_STYLES[0].id];

  return (
    <div className="ss-tool" data-capability="tattoo-lettering-workbench" data-operation="render-lettering">
      <h2>{t.wbHeading}</h2>
      <p role="status" aria-live="polite" className="ss-tool-status">{status.message}</p>

      <div className="ss-tool-inputs">
        <label htmlFor="wb-text">{t.labelLettering}</label>
        <div className="ss-cluster">
          <input
            id="wb-text"
            type="text"
            data-tool-input="text"
            value={text}
            maxLength={60}
            placeholder={t.placeholderLettering}
            onChange={(e) => setText(e.target.value)}
          />
          <button type="button" className="ss-btn" onClick={applySample}>
            {words === SAMPLE_TEXT ? t.undoSample : t.trySample}
          </button>
        </div>
      </div>

      <div className="ss-tool-controls">
        <label htmlFor="wb-size">{t.labelSize} ({t.sizeUnit})</label>
        <input id="wb-size" type="range" data-tool-input="size" min={SIZE_MIN} max={SIZE_MAX} value={size}
          onChange={(e) => setSize(Number(e.target.value))} />
        <label htmlFor="wb-spacing">{t.labelSpacing} ({t.spacingUnit})</label>
        <input id="wb-spacing" type="range" data-tool-input="spacing" min={TRACK_MIN} max={TRACK_MAX} value={tracking}
          onChange={(e) => setTracking(Number(e.target.value))} />
        <label htmlFor="wb-mirror">Mirror</label>
        <select id="wb-mirror" data-tool-input="mirror" value={mirror ? "on" : "off"}
          onChange={(e) => setMirror(e.target.value === "on")}>
          <option value="off">{t.mirrorOff}</option>
          <option value="on">{t.mirrorOn}</option>
        </select>
        <button type="button" className="ss-btn" aria-expanded={more}
          onClick={() => setMore((m) => !m)}>
          {more ? t.lessOptions : t.moreOptions}
        </button>
      </div>

      {more ? (
        <div className="ss-tool-more">
          <label htmlFor="wb-width">{t.labelWidth} ({unit === "cm" ? "cm" : "in"})</label>
          <input id="wb-width" type="number" data-tool-input="width" min={unit === "cm" ? 3 : 1.2}
            max={unit === "cm" ? 21 : 8.5} step={unit === "cm" ? 0.5 : 0.25}
            value={unit === "cm" ? +(widthMm / 10).toFixed(1) : +(widthMm / 25.4).toFixed(2)}
            onChange={(e) => {
              const v = Number(e.target.value);
              if (!Number.isFinite(v)) return;
              setWidthMm(unit === "cm" ? v * 10 : v * 25.4);
            }} />
          <label htmlFor="wb-unit">Units</label>
          <select id="wb-unit" data-tool-input="unit" value={unit}
            onChange={(e) => setUnit(e.target.value as "cm" | "in")}>
            <option value="cm">cm</option>
            <option value="in">inch</option>
          </select>
          <label htmlFor="wb-paper">{t.labelPaper}</label>
          <select id="wb-paper" data-tool-input="paper" value={paper} onChange={(e) => setPaper(e.target.value as "A4" | "Letter")}>
            <option value="A4">{t.paperA4}</option>
            <option value="Letter">{t.paperLetter}</option>
          </select>
          {widthTooSmall ? (
            <p className="ss-note">{formatMessage(t.paperTooSmall, { paper: paper === "A4" ? t.paperA4 : t.paperLetter, width: String(widthMm) })}</p>
          ) : null}
          <p className="ss-note">{t.calibrationCaption}</p>
        </div>
      ) : null}

      <div className="ss-tool-results" role="group" aria-label={t.resultLabel}>
        {LETTERING_STYLES.map((style) => {
          const result = results[style.id];
          return (
            <figure key={style.id} className="ss-card" data-mirror={mirror ? "on" : "off"}>
              <figcaption>{style.sample}</figcaption>
              <div className="ss-card-body" style={{ transform: mirror ? "scaleX(-1)" : undefined }}>
                {result ? (
                  <img src={svgDataUri(result.svg)} alt={`${style.sample}: ${words}`} width={result.widthPx} height={result.heightPx} />
                ) : (
                  <p className="ss-note">{t.statusLoadingFonts}</p>
                )}
              </div>
              {result ? (
                <p className="ss-note">{formatMessage(t.cardWidth, { width: String(Math.round(result.widthMm)) })}</p>
              ) : null}
              <div className="ss-cluster">
                <button type="button" className="ss-btn" disabled={busy || !words}
                  onClick={() => void exportOne(style.id, "png")}>{t.exportPng}</button>
                <button type="button" className="ss-btn" disabled={busy || !words}
                  onClick={() => void exportOne(style.id, "svg")}>{t.exportSvg}</button>
                <button type="button" className="ss-btn" disabled={busy || !words}
                  onClick={() => void exportOne(style.id, "pdf")}>{t.exportPdf}</button>
              </div>
            </figure>
          );
        })}
      </div>

      {readout ? (
        <p className="ss-readout">
          {formatMessage(t.readout, {
            width: String(Math.round(readout.widthMm)),
            size: String(size),
            spacing: String(tracking),
            mirror: mirror ? t.statusMirrorOn : t.statusMirrorOff,
          })}
        </p>
      ) : null}

      {missing.length ? (
        <p className="ss-note">
          {formatMessage(t.missingGlyph, { chars: missing.join(" ") })} {t.glyphFallback}
        </p>
      ) : null}

      {checks.length ? (
        <ul className="ss-checks">
          {checks.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
