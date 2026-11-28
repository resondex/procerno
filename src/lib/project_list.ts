import type { Project } from "@/lib/types";

/**
 * The trackers list reads only a project's identity, statuses and codes
 * source (home.tsx). The gate and setup blobs - often hundreds of KB per
 * tracker - are dropped from what the list page and GET /api/projects
 * send. Callers that need the full row (plan limits, cron, the tracker
 * page) read the store directly and never pass through here.
 */
export function listProjectRow(p: Project): Project {
  return {
    ...p,
    taxonomy_proposal: null,
    taxonomy_original: null,
    taxonomy_decision: null,
    brand_observations: null,
    moderators: null,
    scenario_journeys: null,
  };
}

/**
 * The tracker page (page.tsx and GET /api/projects/[id]) sends the full row
 * except blobs no client reads in the project's current state:
 * - taxonomy_original is read by no client component;
 * - taxonomy_proposal / taxonomy_decision are read only by the codebook
 *   review (taxonomy_review.tsx), which renders while the codebook is
 *   proposed - or, optimistically, while the brands gate is open (its "back
 *   to codebook" shows the review before the refresh lands). Once both gates
 *   are confirmed neither can render, so both blobs are dropped.
 * brand_observations stays: the dictionary views read it in every state.
 */
export function detailProjectRow(p: Project): Project {
  const gatesClosed =
    p.taxonomy_status === "ratified" && p.dictionary_status === "confirmed";
  return {
    ...p,
    taxonomy_original: null,
    taxonomy_proposal: gatesClosed ? null : p.taxonomy_proposal,
    taxonomy_decision: gatesClosed ? null : p.taxonomy_decision,
  };
}
