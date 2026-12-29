"use client";

import { useEffect, useState } from "react";
import { Dialog } from "@/components/screener/ui";
import { download } from "@/lib/lists";
import { caption, poster, type PosterOf } from "@/lib/poster";
import type { ListKey, TonightData } from "@/lib/tonight";

const NAMES: Record<PosterOf, string> = { all: "The whole night", out: "Breakouts", up: "New uptrends", down: "Dropped out" };

/** The daily snapshot: choose what it shows, see it, then share or save it with words to match. */
export default function Snapshot({ data, start, onClose }: { data: TonightData; start: PosterOf; onClose: () => void }) {
  const [of, setOf] = useState(start);
  const [pic, setPic] = useState<{ file: File; url: string } | null>(null);
  const [msg, setMsg] = useState("");
  const options = (["all", "out", "up", "down"] as PosterOf[]).filter((k) => (k === "all" ? data.trends : data.counts[k as ListKey] > 0));
  useEffect(() => {
    let url = "", live = true;
    poster(data, of).then((b) => {
      if (!live) return;
      url = URL.createObjectURL(b);
      setPic({ file: new File([b], `tonight-${data.scanDate}-${of}.png`, { type: "image/png" }), url });
    }).catch((e) => live && setMsg((e as Error).message));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [data, of]);
  const words = caption(data, of);
  const canShare = !!pic && !!navigator.canShare?.({ files: [pic.file] });
  const big = "h-11 rounded-full px-6 font-semibold disabled:opacity-40";
  return (
    <Dialog open onClose={onClose} title="Tonight's snapshot">
      <div className="grid gap-6 overflow-y-auto overscroll-contain p-5 sm:grid-cols-[minmax(0,18rem)_minmax(0,1fr)]">
        {/* eslint-disable-next-line @next/next/no-img-element -- made in the browser a moment ago */}
        {pic ? <img src={pic.url} alt={words} width={1080} height={1350} className="mx-auto max-h-[46vh] w-auto rounded-lg sm:max-h-none sm:w-full" /> : <div className="bone aspect-[4/5] w-full rounded-lg" />}
        <div className="space-y-5">
          <div role="group" aria-label="What it shows" className="flex flex-wrap gap-2">
            {options.map((k) => <button key={k} aria-pressed={of === k} onClick={() => { setOf(k); setMsg(""); }} className={`h-10 rounded-full border-2 border-paper px-4 text-sm font-semibold ${of === k ? "bg-paper text-bg" : "hover:bg-bg"}`}>{NAMES[k]}</button>)}
          </div>
          <p className="max-h-52 overflow-y-auto whitespace-pre-line rounded-lg bg-bg p-4 text-sm leading-relaxed">{words}</p>
          <div className="flex flex-wrap gap-2">
            {canShare && <button onClick={() => navigator.share({ files: [pic!.file], text: words }).catch(() => {})} className={`${big} bg-paper text-bg`}>Share</button>}
            <button disabled={!pic} onClick={() => { download(pic!.file.name, pic!.file); setMsg("Picture saved"); }} className={`${big} ${canShare ? "border-2 border-paper" : "bg-paper text-bg"}`}>Save picture</button>
            <button onClick={() => navigator.clipboard.writeText(words).then(() => setMsg("Words copied"), () => setMsg("Couldn't copy. Select the words above instead."))} className={`${big} border-2 border-paper`}>Copy words</button>
          </div>
          <p role="status" className="min-h-5 text-sm">{msg}</p>
        </div>
      </div>
    </Dialog>
  );
}
