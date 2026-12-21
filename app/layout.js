export const metadata = {
  title: "chatnext — RAG chat UI",
  description: "Next.js chat UI over a BM25 retrieval API with extractive, cited answers.",
};

export default function RootLayout({ children }) {
  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: "system-ui, -apple-system, Segoe UI, Roboto, sans-serif", background: "#f7f7f8", color: "#111" }}>
        {children}
      </body>
    </html>
  );
}
