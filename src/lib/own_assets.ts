import type { OwnAsset } from "@/lib/types";

/**
 * The tracker's own named pieces (2026-12-07, Sample / Scan): a report, a tool, a programme - anything the
 * owner publishes under its own name. Stored on projects.own_assets as JSON [{ name, forms }]; `forms` are
 * extra ways answers write the name. Pure: shared by the route, the fact layer and the tests.
 */

export const MAX_ASSETS = 50;
export const MAX_FORMS = 20;

/** Read the stored JSON; anything malformed reads as no assets (never throws). */
export function parseOwnAssets(json: string | null | undefined): OwnAsset[] {
  if (!json) return [];
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return [];
  }
  if (!Array.isArray(raw)) return [];
  const out: OwnAsset[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const name = typeof (r as { name?: unknown }).name === "string" ? (r as { name: string }).name.trim() : "";
    if (!name) continue;
    const formsRaw = (r as { forms?: unknown }).forms;
    const forms = Array.isArray(formsRaw)
      ? formsRaw.filter((f): f is string => typeof f === "string").map((f) => f.trim()).filter(Boolean)
      : [];
    out.push({ name, forms });
  }
  return out;
}

/** Normalise a list a person entered: trimmed, deduped case-blind (names and forms), capped. */
export function cleanOwnAssets(list: OwnAsset[]): OwnAsset[] {
  const seen = new Set<string>();
  const out: OwnAsset[] = [];
  for (const a of list) {
    const name = a.name.trim();
    const key = name.toLowerCase();
    if (!name || seen.has(key)) continue;
    seen.add(key);
    const formSeen = new Set<string>([key]);
    const forms: string[] = [];
    for (const f of a.forms) {
      const t = f.trim();
      if (!t || formSeen.has(t.toLowerCase())) continue;
      formSeen.add(t.toLowerCase());
      forms.push(t);
      if (forms.length >= MAX_FORMS) break;
    }
    out.push({ name, forms });
    if (out.length >= MAX_ASSETS) break;
  }
  return out;
}
