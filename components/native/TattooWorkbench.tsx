"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  LETTERING_STYLES, SAMPLE_TEXT, fits, makeFile,
  type Kind, type Paper, type SpecimenResult,
} from "@/lib/lettering";
import { formatMessage, type UiStrings } from "@/lib/ui-strings";
import { track } from "@/lib/shipsite-events";

type State = "idle" | "working" | "success" | "error";

// Funnel step "used the tool": reported once per visitor on the first
// successful lettering run. The flag lives in localStorage; without storage
// the module-level marker still prevents double reports in this page load.
// The payload carries no lettering input; the event pipeline (track) attaches
// the attempt_id itself because the name starts with task_.
const USED_TOOL_KEY = "shipsite_used_tool";
let usedToolSent = false;
function trackUsedToolOnce() {
  if (usedToolSent) return;
  try {
    if (typeof localStorage !== "undefined" && localStorage.getItem(USED_TOOL_KEY)) {
      usedToolSent = true;
      return;
    }
    localStorage.setItem(USED_TOOL_KEY, "1");
  } catch { /* storage unavailable: module marker still limits to once per load */ }
  usedToolSent = true;
  track("task_used_tool", {});
}

import {capabilityRunners} from "@/lib/capabilities";
export default function TattooWorkbench({ s: t }: { s: UiStrings }) {
  const [text, setText] = useState("");
  const [size, setSize] = useState(72);
  const [tracking, setTracking] = useState(0);
  const [mirror, setMirror] = useState(false);
  const [width, setWidth] = useState("12");
  const [unit, setUnit] = useState("cm");
  const [paper, setPaper] = useState<Paper>("A4");
  const [results, setResults] = useState<SpecimenResult[]>([]);
  const [state, setState] = useState<State>("idle");
  const [status, setStatus] = useState(t.exportNotReady as string);
  const [saving, setSaving] = useState(false);
  const [checks, setChecks] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const active = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const oldText = useRef("");
  const words = text.trim() ? text : "";
  const widthMm = Number(width) * (unit === "in" ? 25.4 : 10);
  const canPrint = Number.isFinite(widthMm) && widthMm >= 1 && widthMm <= (paper === "A4" ? 190 : 195.9) + 1e-6;

  const renderAll = useCallback(async () => {
    if (timer.current) clearTimeout(timer.current);
    const current = ++active.current;
    setChecks([]);
    setSaving(false);
    if (!words) {
      setState("idle");
      setResults([]);
      setStatus(t.exportNotReady);
      return;
    }
    setState("working");
    setStatus(t.statusLoadingFonts);
    try {
      const response = await capabilityRunners["tattoo-lettering-workbench"](
        {text:words,size:String(size),spacing:String(tracking),mirror:mirror?"on":"off",width:String(width),unit,paper},
        {params:{}}
      );
      if(response.status !== "success" || !("cards" in response) || !Array.isArray(response.cards)) throw new Error("Lettering failed");
      const cards = response.cards as SpecimenResult[];

      if (active.current !== current) return;
      setResults(cards);
      const first = cards.find((card) => card.svg && !card.missing.length);
      if (!first) {
        setStatus(t.glyphFallback);
        setState(cards.some((card) => !!card.svg) ? "success" : "error");
        return;
      }
      // Build and inspect real files in memory. The visitor controls saving.
      const verdicts: string[] = [];
      for (const kind of ["png", "svg", "pdf"] as const) {
        if (kind === "pdf" && !fits(first, {widthMm, paper})) continue;
        try {
          await makeFile(first, words, kind, { widthMm, paper });
          if (active.current !== current) return;
          verdicts.push(kind === "png" ? t.checkPngPass : kind === "svg" ? t.checkSvgPass :
            formatMessage(t.checkPdfPass, {width:widthMm.toFixed(1)}));
        } catch {
          verdicts.push(kind.toUpperCase() + " · " + t.statusExportError);
        }
      }
      if (active.current !== current) return;
      setChecks(verdicts);
      const error = verdicts.some((line) => line.includes(t.statusExportError));
      setState(error ? "error" : "success");
      setStatus(error ? t.statusExportError : cards.every((c)=>c.svg && !c.missing.length) ? t.statusReady : t.glyphFallback);
      if (!error) trackUsedToolOnce();
    } catch {
      if (active.current !== current) return;
      setResults([]);
      setStatus(t.statusRenderError);
      setState("error");
    }
  }, [words, size, tracking, mirror, widthMm, width, unit, paper, t]);

  useEffect(() => {
    if (words) timer.current = setTimeout(renderAll, 160);
    return () => { clearTimeout(timer.current); active.current++; };
  }, [renderAll, words, revision]);

  // "Try this name" chips elsewhere on the page load their text into the input.
  useEffect(() => {
    const onSetText = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail !== "string" || !detail) return;
      edit();
      setText(detail);
    };
    window.addEventListener("workbench-set-text", onSetText);
    return () => window.removeEventListener("workbench-set-text", onSetText);
  }, []);

  function edit() {
    setRevision((n) => n + 1);
    active.current++;
    clearTimeout(timer.current);
    setResults([]);
    setChecks([]);
    setSaving(false);
    setStatus("");
    setState("idle");
  }

  function useSample() {
    edit();
    if (text === SAMPLE_TEXT) setText(oldText.current);
    else { oldText.current = text; setText(SAMPLE_TEXT); }
  }

  function triggerFile(f: { blob: Blob; filename: string }) {
    const link = document.createElement("a");
    const url = URL.createObjectURL(f.blob);
    link.href = url;
    link.download = f.filename;
    track("export", { format: (f.filename.split(".").pop() || "file").toLowerCase() });
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    return formatMessage(t.downloadDone, {name:f.filename, size:Math.ceil(f.blob.size/1024) + " KB"});
  }

  async function save(spec: SpecimenResult, kind: Kind) {
    if (!spec.svg || spec.missing.length || saving || state === "working") return;
    const id = ++active.current;
    setSaving(true);
    setStatus(t.statusExporting);
    try {
      const f = await makeFile(spec, words, kind, { widthMm, paper });
      if (id !== active.current) return;
      setStatus(triggerFile(f));
    } catch {
      if (id === active.current) setStatus(t.statusExportError);
    } finally {
      if (id === active.current) setSaving(false);
    }
  }

  // One action per non-first style: builds and saves all three formats together.
  async function saveAll(spec: SpecimenResult) {
    if (!spec.svg || spec.missing.length || saving || state === "working") return;
    const id = ++active.current;
    setSaving(true);
    setStatus(t.statusExporting);
    try {
      let last = "";
      for (const kind of ["png", "svg", "pdf"] as const) {
        if (kind === "pdf" && !fits(spec, { widthMm, paper })) continue;
        const f = await makeFile(spec, words, kind, { widthMm, paper });
        if (id !== active.current) return;
        last = triggerFile(f);
      }
      if (id === active.current) setStatus(last);
    } catch {
      if (id === active.current) setStatus(t.statusExportError);
    } finally {
      if (id === active.current) setSaving(false);
    }
  }

  return (
    <section className="ss-tool wb-lettering" data-capability="tattoo-lettering-workbench" data-operation="tool-spec"
      data-state={state} aria-label={t.wbHeading}>
      <div className="wb-line">
        <div className="wb-field wb-words">
          <label htmlFor="wb-text">{t.labelLettering}</label>
          <input id="wb-text" data-tool-input="text" type="text" value={text} maxLength={60}
            placeholder={t.placeholderLettering} onChange={(e)=>{edit();setText(e.target.value);}} />
        </div>
        <button type="button" className="btn btn-secondary" data-shipsite-sample="trigger" onClick={useSample}>
          {text === SAMPLE_TEXT ? t.undoSample : t.trySample}
        </button>
      </div>
      <details className="wb-more">
        <summary>More options</summary>
        <div className="wb-settings">
          <div className="wb-field">
            <label htmlFor="wb-size">{t.labelSize} · {size} {t.sizeUnit}</label>
            <input id="wb-size" data-tool-input="size" type="range" min={20} max={120} value={size}
              onChange={(e)=>{edit();setSize(Number(e.target.value));}} />
          </div>
          <div className="wb-field">
            <label htmlFor="wb-spacing">{t.labelSpacing} · {tracking} {t.sizeUnit}</label>
            <input id="wb-spacing" data-tool-input="spacing" type="range" min={-4} max={20} value={tracking}
              onChange={(e)=>{edit();setTracking(Number(e.target.value));}} />
          </div>
          <div className="wb-field">
            <label htmlFor="wb-mirror">{t.labelMirror}</label>
            <select id="wb-mirror" data-tool-input="mirror" value={mirror ? "on":"off"}
              onChange={(e)=>{if ((e.target.value === "on")!==mirror) {edit();setMirror(e.target.value==="on");}}}>
              <option value="off">{t.mirrorOff}</option>
              <option value="on">{t.mirrorOn}</option>
            </select>
          </div>
          <div className="wb-field">
            <label htmlFor="wb-width">{t.labelWidth}</label>
            <input id="wb-width" data-tool-input="width" type="number" min={unit==="cm"?0.1:0.04} step="any"
              value={width} aria-invalid={!canPrint} onChange={(e)=>{edit();setWidth(e.target.value);}} />
          </div>
          <div className="wb-field">
            <label htmlFor="wb-unit">{t.labelUnit}</label>
            <select id="wb-unit" data-tool-input="unit" value={unit}
              onChange={(e)=>{if(e.target.value!==unit){edit();setUnit(e.target.value);}}}>
              <option value="cm">{t.unitCm}</option>
              <option value="in">{t.unitIn}</option>
            </select>
          </div>
        </div>
        <div className="wb-field">
          <label htmlFor="wb-paper">{t.labelPaper}</label>
          <select id="wb-paper" data-tool-input="paper" value={paper}
            onChange={(e)=>{if(e.target.value!==paper){edit();setPaper(e.target.value as Paper);}}}>
            <option value="A4">{t.paperA4}</option>
            <option value="Letter">{t.paperLetter}</option>
          </select>
        </div>
      </details>
      <div className="wb-line wb-submit">
        <button className="btn btn-primary" type="button" data-jtbd-action="tattoo-lettering-workbench"
          disabled={!words || saving} aria-disabled={!words || saving} onClick={()=>void renderAll()}>{t.headerCta}</button>
        <p role="status" aria-live="polite">{words ? status : t.exportNotReady}</p>
      </div>
      {!canPrint && <p className="wb-issue" role="alert">{t.paperTooSmall}</p>}
      {!!results.length && (
        <div className="wb-output" data-tool-output="lettering" data-shipsite-sample={text === SAMPLE_TEXT ? "true" : undefined}
          role="group" aria-label={t.resultLabel}>
          <h3 className="wb-caption">{words}</h3>
          <p className="ss-readout">
            {formatMessage(t.readout, {width:canPrint ? widthMm.toFixed(1) : "—",size:String(size),spacing:String(tracking),
              mirror:mirror ? t.statusMirrorOn : t.statusMirrorOff})}
          </p>
          <div className="specimens">
            {results.map((card,i)=>{
              const label = LETTERING_STYLES[i].sample;
              const printable = fits(card,{widthMm,paper});
              const blocked = saving || state === "working" || !card.svg || card.missing.length > 0;
              return (
                <figure key={card.styleId} className="specimen ss-card" data-mirror={mirror ? "on":"off"}>
                  <figcaption>{label}{mirror && card.svg && <strong> · {t.cardMirrored}</strong>}</figcaption>
                  {card.svg ? <div className="wb-ink">
                    <img alt={label+" · "+words} src={"data:image/svg+xml;charset=utf-8,"+encodeURIComponent(card.svg)}
                      width={Math.ceil(card.widthPx*96/300)} height={Math.ceil(card.heightPx*96/300)} />
                  </div> : null}
                  {card.missing.length>0 && <p role="alert" className="wb-issue">
                    {formatMessage(t.missingGlyph,{chars:card.missing.join(" ")})} {t.glyphFallback}
                  </p>}
                  {canPrint && !printable && card.svg && !card.missing.length && <p className="wb-issue">{t.paperTooSmall}</p>}
                  {i === 0 ? (
                    <div className="wb-downloads">
                      {(["png","svg","pdf"] as const).map(kind=>
                        <button type="button" key={kind} className="btn btn-secondary"
                          disabled={blocked || (kind === "pdf" && !printable)} onClick={()=>void save(card,kind)}>
                          {kind==="png"?t.exportPng:kind==="svg"?t.exportSvg:t.exportPdf}
                        </button>)}
                    </div>
                  ) : null}
                </figure>
              );
            })}
          </div>
          {results.length > 1 && (
            <details className="wb-more wb-export-more">
              <summary>{t.exportOtherStyles}</summary>
              <div className="wb-downloads">
                {results.slice(1).map((card,si)=>(
                  <button type="button" key={card.styleId} className="btn btn-secondary"
                    disabled={saving || state === "working" || !card.svg || card.missing.length > 0}
                    onClick={()=>void saveAll(card)}>
                    {formatMessage(t.exportOne, {style: LETTERING_STYLES[si+1].sample})}
                  </button>
                ))}
              </div>
            </details>
          )}
          {checks.length>0 && <ul className="export-checks ss-checks">{checks.map((check,i)=><li key={i}>{check}</li>)}</ul>}
          <p className="wb-measure">{t.calibrationCaption}</p>
        </div>
      )}
    </section>
  );
}
