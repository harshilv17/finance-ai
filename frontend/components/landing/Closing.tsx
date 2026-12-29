import Link from "next/link";

export default function Closing() {
  return (
    <section className="border-t border-border/60">
      <div className="max-w-[1400px] mx-auto px-5 pt-24 pb-12">
        <h2 className="font-display font-bold tracking-tight leading-tight text-3xl md:text-5xl max-w-3xl">
          A new scan runs every weekday at 4:30 PM.
        </h2>
        <p className="mt-4 text-muted max-w-lg">An hour after the NSE closes. Yesterday&apos;s list stays up until the new one is ready.</p>
        <Link href="/screener" className="mt-8 inline-flex items-center gap-2 rounded-full bg-paper text-bg font-semibold px-6 py-3 hover:opacity-85 transition-opacity">
          Open screener <span aria-hidden>→</span>
        </Link>
        <footer className="mt-24 pt-6 border-t border-border/60 flex flex-wrap gap-4 justify-between text-xs text-muted">
          <span>Finance AI · not investment advice</span>
          <span>End-of-day data. The AI can be wrong, so check the numbers before you trade.</span>
        </footer>
      </div>
    </section>
  );
}
