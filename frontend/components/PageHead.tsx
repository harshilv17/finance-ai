/** The coloured band every page opens with: one large line, then what to know about it. */
export default function PageHead({ title, children, aside, below, wide = "max-w-[1400px]" }: { title: React.ReactNode; children?: React.ReactNode; aside?: React.ReactNode; below?: React.ReactNode; wide?: string }) {
  return (
    <header className="border-b border-ask-line bg-ask">
      <div className={`mx-auto flex flex-wrap items-end justify-between gap-x-10 gap-y-5 px-5 pb-8 pt-7 sm:pt-12 ${wide}`}>
        <div className="min-w-0 max-w-3xl">
          <h1 className="text-balance font-display text-[clamp(2.1rem,8vw,3.6rem)] font-extrabold leading-[1] tracking-[-0.035em]">{title}</h1>
          {children && <div className="mt-4 text-[17px] leading-relaxed">{children}</div>}
        </div>
        {aside}
        {below && <div className="w-full">{below}</div>}
      </div>
    </header>
  );
}
