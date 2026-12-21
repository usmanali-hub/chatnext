"use client";

import { useEffect, useRef, useState } from "react";

const STARTERS = [
  "How do refunds work?",
  "What are the API rate limits?",
  "How do I reset my password?",
  "How long are file versions kept?",
];

export default function Page() {
  const [messages, setMessages] = useState([
    {
      role: "assistant",
      text: "Ask a question about the bundled support docs. Answers are extractive: sentences lifted from retrieved docs, with citations.",
      citations: [],
      meta: null,
    },
  ]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const bottomRef = useRef(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  async function ask(question) {
    const q = (question ?? input).trim();
    if (!q || busy) return;
    setInput("");
    setBusy(true);
    setMessages((m) => [...m, { role: "user", text: q }, { role: "assistant", text: "", citations: [], meta: null }]);

    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: q }),
      });
      if (!res.ok || !res.body) throw new Error(`Request failed: ${res.status}`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let answer = "";

      const patchLast = (patch) =>
        setMessages((m) => {
          const copy = [...m];
          copy[copy.length - 1] = { ...copy[copy.length - 1], ...patch };
          return copy;
        });

      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split("\n\n");
        buffer = events.pop() ?? "";
        for (const raw of events) {
          let event = "message";
          let data = "";
          for (const line of raw.split("\n")) {
            if (line.startsWith("event:")) event = line.slice(6).trim();
            if (line.startsWith("data:")) data += line.slice(5).trim();
          }
          if (!data) continue;
          const parsed = JSON.parse(data);
          if (event === "token") {
            answer += parsed.text;
            patchLast({ text: answer });
          } else if (event === "citations") {
            patchLast({
              citations: parsed.citations ?? [],
              meta: {
                latencyMs: parsed.latencyMs,
                retrievedCount: (parsed.retrieved ?? []).length,
                mode: parsed.mode,
              },
            });
          }
        }
      }
    } catch (err) {
      setMessages((m) => {
        const copy = [...m];
        copy[copy.length - 1] = { ...copy[copy.length - 1], text: `Error: ${err.message}` };
        return copy;
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <main style={{ maxWidth: 760, margin: "0 auto", padding: "24px 16px 40px" }}>
      <header style={{ marginBottom: 16 }}>
        <h1 style={{ fontSize: 24, margin: "0 0 4px" }}>chatnext</h1>
        <p style={{ margin: 0, color: "#555", fontSize: 14 }}>
          Next.js chat UI on a BM25 RAG API. Extractive answers with citations, streamed over SSE. No API key needed.
        </p>
      </header>

      <div style={{ display: "flex", flexDirection: "column", gap: 12, minHeight: 320 }}>
        {messages.map((m, i) => (
          <div
            key={i}
            style={{
              alignSelf: m.role === "user" ? "flex-end" : "flex-start",
              maxWidth: "88%",
              background: m.role === "user" ? "#111" : "#fff",
              color: m.role === "user" ? "#fff" : "#111",
              border: "1px solid #e3e3e6",
              borderRadius: 12,
              padding: "10px 12px",
            }}
          >
            <div style={{ fontSize: 12, opacity: 0.6, marginBottom: 4 }}>{m.role === "user" ? "You" : "Assistant"}</div>
            <div style={{ whiteSpace: "pre-wrap", lineHeight: 1.5, fontSize: 15 }}>{m.text || "…"}</div>
            {m.citations?.length > 0 && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8 }}>
                {m.citations.map((c, j) => (
                  <span
                    key={j}
                    title={c.snippet}
                    style={{ fontSize: 12, background: "#eef2ff", border: "1px solid #c7d2fe", borderRadius: 999, padding: "2px 8px" }}
                  >
                    [{c.docId}] {c.title}
                  </span>
                ))}
              </div>
            )}
            {m.meta && (
              <div style={{ fontSize: 12, color: "#666", marginTop: 8 }}>
                {m.meta.retrievedCount} chunks retrieved · {m.meta.latencyMs} ms server time · {m.meta.mode}
              </div>
            )}
          </div>
        ))}
        <div ref={bottomRef} />
      </div>

      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, margin: "16px 0 10px" }}>
        {STARTERS.map((s) => (
          <button
            key={s}
            onClick={() => ask(s)}
            disabled={busy}
            style={{ fontSize: 13, border: "1px solid #d4d4d8", background: "#fff", borderRadius: 999, padding: "5px 10px", cursor: "pointer" }}
          >
            {s}
          </button>
        ))}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          ask();
        }}
        style={{ display: "flex", gap: 8 }}
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          placeholder="Ask about billing, API keys, sharing, backups…"
          style={{ flex: 1, padding: "10px 12px", borderRadius: 10, border: "1px solid #d4d4d8", fontSize: 15 }}
        />
        <button
          type="submit"
          disabled={busy || !input.trim()}
          style={{ padding: "10px 16px", borderRadius: 10, border: "none", background: "#111", color: "#fff", fontSize: 15, cursor: "pointer" }}
        >
          {busy ? "…" : "Send"}
        </button>
      </form>
    </main>
  );
}
