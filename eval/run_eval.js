// Eval: BM25 vs substring baseline on the bundled QA set.
// Metrics: recall@1, recall@3, MRR (doc-level, deduped ranking), latency.
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { retrieve, substringSearch, CORPUS } from "../lib/retrieval.js";

const here = dirname(fileURLToPath(import.meta.url));
const qa = JSON.parse(readFileSync(join(here, "qa.json"), "utf8"));

function dedupDocRanking(hits) {
  const seen = [];
  for (const h of hits) if (!seen.includes(h.docId)) seen.push(h.docId);
  return seen;
}

function evaluate(name, searchFn) {
  let r1 = 0;
  let r3 = 0;
  let rrSum = 0;
  const latencies = [];
  const perQuestion = [];
  for (const item of qa) {
    // Repeat each query so sub-millisecond timings are not dominated by noise.
    const REPEATS = 25;
    const t0 = performance.now();
    let hits;
    for (let i = 0; i < REPEATS; i++) hits = searchFn(item.question, 10);
    const dt = (performance.now() - t0) / REPEATS;
    latencies.push(dt);
    const ranking = dedupDocRanking(hits);
    const rank = ranking.indexOf(item.gold) + 1; // 0 if absent
    if (rank === 1) r1 += 1;
    if (rank >= 1 && rank <= 3) r3 += 1;
    rrSum += rank > 0 ? 1 / rank : 0;
    perQuestion.push({ question: item.question, gold: item.gold, rank: rank || null, top3: ranking.slice(0, 3) });
  }
  const sorted = [...latencies].sort((a, b) => a - b);
  const mean = latencies.reduce((a, b) => a + b, 0) / latencies.length;
  const p95 = sorted[Math.min(sorted.length - 1, Math.floor(0.95 * sorted.length))];
  return {
    name,
    n: qa.length,
    recallAt1: Number((r1 / qa.length).toFixed(4)),
    recallAt3: Number((r3 / qa.length).toFixed(4)),
    mrr: Number((rrSum / qa.length).toFixed(4)),
    latencyMs: { mean: Number(mean.toFixed(3)), p95: Number(p95.toFixed(3)) },
    perQuestion,
  };
}

// Warm up JIT so latency reflects steady state.
for (const item of qa.slice(0, 5)) {
  retrieve(item.question, 10);
  substringSearch(item.question, CORPUS, 10);
}

const bm25 = evaluate("bm25", (q, k) => retrieve(q, k));
const baseline = evaluate("substring", (q, k) => substringSearch(q, CORPUS, k));

const results = {
  generatedAt: new Date().toISOString(),
  corpusDocs: CORPUS.length,
  questions: qa.length,
  bm25: { recallAt1: bm25.recallAt1, recallAt3: bm25.recallAt3, mrr: bm25.mrr, latencyMs: bm25.latencyMs },
  substringBaseline: {
    recallAt1: baseline.recallAt1,
    recallAt3: baseline.recallAt3,
    mrr: baseline.mrr,
    latencyMs: baseline.latencyMs,
  },
  perQuestion: { bm25: bm25.perQuestion, substringBaseline: baseline.perQuestion },
};

writeFileSync(join(here, "results.json"), JSON.stringify(results, null, 2) + "\n");

console.log(`Corpus: ${CORPUS.length} docs · Questions: ${qa.length}`);
console.log("");
console.log("system      recall@1  recall@3  MRR     mean ms  p95 ms");
for (const r of [bm25, baseline]) {
  console.log(
    `${r.name.padEnd(11)} ${String(r.recallAt1).padEnd(9)} ${String(r.recallAt3).padEnd(9)} ${String(r.mrr).padEnd(7)} ${String(r.latencyMs.mean).padEnd(8)} ${r.latencyMs.p95}`
  );
}
console.log("");
console.log("Wrote eval/results.json");
