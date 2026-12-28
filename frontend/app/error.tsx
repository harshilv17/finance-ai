"use client";

/** Shown in place of a page that crashed. The menu around it keeps working. */
export default function Crashed({ reset }: { error: Error; reset: () => void }) {
  return (
    <main className="max-w-xl mx-auto px-4 py-24 text-center text-sm">
      <h1 className="font-display text-2xl font-bold">This page stopped working</h1>
      <p className="mt-2 text-muted">Your lists, notes and saved filters are safe. Try again, and if it keeps happening, reload the page.</p>
      <button onClick={reset} className="mt-5 rounded-full bg-brand text-bg font-semibold px-5 py-2.5">Try again</button>
    </main>
  );
}
