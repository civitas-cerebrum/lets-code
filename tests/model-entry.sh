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
# llama.cpp reports the window it allocated as meta.n_ctx (#137), never the
# training window meta.n_ctx_train
L='{"data":[{"id":"local-qwen","owned_by":"llamacpp","meta":{"n_ctx":331264,"n_ctx_train":1048576,"n_vocab":248320}}]}'
check "llama.cpp: meta.n_ctx" "$(printf '%s' "$L" | model_entry local-qwen)" "local-qwen|331264|1"
check "llama.cpp, nothing pinned: meta.n_ctx" "$(printf '%s' "$L" | model_entry "")" "local-qwen|331264|1"
T='{"data":[{"id":"m","meta":{"n_ctx_train":1048576}}]}'
check "llama.cpp, only n_ctx_train: empty, not the training window" "$(printf '%s' "$T" | model_entry m)" "m||1"
B='{"data":[{"id":"v","max_model_len":65536,"meta":{"n_ctx":4096}},{"id":"g","context_length":200000,"meta":{"n_ctx":4096}}]}'
check "max_model_len ahead of meta.n_ctx" "$(printf '%s' "$B" | model_entry v)" "v|65536|1"
check "context_length ahead of meta.n_ctx" "$(printf '%s' "$B" | model_entry g)" "g|200000|1"
check "meta null: empty" "$(printf '%s' '{"data":[{"id":"n","meta":null}]}' | model_entry n)" "n||1"
U='{"data":[{"id":"ad","parent":"gone"}]}'
check "adapter whose parent is not listed: empty" "$(printf '%s' "$U" | model_entry ad)" "ad||1"
# model_real: what a served name stands for
eval "$(sed -n '/^model_real() {/,/^}/p' "$(dirname "$0")/../lets-code")"
W='{"data":[{"id":"inkling-2-mini","root":"/app/models/Inkling-2-Mini","parent":null},{"id":"borealis-shim","root":"/app/models/inkling-pi-unc","parent":"inkling-2-mini"}]}'
check "adapter under a fixed name: base + adapter" "$(printf '%s' "$W" | model_real borealis-shim)" "inkling-2-mini + inkling-pi-unc"
check "base whose folder is its name in other capitals: nothing" "$(printf '%s' "$W" | model_real inkling-2-mini)" ""
Q='{"data":[{"id":"borealis-shim","root":"/app/models/Qwen3.8-27B-W4A16","parent":null}]}'
check "base under a fixed name: its folder" "$(printf '%s' "$Q" | model_real borealis-shim)" "Qwen3.8-27B-W4A16"
G='{"data":[{"id":"vendor/model","root":"vendor/model"},{"id":"plain"}]}'
check "gateway (root = id): nothing" "$(printf '%s' "$G" | model_real vendor/model)" ""
check "no root: nothing" "$(printf '%s' "$G" | model_real plain)" ""
check "not listed: nothing" "$(printf '%s' "$G" | model_real other)" ""
exit $fail
