// The words the site's own code writes, in every language the site serves.
// Page copy lives in content/*.json. Everything else a visitor reads comes
// from here: the tool's labels, states, errors and aria-labels, the chrome's
// own words. A component never writes a sentence inline.

/** Every string the site's code uses, in the primary language. */
const primary = {
  // Chrome
  skipToTool: "Skip to the workbench",
  brandName: "Tattoo Font Generator",
  brandTagline: "Four real lettering styles, one sheet",
  navHome: "Home",
  navSupport: "Support",
  navContact: "Contact",
  headerCta: "Generate lettering",
  menuOpen: "Open menu",
  menuClose: "Close menu",
  footerHeading: "Tattoo Font Generator",
  footerNote:
    "Everything renders and exports on your device. Nothing you type leaves this page.",
  footerCredit: "Free lettering workbench",
  footerRights: "All specimen faces are open-licensed fonts, credited in their files.",

  // Workbench labels
  wbHeading: "Your lettering workbench",
  labelLettering: "Your words",
  labelSize: "Size",
  labelSpacing: "Letter spacing",
  labelLeading: "Line height",
  labelMirror: "Mirror",
  labelWidth: "Print width",
  labelUnit: "Unit",
  labelPaper: "Paper",
  placeholderLettering: "Type a name, quote or date",
  mirrorOff: "Not mirrored",
  mirrorOn: "Mirrored for transfer",
  unitCm: "cm",
  unitIn: "in",
  paperA4: "A4",
  paperLetter: "Letter",
  sizeUnit: "pt",
  spacingUnit: "%",
  moreOptions: "More options",
  lessOptions: "Fewer options",
  exportAll: "Export PNG, SVG and PDF",
  exportAllBusy: "Preparing files…",
  exportPng: "PNG",
  exportSvg: "SVG",
  exportPdf: "PDF",
  exportGroup: "Export one format",
  exportOtherStyles: "Download the other three styles",
  exportOne: "{style}: PNG, SVG and PDF",
  exportNotReady: "Type your words first",
  trySample: "Try the sample: STAY BOLD",
  undoSample: "Restore my text",
  sampleInUse: "Sample restored",

  // Workbench states
  statusLoadingFonts: "Loading the four lettering styles…",
  statusFontsError:
    "The lettering styles could not load. Check your connection and press an export button to retry.",
  statusReady: "All four styles are ready.",
  statusExporting: "Building your print files on this device…",
  statusDone: "Files exported. Each export passed its self-check below.",
  statusExportError:
    "An export failed. Your text and settings are unchanged — press the export button again to retry.",
  statusRenderError:
    "The sheet could not be drawn from those characters. Change the words and it will render again.",
  statusMirrorOff: "not mirrored",
  statusMirrorOn: "mirrored",
  readout: "PDF width {width} mm · size {size} pt · spacing {spacing} pt · {mirror}",
  missingGlyph: "Missing glyph: {chars}",
  glyphFallback: "One or more characters are unavailable in this style. Edit your text or choose a different style.",
  cardMirrored: "Mirrored",
  cardWidth: "{width} mm",
  calibrationCaption: "Check the 100 mm line on the PDF at actual size. The print width applies to the PDF only.",
  paperTooSmall:
    "Use a positive print width that fits the paper with a 10 mm margin and space for the calibration line.",
  resultLabel: "Specimen sheet",

  // Export self-checks
  checkPngPass: "Self-check passed: 300 DPI, transparent background",
  checkPngFail: "Self-check failed: PNG background was not transparent",
  checkSvgPass: "Self-check passed: paths only, no font dependencies",
  checkSvgFail: "Self-check failed: the SVG still references a font",
  checkPdfPass: "Self-check passed: {width} mm wide, calibration line 100 mm",
  checkPdfFail:
    "Self-check failed: PDF placement measured {width} mm, expected {expected} mm",

  // Downloads
  downloadStart: "Saving {name}…",
  downloadDone: "{name} saved ({size})",

  // Contact form
  contactName: "Your name",
  contactEmail: "Email for the reply",
  contactSubject: "Subject",
  contactMessage: "Your message",
  contactSend: "Send message",
  contactSending: "Sending…",
  contactSubjectChoice1: "Question about the tool",
  contactSubjectChoice2: "Export or print help",
  contactSubjectChoice3: "Feedback or a bug",
} satisfies Record<string, string>;

export type UiStringKey = keyof typeof primary;
export type UiStrings = Record<UiStringKey, string>;

/** Each secondary language, keyed by its locale code. A key left out shows the
 * primary text. This site serves English only. */
const translations: Record<string, Partial<UiStrings>> = {};

/** The strings of one language, the primary text filling any key it lacks. */
export function uiStringsFor(language: string): UiStrings {
  const code = (language || "").trim().toLowerCase();
  const own = translations[code] ?? translations[code.split("-")[0]] ?? {};
  return { ...primary, ...own } as UiStrings;
}

/** Fill "{name}" slots. */
export function formatMessage(
  template: string,
  values: Record<string, string | number>
): string {
  return template.replace(/\{(\w+)\}/g, (slot, name: string) =>
    name in values ? String(values[name]) : slot
  );
}

export function formatNumber(
  value: number,
  language: string,
  options?: Intl.NumberFormatOptions
): string {
  return new Intl.NumberFormat(language || "en", options).format(value);
}

export function formatPrice(amount: number, currency: string, language: string): string {
  return new Intl.NumberFormat(language || "en", {
    style: "currency",
    currency,
  }).format(amount);
}
