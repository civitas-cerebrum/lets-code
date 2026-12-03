#!/usr/bin/env bash
# Unit test: model_entry picks the pinned /v1/models entry and its context;
# a vLLM LoRA adapter's entry has no max_model_len, so it takes its parent's.
set -eu
eval "$(sed -n '/^model_entry() {/,/^}/p' "$(dirname "$0")/../lets-code")"
fail=0
check() { if [ "$2" = "$3" ]; then echo "ok    $1"; else echo "FAIL  $1: got $2, want $3"; fail=1; fi; }
V='{"data":[{"id":"inkling-2-mini","max_model_len":262144,"parent":null},{"id":"borealis-shim","root":"/app/models/inkling-pi","parent":"inkling-2-mini","max_model_len":null}]}'
check "vllm adapter: the base's context" "$(printf '%s' "$V" | model_entry borealis-shim)" "borealis-shim|262144|1"
check "vllm base: its own context" "$(printf '%s' "$V" | model_entry inkling-2-mini)" "inkling-2-mini|262144|1"
check "nothing pinned: the first entry" "$(printf '%s' "$V" | model_entry "")" "inkling-2-mini|262144|1"
check "pinned but not listed: the first entry, flagged" "$(printf '%s' "$V" | model_entry other)" "inkling-2-mini|262144|0"
O='{"data":[{"id":"vendor/model","context_length":131072}]}'
check "gateway: context_length" "$(printf '%s' "$O" | model_entry vendor/model)" "vendor/model|131072|1"
U='{"data":[{"id":"ad","parent":"gone"}]}'
check "adapter whose parent is not listed: empty" "$(printf '%s' "$U" | model_entry ad)" "ad||1"
exit $fail
