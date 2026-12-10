import { siteOf } from "./engine/facts/sources";

/**
 * Site types (2026-12-10): what KIND of site a cited site is - a second fact beside whose own site it is
 * (lib/site_owners.ts), independent of it: neither is ever derived from the other. A site's type is the same on every
 * tracker; what a person entered in the Sites tab is per tracker.
 *
 * Resolution, in this order: what a person entered for this tracker (projects.site_types), else the saved model
 * check (engine/site_type.ts), else untyped (null).
 *
 *   projects.site_types: { [site]: { type: SiteType, at: ISO time of the last change } }
 *
 * Pure and browser-safe. Bad JSON, a record that is not an object, a site that is not one (siteOf(site) !== site) or a
 * type off the list read as absent.
 */

export const SITE_TYPES = ["company", "retail", "specialist", "news", "comparison", "community", "official", "small", "other"] as const;
export type SiteType = (typeof SITE_TYPES)[number];

/** Reader-facing names, one place. */
export const SITE_TYPE_LABEL: Record<SiteType, string> = {
  company: "Company sites",
  retail: "Retailers and deal sites",
  specialist: "Specialist publications",
  news: "General news",
  comparison: "Comparison and review sites",
  community: "Forums and social",
  official: "Official bodies",
  small: "Small independent sites",
  other: "Other",
};
/** Short names for tight places (the Sites tab's select). */
export const SITE_TYPE_SHORT: Record<SiteType, string> = {
  company: "Company",
  retail: "Retailer",
  specialist: "Specialist",
  news: "News",
  comparison: "Comparison",
  community: "Community",
  official: "Official",
  small: "Small site",
  other: "Other",
};
/** The name for a site with no type. */
export const UNTYPED_LABEL = "Not typed";

const TYPE_SET = new Set<string>(SITE_TYPES);
export const isSiteType = (x: unknown): x is SiteType => typeof x === "string" && TYPE_SET.has(x);

/** The label for a type, or for none. */
export const siteTypeLabel = (t: SiteType | null | undefined) => (t ? SITE_TYPE_LABEL[t] : UNTYPED_LABEL);

export interface SiteTypeRecord {
  type: SiteType;
  at: string;
}
export type SiteTypesMap = Record<string, SiteTypeRecord>;

/** The stored map, validated: anything unreadable is left out. */
export function parseSiteTypes(json: string | null | undefined): SiteTypesMap {
  if (!json) return {};
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    return {};
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: SiteTypesMap = {};
  for (const [site, rec] of Object.entries(raw as Record<string, unknown>)) {
    if (siteOf(site) !== site || !rec || typeof rec !== "object") continue;
    const r = rec as { type?: unknown; at?: unknown };
    if (!isSiteType(r.type)) continue;
    out[site] = { type: r.type, at: typeof r.at === "string" ? r.at : "" };
  }
  return out;
}

/** The map as the resolver reads it: site -> type. */
export function enteredTypes(map: SiteTypesMap): Record<string, SiteType> {
  const out: Record<string, SiteType> = {};
  for (const [site, r] of Object.entries(map)) out[site] = r.type;
  return out;
}

/** The map with one site's record set (type) or removed (null - back to the check). Keys stay sorted, so equal maps
 * store as equal JSON. */
export function withSiteType(map: SiteTypesMap, site: string, type: SiteType | null, at: string): SiteTypesMap {
  const next: SiteTypesMap = { ...map };
  if (type === null) delete next[site];
  else next[site] = { type, at };
  return Object.fromEntries(Object.entries(next).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

/** Where a site's type comes from; null = untyped. */
export type TypeFrom = "entered" | "check";

/** One site's type: entered, else the check, else null. */
export function resolveSiteType(
  site: string,
  entered: Readonly<Record<string, SiteType>>,
  checked: Readonly<Record<string, SiteType>>
): { type: SiteType | null; from: TypeFrom | null } {
  if (Object.prototype.hasOwnProperty.call(entered, site)) return { type: entered[site], from: "entered" };
  if (Object.prototype.hasOwnProperty.call(checked, site)) return { type: checked[site], from: "check" };
  return { type: null, from: null };
}

/** Every site either rule types, resolved (entered over the check), keys sorted. */
export function resolvedSiteTypes(entered: Readonly<Record<string, SiteType>>, checked: Readonly<Record<string, SiteType>>): Record<string, SiteType> {
  const out: Record<string, SiteType> = {};
  for (const site of [...new Set([...Object.keys(checked), ...Object.keys(entered)])].sort()) {
    const t = resolveSiteType(site, entered, checked).type;
    if (t) out[site] = t;
  }
  return out;
}

/** A site type in a measure subject's source slot ("<subject>/src:type:<type>"; "type:none" = untyped). A site name
 * never contains a colon, so it never collides with a site. */
export const TYPE_PREFIX = "type:";
export const typeSrc = (t: SiteType | null) => `${TYPE_PREFIX}${t ?? "none"}`;
/** The type a source slot names: a type, null (untyped, "type:none"), or undefined when the slot is not a type. */
export function typeOfSrc(src: string | null | undefined): SiteType | null | undefined {
  if (!src || !src.startsWith(TYPE_PREFIX)) return undefined;
  const t = src.slice(TYPE_PREFIX.length);
  if (t === "none") return null;
  return isSiteType(t) ? t : undefined;
}
