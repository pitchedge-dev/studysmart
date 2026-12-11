"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, X } from "lucide-react";
import { extractCodeFromQrText } from "@/lib/signupCode";

/**
 * QR code scanner for the sign-up code box (Wave 38 Job C).
 * Camera via getUserMedia + the browser's BarcodeDetector where
 * available (Chrome/Android). No new dependency. Where the
 * camera or BarcodeDetector is unavailable — or permission is
 * refused — it says so plainly and the manual code box stays the
 * working path; it never pretends to have scanned anything.
 */
export default function QrCodeScanner({
  onResult,
  onClose,
}: {
  onResult: (code: string) => void;
  onClose: () => void;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let raf = 0;
    let cancelled = false;

    async function start() {
      const Detector = (
        window as unknown as {
          BarcodeDetector?: new (opts?: {
            formats?: string[];
          }) => {
            detect: (
              source: HTMLVideoElement,
            ) => Promise<Array<{ rawValue?: string }>>;
          };
        }
      ).BarcodeDetector;
      if (!Detector || !navigator.mediaDevices?.getUserMedia) {
        setStarting(false);
        setError(
          "QR scanning isn't available in this browser — type the code in the box instead.",
        );
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "environment" },
          audio: false,
        });
      } catch {
        if (!cancelled) {
          setStarting(false);
          setError(
            "Camera access was refused or no camera was found — type the code in the box instead.",
          );
        }
        return;
      }
      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setStarting(false);
      const detector = new Detector({ formats: ["qr_code"] });
      const tick = async () => {
        if (cancelled) return;
        try {
          const codes = await detector.detect(video);
          const raw = codes.find((c) => c.rawValue)?.rawValue;
          if (raw) {
            const code = extractCodeFromQrText(raw);
            if (code) {
              onResult(code);
              return;
            }
          }
        } catch {
          // A frame that cannot be read is normal; keep scanning.
        }
        raf = requestAnimationFrame(() => void tick());
      };
      void tick();
    }

    void start();
    return () => {
      cancelled = true;
      cancelAnimationFrame(raf);
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-ink-900/60 p-4"
      role="dialog"
      aria-label="Scan QR code"
    >
      <div className="card w-full max-w-sm p-4 shadow-lift">
        <div className="flex items-center justify-between">
          <h3 className="text-base font-extrabold">Scan QR Code</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close scanner"
            className="rounded-full p-2 text-ink-400 hover:bg-ink-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        {error ? (
          <p className="feedback-neutral mt-3">{error}</p>
        ) : (
          <>
            <video
              ref={videoRef}
              playsInline
              muted
              className="mt-3 aspect-square w-full rounded-xl bg-black object-cover"
            />
            <p className="mt-2 flex items-center gap-2 text-sm text-ink-500">
              {starting && <Loader2 className="h-4 w-4 animate-spin" />}
              Point your camera at the QR code your school gave you.
            </p>
          </>
        )}
        <button
          type="button"
          onClick={onClose}
          className="btn-secondary mt-3 w-full justify-center"
        >
          Type the code instead
        </button>
      </div>
    </div>
  );
}
