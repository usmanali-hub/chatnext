# chatnext

TypeScript agent tool validation, plus a Next.js chat UI on a BM25 RAG API.
No API key required.

![TypeScript](https://img.shields.io/badge/TypeScript-tool%20gate-blue)
![Node](https://img.shields.io/badge/Node-%3E%3D18-green)
![Tests](https://img.shields.io/badge/tests-21%20passing-brightgreen)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

## TypeScript tool-call gate (`lib/toolgate.ts`)

Models invent tools, pass wrong types, and ask for quantity 50.
This gate validates every agent tool call **before** it runs.

Interface shape follows the Vercel AI SDK tool pattern
(`tool({ description, inputSchema, execute })`), so the gate sits in
front of AI SDK / MCP tools without changing their definitions.
Schemas are plain TypeScript objects checked at runtime, because model
output is untrusted even when the types look right. This repo does not
depend on the AI SDK itself; that is stated plainly, not hidden.

Blocked with a plain reason: invented tools, missing args, wrong types,
unexpected args, bad patterns, enum misses, over-limit quantities.
Risky tools (checkout) pass validation but are flagged `needsApproval`.
Money moves only after a human yes.

### Proof: shopper tools example

`lib/shopper-tools.ts` defines `search_products`, `add_to_cart`, and
approval-gated `checkout`, then scores 6 hand-written calls
(not production traces):

```
$ npm run example:toolgate
3/6 calls pass the gate, 1 need approval
  blocked: add_to_cart: arg "productId" fails pattern /^prod_[a-z0-9]+$/
  blocked: add_to_cart: arg "quantity" above max 10
  blocked: unknown tool: refund_everything
```

3 pass, 1 of those needs approval (checkout), 3 blocked.

### Architecture

```
model tool call { toolName, args }
        |
        v
validateCall(registry, call)        lib/toolgate.ts
  unknown tool?      -> blocked
  unexpected arg?    -> blocked
  missing required?  -> blocked
  wrong type?        -> blocked
  pattern/enum/min/max? -> blocked
        |
        v
{ ok: true, needsApproval }  -> execute, or wait for human yes
{ ok: false, reason }        -> feed reason back to the model, retry
```

- `lib/toolgate.ts` — `validateCall` (one call, one verdict) and
  `scoreCalls` (batch pass / approval / failure counts for evals).
- `lib/shopper-tools.ts` — worked example: search, cart, checkout.
- `tests/toolgate.test.ts` — 8 tests: valid pass, invented tool,
  missing arg, wrong type, pattern/bounds/enum, unexpected arg,
  checkout approval, batch scoring.

### Honest limits

- Flat schemas only. Nested object/array fields are type-checked, not
  deep-validated. A production gate would use Zod or JSON Schema.
- No AI SDK dependency. The interface mirrors its tool shape; wiring
  into `streamText` tool execution is the caller's one-line job.
- Example calls are hand-written, not production traces. The numbers
  prove the gate logic, not real-world model failure rates.
- Approval is a flag, not a workflow. No queue, timeout, or audit log.

## Chat UI + BM25 RAG

- **Retrieval** (`lib/retrieval.js`): a from-scratch BM25 index (k1 = 1.5, b = 0.75) over 40 bundled support docs (`lib/corpus.js`), chunked by packing sentences into ~280-character chunks. A naive substring-count retriever is included as the baseline.
- **Answer composition**: extractive. The composer picks the best-matching sentences from the top retrieved chunks (max 3 sentences, max 2 per doc) and returns each with a citation (doc id, title, snippet). If nothing matches, it says so instead of inventing an answer.
- **API** (`app/api/chat/route.js`): `POST { "question": "..." }` streams SSE events: `token` (word-group chunks of the answer), then `citations` (citations, retrieved list, server latency, mode), then `done`.
- **UI** (`app/page.js`): chat message list, streaming render, citation chips (hover shows the snippet), and per-answer latency + retrieved-count display. Plain inline CSS, no external assets.
- **Eval** (`eval/run_eval.js`): runs 36 bundled questions with gold doc ids through BM25 and the substring baseline, reports recall@1, recall@3, MRR, and latency, and writes `eval/results.json`.

## Results

Measured locally (Node 24) on the bundled set: 40 docs, 36 questions, doc-level ranking after de-duplication, each query repeated 25× for timing. Full per-question detail in `eval/results.json`.

| System | Recall@1 | Recall@3 | MRR | Mean latency | p95 latency |
|---|---|---|---|---|---|
| BM25 | 0.9722 | 1.0000 | 0.9861 | 0.050 ms | 0.072 ms |
| Substring baseline | 0.9722 | 1.0000 | 0.9861 | 0.102 ms | 0.096 ms |

Honest read: on this small, keyword-rich set the two retrievers **tie on recall and MRR** — the questions share vocabulary with the docs, so substring counting is hard to beat. BM25 is about 2× faster per query because it scores against a prebuilt inverted index instead of scanning every doc. Latency numbers are sub-millisecond and vary by machine; rerun `npm run eval` to get local figures. A larger corpus with paraphrased questions is where BM25's IDF weighting would be expected to separate from the baseline; that is not claimed here because it was not measured.

## Failure modes

- **Extractive answers cannot synthesize.** Answers are lifted sentences. Multi-hop questions ("compare X and Y") get juxtaposed sentences, not a reasoned comparison, and the phrasing is the corpus's, not the user's.
- **BM25 is lexical.** Synonyms and paraphrases with no shared terms retrieve nothing ("cost" will not match "pricing" unless a doc contains both). No stemming or embeddings are used.
- **Small corpus.** 40 short docs, one topic each. Recall figures do not transfer to a large, noisy corpus.
- **Sentence packing is naive.** Chunks split on sentence boundaries only; a fact spanning two sentences can be retrieved without its context.
- **No match means no answer.** Out-of-scope questions return an explicit "could not find" message with zero citations rather than a best guess. That is deliberate, but it means coverage is exactly the corpus.

## Design decisions

- **Runtime checks over type trust.** TypeScript types describe what the model should send. The gate checks what it actually sent.
- **Plain JavaScript retrieval, zero dependencies.** BM25, chunking, and composition are ~200 lines in `lib/retrieval.js`, so the ranking math is inspectable and the tests run with `node:test` alone.
- **Extractive by default, no fake LLM.** The app works with no API key. If `LLM_API_URL` is set, the API reports that in the `mode` field but still answers extractively; wiring a real generation proxy is a deployment decision, and this repo does not pretend to make an LLM call it does not make.
- **SSE over WebSockets.** One-way token streaming fits the request/response shape and works through plain HTTP infrastructure.
- **Citations are structural, not decorative.** Every answer sentence carries its doc id and snippet, and a test asserts every citation snippet appears verbatim in the answer text.
- **Baseline next to the result.** The substring retriever ships in the same file and is evaluated on the same questions, so the BM25 numbers have a same-conditions comparison.

## How to run

```bash
npm install
npm test                  # 21 tests: 13 retrieval + 8 toolgate, no network
npm run example:toolgate  # shopper example: 3/6 pass, 1 approval, 3 blocked
npm run dev               # chat UI at http://localhost:3000
npm run eval              # BM25 vs baseline table; writes eval/results.json
npm run build             # production build
npm start                 # serve the production build
```

Try the API directly:

```bash
curl -N -X POST localhost:3000/api/chat \
  -H 'Content-Type: application/json' \
  -d '{"question": "How do refunds work?"}'
```

## Demo

Static tool-gate demo: `docs/index.html` in this repo. It replays the
6 shopper calls through the same checks in the browser. Enable GitHub
Pages (Settings → Pages → main branch, `/docs` folder) to serve it at
`https://usmanali-hub.github.io/chatnext/`. Until Pages is enabled,
open the file directly. The Next.js app itself deploys as-is to Vercel
or Render's free tier; no environment variables are required.

## Project layout

```
lib/toolgate.ts          TypeScript tool-call validation gate
lib/shopper-tools.ts     shopper example: search, cart, checkout
tests/toolgate.test.ts   8 tests for the gate
docs/index.html          static browser demo of the gate
app/page.js              chat UI (streaming render, citation chips)
app/layout.js            root layout + metadata
app/api/chat/route.js    SSE chat endpoint
lib/corpus.js            40 bundled support docs
lib/retrieval.js         tokenizer, chunking, BM25, baseline, composer
eval/qa.json             36 questions with gold doc ids
eval/run_eval.js         recall@1/@3, MRR, latency for both retrievers
eval/results.json        measured results (regenerated by npm run eval)
tests/retrieval.test.js  13 tests: ranking, citations, edge cases
```

## License

MIT — see `LICENSE`.
