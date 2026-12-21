import { composeAnswer } from "../../../lib/retrieval.js";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function sse(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/**
 * POST { question } -> Server-Sent Events:
 *   event: token      { text }          (word-ish chunks of the answer)
 *   event: citations  { citations, retrieved, latencyMs }
 *   event: done       { ok: true }
 *
 * Extractive mode: works with no API key. The answer is composed from
 * retrieved corpus sentences (see lib/retrieval.js).
 *
 * If LLM_API_URL is set, a deployment may proxy generation to that
 * endpoint instead; this route does not fake an LLM call. The extractive
 * path remains the default and the fallback.
 */
export async function POST(request) {
  let body;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: "Invalid JSON body" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }
  const question = typeof body?.question === "string" ? body.question.trim() : "";
  if (!question) {
    return new Response(JSON.stringify({ error: "question is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  const started = Date.now();
  const result = composeAnswer(question);
  const latencyMs = Date.now() - started;

  const encoder = new TextEncoder();
  const words = result.answer.split(/(\s+)/).filter((w) => w.length > 0);

  const stream = new ReadableStream({
    async start(controller) {
      // Stream in small word groups so the UI renders progressively.
      const groupSize = 3;
      for (let i = 0; i < words.length; i += groupSize) {
        controller.enqueue(
          encoder.encode(sse("token", { text: words.slice(i, i + groupSize).join("") }))
        );
        // Small delay makes streaming visible; total added time stays < ~150ms.
        await new Promise((r) => setTimeout(r, 10));
      }
      controller.enqueue(
        encoder.encode(
          sse("citations", {
            citations: result.citations,
            retrieved: result.retrieved,
            latencyMs,
            mode: process.env.LLM_API_URL ? "extractive (LLM_API_URL set; proxy not invoked)" : "extractive",
          })
        )
      );
      controller.enqueue(encoder.encode(sse("done", { ok: true })));
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
    },
  });
}
