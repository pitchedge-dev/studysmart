"use client";

/**
 * Wave 108 idea 6 — Teacher quick-assign: type a topic, get one
 * link + QR. Students scan/open and land in the generator with the
 * topic prefilled (existing ?topic= flow); optional class code
 * auto-joins via the existing ?classCode= pending-code flow.
 * QR drawn client-side (qrcode pkg) — no third-party service.
 */
import { useEffect, useState } from "react";
import { Check, Copy, Link2, QrCode } from "lucide-react";
import { quickAssignUrl } from "@/lib/wave108Ideas";

export default function TeacherQuickAssign() {
  const [topic, setTopic] = useState("");
  const [classCode, setClassCode] = useState("");
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  const url =
    typeof window !== "undefined" ? quickAssignUrl(window.location.origin, topic, classCode) : null;

  useEffect(() => {
    let live = true;
    if (!url) {
      setQr(null);
      return;
    }
    void import("qrcode")
      .then((m) => m.default.toDataURL(url, { width: 320, margin: 2 }))
      .then((data) => {
        if (live) setQr(data);
      })
      .catch(() => {
        if (live) setQr(null);
      });
    return () => {
      live = false;
    };
  }, [url]);

  async function copy() {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      /* clipboard blocked — link is visible to copy manually */
    }
  }

  return (
    <section className="card p-5 sm:p-6" aria-label="Quick assign">
      <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink-900">
        <Link2 className="h-5 w-5 text-brand-600" /> Quick assign — one link or QR
      </h2>
      <p className="mt-1 text-sm font-medium text-ink-500">
        Type the topic. Students scan or tap and land ready to study it — joined to your class
        automatically if you add the class code.
      </p>
      <div className="mt-4 grid gap-3 sm:grid-cols-[1fr_180px]">
        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder="Topic, e.g. Cell division"
          className="min-h-[48px] rounded-2xl border border-ink-200 px-4 text-base font-medium text-ink-900 outline-none focus:border-brand-500"
          aria-label="Assignment topic"
        />
        <input
          value={classCode}
          onChange={(e) => setClassCode(e.target.value)}
          placeholder="Class code (optional)"
          className="min-h-[48px] rounded-2xl border border-ink-200 px-4 text-base font-medium text-ink-900 outline-none focus:border-brand-500"
          aria-label="Class code (optional)"
        />
      </div>
      {url ? (
        <div className="mt-4 flex flex-wrap items-center gap-4">
          {qr ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={qr} alt="QR code for this assignment link" className="h-40 w-40 rounded-2xl ring-1 ring-ink-100" />
          ) : (
            <div className="flex h-40 w-40 items-center justify-center rounded-2xl bg-ink-50 text-ink-400">
              <QrCode className="h-8 w-8" />
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="break-all rounded-xl bg-ink-50 px-3 py-2 text-xs font-semibold text-ink-700">{url}</p>
            <button type="button" onClick={copy} className="btn-primary mt-3">
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              {copied ? "Copied" : "Copy link"}
            </button>
            <p className="mt-2 text-xs font-medium text-ink-400">
              Put the QR on the board — class joins in about 30 seconds.
            </p>
          </div>
        </div>
      ) : (
        <p className="mt-4 text-sm font-medium text-ink-400">Your link and QR appear here.</p>
      )}
    </section>
  );
}
