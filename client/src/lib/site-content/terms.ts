/**
 * Terms & Conditions content, edited in Admin → Content → Terms & Conditions
 * and rendered by www at /terms-and-conditions.
 *
 * Firestore: `siteContent/termsAndConditions` holds the live version. Every
 * publish first copies the version it replaces into
 * `siteContent/termsAndConditions/versions/{auto}`, so we can always show
 * which terms applied on a given date (e.g. what a guest agreed to when they
 * booked). Both are server-only (firestore.rules `staffClosed`); the admin
 * reads and writes them through /api/site-content/terms.
 *
 * www reads the same doc in www/lib/terms-firestore.ts. Keep the shape in step.
 */

export const SITE_CONTENT_COLLECTION = "siteContent";
export const TERMS_DOC_ID = "termsAndConditions";
export const TERMS_VERSIONS_SUBCOLLECTION = "versions";
export const TERMS_WWW_PATH = "/terms-and-conditions";

export interface TermsSection {
  heading: string;
  /** One entry per paragraph. A bullet is a paragraph starting with "• ". */
  paragraphs: string[];
}

export interface TermsContent {
  /** "Last update" date shown on the page, as YYYY-MM-DD. */
  lastUpdated: string;
  /** Paragraphs above the numbered sections. */
  intro: string[];
  sections: TermsSection[];
}

export interface TermsVersionMeta {
  id: string;
  /** ISO time this version was published. */
  publishedAt: string | null;
  publishedBy: string | null;
  /** ISO time it was replaced by a newer publish. */
  replacedAt: string | null;
}

export type TermsVersion = TermsVersionMeta & TermsContent;

const MAX_SECTIONS = 60;
const MAX_PARAGRAPHS = 80;
const MAX_TEXT = 4000;

function cleanParagraphs(value: unknown, where: string): string[] {
  if (!Array.isArray(value)) throw new Error(`${where}: paragraphs must be a list`);
  if (value.length > MAX_PARAGRAPHS) throw new Error(`${where}: too many paragraphs`);
  return value.map((p, i) => {
    if (typeof p !== "string") throw new Error(`${where}: paragraph ${i + 1} is not text`);
    const t = p.trim();
    if (t.length > MAX_TEXT) throw new Error(`${where}: paragraph ${i + 1} is too long`);
    return t;
  }).filter(Boolean);
}

/**
 * Validates and normalises content from the editor. Throws an Error with a
 * message fit to show staff when something is wrong.
 */
export function parseTermsContent(input: unknown): TermsContent {
  if (!input || typeof input !== "object") throw new Error("Missing content");
  const raw = input as Record<string, unknown>;

  const lastUpdated = typeof raw.lastUpdated === "string" ? raw.lastUpdated.trim() : "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(lastUpdated) || Number.isNaN(Date.parse(lastUpdated))) {
    throw new Error("Last updated must be a valid date");
  }

  const intro = cleanParagraphs(raw.intro ?? [], "Intro");

  if (!Array.isArray(raw.sections) || raw.sections.length === 0) {
    throw new Error("Add at least one section");
  }
  if (raw.sections.length > MAX_SECTIONS) throw new Error("Too many sections");

  const sections = raw.sections.map((s, i): TermsSection => {
    const sec = (s ?? {}) as Record<string, unknown>;
    const heading = typeof sec.heading === "string" ? sec.heading.trim() : "";
    if (!heading) throw new Error(`Section ${i + 1} needs a heading`);
    if (heading.length > 200) throw new Error(`Section ${i + 1}: heading is too long`);
    const paragraphs = cleanParagraphs(sec.paragraphs, `"${heading}"`);
    if (paragraphs.length === 0) throw new Error(`"${heading}" has no text`);
    return { heading, paragraphs };
  });

  const headings = new Set<string>();
  for (const s of sections) {
    if (headings.has(s.heading)) throw new Error(`Two sections are called "${s.heading}"`);
    headings.add(s.heading);
  }

  return { lastUpdated, intro, sections };
}

/** "2026-09-23" → "September 23, 2026", the format www has always shown. */
export function formatTermsDate(isoDate: string): string {
  const d = new Date(`${isoDate}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return isoDate;
  return d.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
}
