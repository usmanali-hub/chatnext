// Retrieval + extractive answer composition. Pure JS, no dependencies.
//
// - chunkCorpus(): splits each doc into sentence-packed chunks.
// - BM25 index over chunks (k1=1.5, b=0.75), standard IDF.
// - substringBaseline(): naive baseline that counts query-term substring hits.
// - composeAnswer(): extractive answer: picks sentences from top chunks that
//   contain query terms, returns them with citations (doc id + snippet).

import { CORPUS } from "./corpus.js";

export { CORPUS };

const STOPWORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "to", "of", "in", "on", "at", "for", "with", "and", "or", "but", "if",
  "how", "what", "when", "where", "who", "why", "can", "do", "does", "did",
  "i", "you", "we", "they", "it", "this", "that", "my", "your", "our",
  "me", "us", "them", "he", "she", "his", "her", "its",
]);

export function tokenize(text) {
  return String(text || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function splitSentences(text) {
  return String(text || "")
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Pack sentences into chunks of at most maxChars characters. */
export function chunkCorpus(corpus = CORPUS, maxChars = 280) {
  const chunks = [];
  for (const doc of corpus) {
    const sentences = splitSentences(doc.text);
    let current = "";
    let idx = 0;
    const push = () => {
      if (current.trim()) {
        chunks.push({
          chunkId: `${doc.id}#${idx}`,
          docId: doc.id,
          title: doc.title,
          text: current.trim(),
        });
        idx += 1;
      }
      current = "";
    };
    for (const s of sentences) {
      if (current && (current + " " + s).length > maxChars) push();
      current = current ? current + " " + s : s;
    }
    push();
    if (idx === 0) {
      chunks.push({ chunkId: `${doc.id}#0`, docId: doc.id, title: doc.title, text: doc.text });
    }
  }
  return chunks;
}

export class BM25Index {
  constructor(chunks, k1 = 1.5, b = 0.75) {
    this.chunks = chunks;
    this.k1 = k1;
    this.b = b;
    this.docFreq = new Map();
    this.chunkTokens = chunks.map((c) => tokenize(`${c.title} ${c.text}`));
    this.chunkTf = this.chunkTokens.map((tokens) => {
      const tf = new Map();
      for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
      for (const t of tf.keys()) this.docFreq.set(t, (this.docFreq.get(t) || 0) + 1);
      return tf;
    });
    const totalLen = this.chunkTokens.reduce((a, t) => a + t.length, 0);
    this.avgLen = chunks.length ? totalLen / chunks.length : 0;
    this.N = chunks.length;
  }

  idf(term) {
    const df = this.docFreq.get(term) || 0;
    // Robertson IDF with +1 smoothing inside log to keep it non-negative.
    return Math.log(1 + (this.N - df + 0.5) / (df + 0.5));
  }

  search(query, topK = 5) {
    const terms = [...new Set(tokenize(query))];
    if (!terms.length || !this.N) return [];
    const scored = [];
    for (let i = 0; i < this.N; i++) {
      const tf = this.chunkTf[i];
      const len = this.chunkTokens[i].length || 1;
      let score = 0;
      for (const term of terms) {
        const f = tf.get(term) || 0;
        if (!f) continue;
        const denom = f + this.k1 * (1 - this.b + (this.b * len) / (this.avgLen || 1));
        score += this.idf(term) * ((f * (this.k1 + 1)) / denom);
      }
      if (score > 0) scored.push({ ...this.chunks[i], score });
    }
    scored.sort((a, b2) => b2.score - a.score);
    return scored.slice(0, topK);
  }
}

/** Naive baseline: count query-term substring occurrences in title+text. */
export function substringSearch(query, corpus = CORPUS, topK = 5) {
  const terms = [...new Set(tokenize(query))];
  if (!terms.length) return [];
  const scored = [];
  for (const doc of corpus) {
    const hay = `${doc.title} ${doc.text}`.toLowerCase();
    let score = 0;
    for (const term of terms) {
      let pos = hay.indexOf(term);
      while (pos !== -1) {
        score += 1;
        pos = hay.indexOf(term, pos + term.length);
      }
    }
    if (score > 0) {
      scored.push({ chunkId: `${doc.id}#0`, docId: doc.id, title: doc.title, text: doc.text, score });
    }
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, topK);
}

const _chunks = chunkCorpus();
const _index = new BM25Index(_chunks);

export function getIndex() {
  return _index;
}

export function retrieve(query, topK = 5) {
  return _index.search(query, topK);
}

/**
 * Extractive answer composer.
 * Picks the best-matching sentences from the top chunks, de-duplicated,
 * each carrying a citation {docId, title, snippet}. If nothing matches,
 * returns an honest "no match" answer with no citations.
 */
export function composeAnswer(query, { topK = 4, maxSentences = 3 } = {}) {
  const q = String(query || "").trim();
  if (!q) {
    return {
      answer: "Please type a question.",
      sentences: [],
      citations: [],
      retrieved: [],
    };
  }
  const hits = retrieve(q, topK);
  if (!hits.length) {
    return {
      answer: "I could not find anything in the bundled docs that matches that question.",
      sentences: [],
      citations: [],
      retrieved: [],
    };
  }
  const terms = new Set(tokenize(q));
  const candidates = [];
  for (const hit of hits) {
    for (const sentence of splitSentences(hit.text)) {
      const sTerms = tokenize(sentence);
      const overlap = sTerms.filter((t) => terms.has(t)).length;
      candidates.push({ sentence, docId: hit.docId, title: hit.title, overlap, chunkScore: hit.score });
    }
  }
  candidates.sort((a, b) => b.overlap - a.overlap || b.chunkScore - a.chunkScore);

  const picked = [];
  const seenDocs = new Map();
  for (const c of candidates) {
    if (picked.length >= maxSentences) break;
    if (c.overlap === 0 && picked.length > 0) break;
    if (picked.some((p) => p.sentence === c.sentence)) continue;
    // At most 2 sentences from the same doc, to keep answers grounded but broad.
    if ((seenDocs.get(c.docId) || 0) >= 2) continue;
    picked.push(c);
    seenDocs.set(c.docId, (seenDocs.get(c.docId) || 0) + 1);
  }
  if (!picked.length && candidates.length) picked.push(candidates[0]);

  // Present in retrieval order (best chunk first), not overlap order.
  const order = new Map(hits.map((h, i) => [h.docId, i]));
  picked.sort((a, b) => (order.get(a.docId) ?? 99) - (order.get(b.docId) ?? 99));

  const citations = [];
  const seenCite = new Set();
  for (const p of picked) {
    const key = `${p.docId}:${p.sentence}`;
    if (seenCite.has(key)) continue;
    seenCite.add(key);
    citations.push({ docId: p.docId, title: p.title, snippet: p.sentence });
  }

  return {
    answer: picked.map((p) => p.sentence).join(" "),
    sentences: picked.map((p) => ({ text: p.sentence, docId: p.docId, title: p.title })),
    citations,
    retrieved: hits.map((h) => ({ docId: h.docId, title: h.title, score: Number(h.score.toFixed(4)) })),
  };
}
