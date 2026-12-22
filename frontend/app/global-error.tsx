"use client";

/** When even the frame around the pages stopped: without its styles, but with a way on. */
export default function GlobalError({ error, reset }: { error: Error; reset: () => void }) {
  return (
    <html lang="en">
      <body style={{ fontFamily: "sans-serif", margin: "15vh auto", maxWidth: "36rem" }}>
        <h1>The app stopped on an error</h1>
        <p>What was saved is not affected. If it happens again, report it with this text:</p>
        <pre style={{ whiteSpace: "pre-wrap" }}>{error.message || "No further details"}</pre>
        <button onClick={reset}>Try again</button>
      </body>
    </html>
  );
}
