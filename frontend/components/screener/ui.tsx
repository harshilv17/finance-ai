"use client";

import { useEffect, useRef } from "react";
import type { Row } from "@/lib/screener";

export const pct = (v: number | null | undefined, d = 1) => (v == null ? "—" : `${v > 0 ? "+" : ""}${v.toFixed(d)}`);
export const tone = (v: number | null | undefined) => (v == null ? "" : v > 0 ? "text-accent" : v < 0 ? "text-danger" : "");
export const day = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleDateString("en-IN", { day: "2-digit", month: "short" }) : "—";
export const pill = (on: boolean) =>
  `px-3 py-1.5 rounded-full text-sm border transition-colors ${
    on ? "bg-brand/15 border-brand text-brand" : "bg-panel border-border text-muted hover:text-paper"
  }`;
export const field = "bg-panel border border-border rounded px-2.5 py-1.5 text-sm outline-none focus:border-brand";
export const quiet = "text-sm text-muted hover:text-brand";

export function Segment<T extends string>({ value, options, onChange, label }: {
  value: T; options: readonly (readonly [T, string])[]; onChange: (v: T) => void; label: string;
}) {
  return (
    <div role="group" aria-label={label} className="flex w-max bg-panel border border-border rounded overflow-hidden text-xs">
      {options.map(([v, text]) => (
        <button key={v} aria-pressed={value === v} onClick={() => onChange(v)} className={`px-3 py-1.5 whitespace-nowrap ${value === v ? "bg-brand text-bg font-medium" : "text-muted hover:text-paper"}`}>
          {text}
        </button>
      ))}
    </div>
  );
}

/** Native modal dialog: focus trap, Esc and backdrop come from the browser.
 *  Margins are !important because a parent's space-y-* would otherwise push the dialog down. */
export function Dialog({ open, onClose, title, side, children }: {
  open: boolean; onClose: () => void; title: string; side?: boolean; children: React.ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (open && !d?.open) d?.showModal();
    if (!open && d?.open) d.close();
  }, [open]);
  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onClick={(e) => e.target === ref.current && onClose()}
      data-lenis-prevent
      aria-label={title}
      className={`bg-panel text-paper border border-border p-0 backdrop:bg-black/60 ${
        side ? "!my-0 ml-auto mr-0 h-dvh max-h-none w-full max-w-xl" : "!m-auto rounded-xl w-[calc(100%-2rem)] max-w-4xl max-h-[88vh]"
      }`}
    >
      {open && (
        <div className={`flex flex-col ${side ? "h-full" : "max-h-[88vh]"}`}>
          <div className="flex items-center justify-between px-5 py-4 border-b border-border shrink-0">
            <h2 className="font-display text-xl font-semibold">{title}</h2>
            <button onClick={onClose} aria-label="Close" className="text-muted hover:text-paper text-xl leading-none px-2">×</button>
          </div>
          {children}
        </div>
      )}
    </dialog>
  );
}

/** A button with a small panel under it (a bottom sheet on phones), on the native <details> element.
 *  Closes on outside click or Esc. */
export function Menu({ label, children, wide }: { label: React.ReactNode; children: React.ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    const close = (e: Event) => {
      const d = ref.current;
      if (!d?.open) return;
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !d.contains(e.target as Node)) d.open = false;
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <details ref={ref} className="relative">
      <summary className={`${field} cursor-pointer list-none [&::-webkit-details-marker]:hidden whitespace-nowrap`}>{label} ▾</summary>
      <div data-lenis-prevent className={`fixed inset-x-3 bottom-3 z-40 sm:absolute sm:inset-x-auto sm:bottom-auto sm:left-0 sm:mt-1 ${wide ? "sm:w-96" : "sm:w-64"} max-h-[70vh] overflow-y-auto bg-panel border border-border rounded-lg shadow-xl p-3`}>
        {children}
      </div>
    </details>
  );
}

export function Tier({ t }: { t: Row["rsTier"] }) {
  const c = { A: "bg-accent text-bg", B: "bg-accent/30 text-accent", C: "bg-border text-paper/90", D: "bg-danger/20 text-danger" };
  if (!t) return <span>—</span>;
  return <span className={`inline-block w-5 text-center rounded text-xs font-bold ${c[t]}`}>{t}</span>;
}

export function Badge({ children, on }: { children: React.ReactNode; on?: boolean }) {
  return <span className={`text-[11px] px-1.5 py-0.5 rounded border whitespace-nowrap ${on ? "border-accent/50 text-accent" : "border-border text-muted"}`}>{children}</span>;
}

/** EMA 10/20/50/200: filled when price is above, struck out when below, so it reads without colour. */
export function EmaChips({ r, tf }: { r: Pick<Row, "currentClose" | "ema10" | "ema20" | "ema50" | "ema200"> & Partial<Row>; tf: "D" | "W" }) {
  return (
    <span className="inline-flex gap-1">
      {([10, 20, 50, 200] as const).map((p) => {
        const e = tf === "W" ? r[`wEma${p}`] : r[`ema${p}`];
        const up = e != null && r.currentClose > e;
        return (
          <span key={p} title={e == null ? `EMA ${p}: not enough history` : `${up ? "Above" : "Below"} EMA ${p} (${e})`}
            className={`text-[11px] px-1 rounded ${e == null ? "text-muted/50" : up ? "bg-accent/20 text-accent" : "bg-danger/15 text-danger line-through"}`}>
            {p}
          </span>
        );
      })}
    </span>
  );
}

export const crossText = (n: number | null) =>
  n == null || n === 0 ? "—" : `${n > 0 ? "▲" : "▼"} ${Math.abs(n)}${Math.abs(n) >= 50 ? "+" : ""}`;

export function RsHistory({ h }: { h: (number | null)[] | undefined }) {
  return (
    <>
      {(h ?? []).map((x, i, a) => (
        <span key={i} className={i === a.length - 1 ? "text-paper font-medium" : ""}>
          {x ?? "?"}
          {i < a.length - 1 && <span className="text-muted/60"> → </span>}
        </span>
      ))}
    </>
  );
}
