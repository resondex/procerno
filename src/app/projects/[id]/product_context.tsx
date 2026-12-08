"use client";

import { createContext, useContext } from "react";

/**
 * What a project's results pages may show, by product (2026-12-07, SAMPLE spec sections 5-7). Provided once by
 * RunResults from the project's kind (src/lib/product_kind.ts) and read by every block that depends on it. The
 * default is a tracker's: every block shows, so any page that never provides it renders exactly as before.
 *
 * - `reasons`: blocks that read the coder's reason codes ("What the answer weighs", arguments by who is picked,
 *   argument findings, topics covered, the Data page's arguments). False on a Sample category - its codes are
 *   stored and never shown. The views also empty those codes server-side (view_data.ts), so a block left on by
 *   mistake shows nothing rather than a reason.
 * - `oneShot`: the project is collected once (a Sample category) - no schedule, no "next collection".
 */
export interface ProductView {
  reasons: boolean;
  oneShot: boolean;
}

export const TRACKER_VIEW: ProductView = { reasons: true, oneShot: false };

export const ProductContext = createContext<ProductView>(TRACKER_VIEW);

export function useProduct(): ProductView {
  return useContext(ProductContext);
}
