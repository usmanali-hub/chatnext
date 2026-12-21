import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  CORPUS,
  tokenize,
  chunkCorpus,
  BM25Index,
  retrieve,
  substringSearch,
  composeAnswer,
} from "../lib/retrieval.js";

const here = dirname(fileURLToPath(import.meta.url));
const qa = JSON.parse(readFileSync(join(here, "../eval/qa.json"), "utf8"));

function dedup(hits) {
  const out = [];
  for (const h of hits) if (!out.includes(h.docId)) out.push(h.docId);
  return out;
}

test("corpus has 40 docs with unique ids", () => {
  assert.equal(CORPUS.length, 40);
  assert.equal(new Set(CORPUS.map((d) => d.id)).size, 40);
  for (const d of CORPUS) {
    assert.ok(d.title.length > 0, d.id);
    assert.ok(d.text.length > 40, d.id);
  }
});

test("tokenize lowercases, strips punctuation and stopwords", () => {
  assert.deepEqual(tokenize("How do Refunds work?"), ["refunds", "work"]);
  assert.deepEqual(tokenize(""), []);
  assert.deepEqual(tokenize(null), []);
});

test("chunkCorpus produces chunks carrying their doc id", () => {
  const chunks = chunkCorpus();
  assert.ok(chunks.length >= CORPUS.length);
  for (const c of chunks) {
    assert.ok(c.docId);
    assert.ok(c.chunkId.startsWith(c.docId + "#"));
    assert.ok(c.text.length > 0);
    assert.ok(c.text.length <= 400, `chunk too long: ${c.chunkId}`);
  }
});

test("BM25 ranks the gold doc in top-3 for most eval questions", () => {
  let inTop3 = 0;
  for (const item of qa) {
    const ranking = dedup(retrieve(item.question, 10));
    if (ranking.slice(0, 3).includes(item.gold)) inTop3 += 1;
  }
  // Gate: at least 80% recall@3 on the bundled set.
  assert.ok(inTop3 / qa.length >= 0.8, `recall@3 too low: ${inTop3}/${qa.length}`);
});

test("BM25 recall@3 is at least the substring baseline's", () => {
  const recallAt3 = (fn) => {
    let hit = 0;
    for (const item of qa) {
      const ranking = dedup(fn(item.question));
      if (ranking.slice(0, 3).includes(item.gold)) hit += 1;
    }
    return hit / qa.length;
  };
  const bm25 = recallAt3((q) => retrieve(q, 10));
  const base = recallAt3((q) => substringSearch(q, CORPUS, 10));
  assert.ok(bm25 >= base, `bm25 ${bm25} < baseline ${base}`);
});

test("BM25 scores are positive and sorted descending", () => {
  const hits = retrieve("API rate limits 429", 5);
  assert.ok(hits.length > 0);
  for (let i = 1; i < hits.length; i++) assert.ok(hits[i - 1].score >= hits[i].score);
  assert.ok(hits[0].score > 0);
  assert.equal(hits[0].docId, "api-rate-limits");
});

test("empty and stopword-only queries return no hits", () => {
  assert.deepEqual(retrieve("", 5), []);
  assert.deepEqual(retrieve("   ", 5), []);
  assert.deepEqual(retrieve("how do i", 5), []);
  assert.deepEqual(substringSearch("", CORPUS, 5), []);
});

test("a fresh BM25Index over a tiny corpus ranks the matching chunk first", () => {
  const idx = new BM25Index([
    { chunkId: "a#0", docId: "a", title: "Cats", text: "Cats sleep all day and chase mice." },
    { chunkId: "b#0", docId: "b", title: "Dogs", text: "Dogs bark at strangers and fetch balls." },
  ]);
  const hits = idx.search("cats chase mice", 2);
  assert.equal(hits[0].docId, "a");
});

test("composeAnswer returns cited sentences for a known question", () => {
  const r = composeAnswer("How do refunds work?");
  assert.ok(r.answer.length > 0);
  assert.ok(r.citations.length >= 1);
  assert.equal(r.citations[0].docId, "billing-refund");
  for (const c of r.citations) {
    assert.ok(c.snippet.length > 0);
    assert.ok(r.answer.includes(c.snippet), "every citation snippet must appear in the answer");
  }
  assert.ok(r.retrieved.length >= 1);
  assert.equal(r.retrieved[0].docId, "billing-refund");
});

test("composeAnswer handles empty input honestly", () => {
  const r = composeAnswer("");
  assert.equal(r.citations.length, 0);
  assert.match(r.answer, /type a question/i);
});

test("composeAnswer admits no match instead of inventing an answer", () => {
  const r = composeAnswer("quantum chromodynamics lattice gauge theory");
  assert.equal(r.citations.length, 0);
  assert.match(r.answer, /could not find/i);
});

test("composeAnswer caps sentences and de-duplicates citations", () => {
  const r = composeAnswer("billing invoices seats plans cancel subscription", { maxSentences: 3 });
  assert.ok(r.sentences.length <= 3);
  const keys = r.citations.map((c) => `${c.docId}:${c.snippet}`);
  assert.equal(new Set(keys).size, keys.length);
});

test("substring baseline finds obvious matches", () => {
  const hits = substringSearch("webhooks signed secret", CORPUS, 3);
  assert.ok(hits.length > 0);
  assert.equal(hits[0].docId, "api-webhooks");
});
