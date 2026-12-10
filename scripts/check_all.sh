#!/bin/bash
# Run the full round of dashboard checks side by side on the test copy (data/dashboard_fixture.db - a snapshot of
# live, no model keys, nothing written to live). Each check is its own process and only reads the copy, so the
# round takes as long as its slowest check instead of the sum.
#
#   scripts/check_all.sh            run every check
#   scripts/check_all.sh links map  run only the named ones
#
# Prints one line per check (PASS / FAIL and seconds) and leaves each check's full output in $OUT.
cd "$(dirname "$0")/.." || exit 1
OUT="${OUT:-${TMPDIR:-/tmp}/procerno_checks}"
mkdir -p "$OUT"

names=(types registry links citation panels map fixture serve facts statements data typedetail writer sites sitetypes ties samplescan scan searchpages)
cmd_types="npx tsc --noEmit -p ."
cmd_registry="npx tsx scripts/stat_registry_harness.mts"
cmd_links="npx tsx scripts/brief_links_harness.mts"
cmd_citation="npx tsx scripts/brief_citation_harness.mts"
cmd_panels="npx tsx scripts/panel_synthetic_test.mts"
# The map check is the slowest (one tracker after another, ~90s): it runs as three shards side by side, each checking
# every third tracker (MAP_SHARD); the check fails if any shard fails, and the shards' output is kept in order.
cmd_map='for i in 0 1 2; do MAP_SHARD=$i/3 npx tsx scripts/analysis_map_harness.mts > "$OUT/map.$i.txt" 2>&1 & pids="$pids $!"; done; rc=0; for p in $pids; do wait $p || rc=1; done; cat "$OUT"/map.[012].txt; exit $rc'
cmd_fixture="npx tsx scripts/checker_fixture.mts"
cmd_facts="npx tsx scripts/fact_layer_harness.mts"
cmd_statements="npx tsx scripts/statements_harness.mts"
cmd_data="npx tsx scripts/data_page_harness.mts"
cmd_typedetail="npx tsx scripts/type_detail_harness.mts"
cmd_writer="npx tsx scripts/brief_writer_tags_test.mts"
# The site owner check with a fake model, and the source tables on entered + checked owners - on its own copy of the test db.
cmd_sites="npx tsx scripts/site_owner_test.mts"
# The site type check with a fake model, the type rules and the Site type tables - on its own copy of the test db.
cmd_sitetypes="npx tsx scripts/site_type_test.mts"
# Where the text points to its sources: the reader's cases, a fixed answer, the saved row and the workbench key - on its own copy of the test db.
cmd_ties="npx tsx scripts/source_ties_test.mts"
# The Sample / Scan foundation (2026-12-07): storage defaults, search cap request shapes, query capture, per-prompt
# repeats, names-only rows, own reads and the Scan wording rules - on a fresh temporary store, never the test copy.
cmd_samplescan="env -u SQLITE_PATH npx tsx scripts/sample_scan_test.mts"
# The Scan results view (2026-12-07): a small Scan on a fresh temporary store, every number recomputed from its fact
# id, the base-size rule, the blocks - never the test copy.
cmd_scan="env -u SQLITE_PATH npx tsx scripts/scan_results_harness.mts"
# Search-page capture (2026-12-10): the pages each search returned and Claude's cited passages, parsed from saved
# real vendor replies (scripts/fixtures/search_probe_replies.json) and stored on a fresh temporary store - never the test copy.
cmd_searchpages="env -u SQLITE_PATH npx tsx scripts/search_capture_test.mts"
# serve_logic_harness builds its own temporary store: SQLITE_PATH must not be set for it.
cmd_serve="env -u SQLITE_PATH npx tsx scripts/serve_logic_harness.mts"

[ $# -gt 0 ] && names=("$@")
pids=()
for n in "${names[@]}"; do
  c="cmd_$n"
  if [ -z "${!c}" ]; then echo "unknown check: $n"; exit 2; fi
  ( s=$SECONDS; OUT="$OUT" bash -c "${!c}" > "$OUT/$n.txt" 2>&1; echo "$? $((SECONDS - s))" > "$OUT/$n.rc" ) &
  pids+=($!)
done
wait "${pids[@]}"

fail=0
for n in "${names[@]}"; do
  read -r rc secs < "$OUT/$n.rc"
  if [ "$rc" = "0" ]; then printf "PASS  %-9s %4ss\n" "$n" "$secs"
  else printf "FAIL  %-9s %4ss   %s\n" "$n" "$secs" "$(grep -m1 -E 'FAIL|error|Error' "$OUT/$n.txt" | cut -c1-160)"; fail=1; fi
done
echo "full output: $OUT"
exit $fail
