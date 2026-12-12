"use client";

/**
 * 3-second mic & camera calibration before a scored Music Studio run
 * (Wave 43 Job G).
 *
 * - Mic: measures the room's ambient noise floor for 3 seconds
 *   (stay quiet, don't play). A too-loud room warns plainly — the
 *   student retries somewhere quieter or continues with the warning
 *   attached to the score. Never a silent unfair low score.
 * - Camera: mirror view with the camera-coach alignment guides.
 *   The only automatic checks are that the picture isn't too dark
 *   or blank/covered (measured from real frame pixels). Whether the
 *   instrument and hands are in frame is the student's own
 *   confirmation — there is no recognition model, and the UI says
 *   so instead of faking a pass.
 * - Nothing is recorded or uploaded. Mic tracks stop as soon as the
 *   measurement ends; camera tracks stop when the panel closes.
 */

import { useEffect, useRef, useState } from "react";
import { Camera, Check, Mic, RotateCcw, TriangleAlert, X } from "lucide-react";
import {
  CALIBRATION_MS,
  NOISE_BAND_LABELS,
  calibrationIsFresh,
  classifyFramePicture,
  classifyNoise,
  frameLumaStats,
  frameRms,
  framingGuidance,
  noiseGuidance,
  rmsToDbfs,
  summarizeNoiseFloor,
  type CalibrationResult,
  type FramePicture,
  type FramingStatus,
  type NoiseBand,
  type NoiseFloorSummary,
} from "@/lib/musicCalibration";

type Phase = "intro" | "measuring" | "result" | "error";

export default function MusicCalibration({
  purpose,
  existing,
  onDone,
  onCancel,
}: {
  /** What is about to be scored, e.g. "the pitch test". */
  purpose: string;
  existing: CalibrationResult | null;
  onDone: (result: CalibrationResult) => void;
  onCancel: () => void;
}) {
  const [phase, setPhase] = useState<Phase>("intro");
  const [useCamera, setUseCamera] = useState(true);
  const [progress, setProgress] = useState(0);
  const [liveDb, setLiveDb] = useState<number | null>(null);
  const [liveBand, setLiveBand] = useState<NoiseBand | null>(null);
  const [noise, setNoise] = useState<NoiseFloorSummary | null>(null);
  const [band, setBand] = useState<NoiseBand | null>(null);
  const [framing, setFraming] = useState<FramingStatus>("cant-verify");
  const [framePicture, setFramePicture] = useState<FramePicture | null>(null);
  const [selfConfirmed, setSelfConfirmed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const micStreamRef = useRef<MediaStream | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const timersRef = useRef<number[]>([]);
  const liveBandRef = useRef<NoiseBand | null>(null);
  const doneRef = useRef(false);
  const audioCtxRef = useRef<AudioContext | null>(null);

  const existingFresh = calibrationIsFresh(existing, Date.now());
  const existingAgeMin = existing
    ? Math.max(0, Math.round((Date.now() - existing.completedAtMs) / 60000))
    : 0;

  function stopTracks(): void {
    micStreamRef.current?.getTracks().forEach((t) => t.stop());
    micStreamRef.current = null;
    cameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    cameraStreamRef.current = null;
    if (videoRef.current) videoRef.current.srcObject = null;
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      timersRef.current.forEach((t) => window.clearInterval(t));
      timersRef.current.forEach((t) => window.clearTimeout(t));
      stopTracks();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function startMeasuring(): Promise<void> {
    stopTracks(); // retry: never leak the previous attempt's streams
    setError(null);
    setNoise(null);
    setBand(null);
    setSelfConfirmed(false);
    setFramePicture(null);
    liveBandRef.current = null;
    setLiveBand(null);
    setLiveDb(null);
    setProgress(0);

    // Mic first — it is the one scoring depends on. Raw audio (no
    // noise suppression / auto-gain) so the floor is honest; some
    // browsers ignore these, which is why the result is labelled
    // "relative to your mic".
    let micStream: MediaStream;
    try {
      micStream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
        },
        video: false,
      });
    } catch {
      setPhase("error");
      setError(
        "The microphone couldn't be opened — check the browser permission and try again. Calibration needs the mic, and so does scoring."
      );
      return;
    }
    micStreamRef.current = micStream;

    // Camera is optional and separate: a denial must not block the
    // mic measurement, it just records "can't verify framing".
    let cameraStatus: FramingStatus = "camera-off";
    if (useCamera) {
      try {
        const cam = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: "user" },
          audio: false,
        });
        cameraStreamRef.current = cam;
        cameraStatus = "cant-verify"; // until the student confirms
      } catch {
        cameraStatus = "no-permission";
      }
    }
    setFraming(cameraStatus);
    setPhase("measuring");

    // Attach the preview once the measuring UI (with <video>) is up.
    window.setTimeout(() => {
      if (videoRef.current && cameraStreamRef.current) {
        videoRef.current.srcObject = cameraStreamRef.current;
        void videoRef.current.play().catch(() => undefined);
      }
    }, 0);

    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Ctor) {
      stopTracks();
      setPhase("error");
      setError("Audio isn't available in this browser, so calibration can't run.");
      return;
    }
    const ctx = new Ctor();
    audioCtxRef.current = ctx;
    const source = ctx.createMediaStreamSource(micStream);
    const analyser = ctx.createAnalyser();
    analyser.fftSize = 4096;
    source.connect(analyser);
    const buffer = new Float32Array(analyser.fftSize);
    const samples: number[] = [];
    const startedAt = performance.now();

    // Frame-picture sampling from real pixels (dark / blank check).
    const canvas = document.createElement("canvas");
    canvas.width = 64;
    canvas.height = 36;
    const canvasCtx = canvas.getContext("2d", { willReadFrequently: true });
    let lastPicture: FramePicture | null = null;
    const sampleFrame = () => {
      const video = videoRef.current;
      if (!video || !canvasCtx || video.readyState < 2) return;
      try {
        canvasCtx.drawImage(video, 0, 0, canvas.width, canvas.height);
        const data = canvasCtx.getImageData(0, 0, canvas.width, canvas.height);
        const stats = frameLumaStats(data.data);
        lastPicture = classifyFramePicture(stats.meanLuma, stats.lumaStdDev);
        setFramePicture(lastPicture);
      } catch {
        // Frame not readable — stays "can't verify".
      }
    };

    const tick = window.setInterval(() => {
      analyser.getFloatTimeDomainData(buffer);
      const rms = frameRms(buffer);
      samples.push(rms);
      const db = rmsToDbfs(rms);
      setLiveDb(db);
      const nextBand = classifyNoise(db, liveBandRef.current);
      liveBandRef.current = nextBand;
      setLiveBand(nextBand);
      setProgress(Math.min(1, (performance.now() - startedAt) / CALIBRATION_MS));
    }, 50);
    const frameTick = window.setInterval(sampleFrame, 500);
    timersRef.current.push(tick, frameTick);

    const finish = window.setTimeout(() => {
      window.clearInterval(tick);
      window.clearInterval(frameTick);
      sampleFrame();
      // Mic measurement done — stop the mic tracks immediately.
      micStream.getTracks().forEach((t) => t.stop());
      if (micStreamRef.current === micStream) micStreamRef.current = null;
      void ctx.close().catch(() => undefined);
      if (audioCtxRef.current === ctx) audioCtxRef.current = null;
      const summary = summarizeNoiseFloor(samples);
      if (!summary) {
        stopTracks();
        setPhase("error");
        setError("No sound reached the microphone during calibration — check it isn't muted, then try again.");
        return;
      }
      setNoise(summary);
      setBand(classifyNoise(summary.noiseFloorDbfs));
      setFramePicture(lastPicture);
      setProgress(1);
      setPhase("result");
      // Keep the camera preview up for the framing self-check; it is
      // stopped on continue / cancel / unmount.
      window.setTimeout(() => {
        if (videoRef.current && cameraStreamRef.current) {
          videoRef.current.srcObject = cameraStreamRef.current;
          void videoRef.current.play().catch(() => undefined);
        }
      }, 0);
    }, CALIBRATION_MS);
    timersRef.current.push(finish);
  }

  function finishWith(acknowledgedWarning: boolean): void {
    if (!noise || !band || doneRef.current) return;
    doneRef.current = true;
    const finalFraming: FramingStatus =
      framing === "cant-verify" && selfConfirmed && framePicture === "usable-image"
        ? "self-confirmed"
        : framing;
    stopTracks();
    onDone({
      noise,
      band,
      framing: finalFraming,
      framePicture,
      acknowledgedWarning,
      completedAtMs: Date.now(),
    });
  }

  function cancel(): void {
    timersRef.current.forEach((t) => window.clearInterval(t));
    timersRef.current.forEach((t) => window.clearTimeout(t));
    stopTracks();
    onCancel();
  }

  const cameraPreview = (framing === "cant-verify" || framing === "self-confirmed") && useCamera;

  return (
    <div className="rounded-2xl border border-brand-200 bg-brand-50/60 p-4 dark:border-brand-900/50 dark:bg-brand-950/30">
      <h3 className="flex items-center gap-2 text-base font-extrabold">
        <Mic className="h-5 w-5 text-brand-600" /> Mic &amp; camera check (3 seconds)
      </h3>

      {phase === "intro" && (
        <div className="mt-2 space-y-3 text-sm leading-relaxed">
          <p>
            Before {purpose}, the app listens to the room for 3 seconds to
            measure background noise — scoring in a loud room would be
            unfair, because noise alone can fool the pitch detector. Stay
            quiet and don&apos;t play during the check. Nothing is recorded
            or uploaded.
          </p>
          <label className="flex cursor-pointer items-center gap-2 font-semibold">
            <input
              type="checkbox"
              checked={useCamera}
              onChange={(e) => setUseCamera(e.target.checked)}
              className="accent-brand-600"
            />
            <Camera className="h-4 w-4" /> Also check camera framing (mirror view — you confirm your instrument and hands are in frame; the app can&apos;t verify that itself)
          </label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => void startMeasuring()}>
              <Mic className="h-4 w-4" /> Start 3-second check
            </button>
            {existingFresh && existing && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  if (doneRef.current) return;
                  doneRef.current = true;
                  // Reuse is explicit, and a too-loud calibration can
                  // only be reused with the warning acknowledged.
                  stopTracks();
                  onDone({
                    ...existing,
                    acknowledgedWarning:
                      existing.acknowledgedWarning || existing.band === "too-loud",
                  });
                }}
              >
                Use check from {existingAgeMin === 0 ? "just now" : `${existingAgeMin} min ago`} ({NOISE_BAND_LABELS[existing.band].toLowerCase()})
                {existing.band === "too-loud" ? " — with warning" : ""}
              </button>
            )}
            <button type="button" className="btn-secondary" onClick={cancel}>
              <X className="h-4 w-4" /> Cancel
            </button>
          </div>
          {existingFresh && existing?.band === "too-loud" && (
            <p className="flex items-start gap-1.5 font-medium text-amber-700 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
              Your last check found the room too loud for reliable scoring.
              Re-check somewhere quieter, or reuse it knowing the warning
              stays attached to your score.
            </p>
          )}
        </div>
      )}

      {phase === "measuring" && (
        <div className="mt-2 space-y-3 text-sm">
          <p className="font-semibold">Listening to the room… stay quiet, don&apos;t play yet.</p>
          <div className="h-2.5 w-full overflow-hidden rounded-full bg-ink-100 dark:bg-ink-700">
            <div
              className="h-full bg-brand-500 transition-[width] duration-100"
              style={{ width: `${Math.round(progress * 100)}%` }}
            />
          </div>
          <p className="text-ink-500">
            {liveDb === null
              ? "Measuring…"
              : `Room level right now: about ${Math.round(liveDb)} dB relative to your mic${liveBand ? ` — ${NOISE_BAND_LABELS[liveBand].toLowerCase()}` : ""}.`}
          </p>
          {cameraPreview && (
            <div className="relative overflow-hidden rounded-xl border border-ink-200 bg-black dark:border-ink-700">
              <video ref={videoRef} playsInline muted className="aspect-video w-full object-cover" />
              <div aria-hidden className="pointer-events-none absolute inset-0">
                <div className="absolute inset-x-8 top-1/2 h-px bg-white/70" />
                <div className="absolute inset-y-8 left-1/2 w-px bg-white/70" />
                <div className="absolute left-1/2 top-3 -translate-x-1/2 rounded-full bg-black/60 px-3 py-1 text-xs font-semibold text-white">
                  Line your instrument and hands up with the guides
                </div>
              </div>
            </div>
          )}
          <button type="button" className="btn-secondary" onClick={cancel}>
            <X className="h-4 w-4" /> Cancel check
          </button>
        </div>
      )}

      {phase === "result" && noise && band && (
        <div className="mt-2 space-y-3 text-sm leading-relaxed">
          <p
            className={`flex items-start gap-1.5 font-bold ${
              band === "too-loud"
                ? "text-red-700 dark:text-red-300"
                : band === "classroom"
                  ? "text-amber-700 dark:text-amber-300"
                  : "text-emerald-700 dark:text-emerald-300"
            }`}
          >
            {band === "quiet" ? (
              <Check className="mt-0.5 h-4 w-4 shrink-0" />
            ) : (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
            )}
            {NOISE_BAND_LABELS[band]} — noise floor about {Math.round(noise.noiseFloorDbfs)} dB relative to your mic.
          </p>
          {noiseGuidance(band).map((line) => (
            <p key={line}>{line}</p>
          ))}
          {noise.transientDetected && band !== "too-loud" && (
            <p>A loud sound was heard during the check, but the steady background level is what counts above. If that was someone about to keep making noise, check again.</p>
          )}

          {cameraPreview && (
            <div className="space-y-2">
              <div className="relative overflow-hidden rounded-xl border border-ink-200 bg-black dark:border-ink-700">
                <video ref={videoRef} playsInline muted className="aspect-video w-full object-cover" />
                <div aria-hidden className="pointer-events-none absolute inset-0">
                  <div className="absolute inset-x-8 top-1/2 h-px bg-white/70" />
                  <div className="absolute inset-y-8 left-1/2 w-px bg-white/70" />
                </div>
              </div>
              <p>{framingGuidance(selfConfirmed && framePicture === "usable-image" ? "self-confirmed" : framing, framePicture)}</p>
              <label
                className={`flex items-center gap-2 font-semibold ${framePicture === "usable-image" ? "cursor-pointer" : "opacity-60"}`}
              >
                <input
                  type="checkbox"
                  checked={selfConfirmed}
                  disabled={framePicture !== "usable-image"}
                  onChange={(e) => setSelfConfirmed(e.target.checked)}
                  className="accent-brand-600"
                />
                I can see my instrument and hands in the frame
                {framePicture !== "usable-image" && " (fix the picture first — see above)"}
              </label>
            </div>
          )}
          {!cameraPreview && <p>{framingGuidance(framing, framePicture)}</p>}

          <div className="flex flex-wrap gap-2">
            {band === "too-loud" ? (
              <>
                <button type="button" className="btn-primary" onClick={() => void startMeasuring()}>
                  <RotateCcw className="h-4 w-4" /> Check again (quieter spot)
                </button>
                <button type="button" className="btn-secondary" onClick={() => finishWith(true)}>
                  <TriangleAlert className="h-4 w-4" /> Continue anyway — warning stays on my score
                </button>
              </>
            ) : (
              <>
                <button type="button" className="btn-primary" onClick={() => finishWith(false)}>
                  <Check className="h-4 w-4" /> Continue to {purpose}
                </button>
                <button type="button" className="btn-secondary" onClick={() => void startMeasuring()}>
                  <RotateCcw className="h-4 w-4" /> Check again
                </button>
              </>
            )}
            <button type="button" className="btn-secondary" onClick={cancel}>
              <X className="h-4 w-4" /> Cancel
            </button>
          </div>
        </div>
      )}

      {phase === "error" && (
        <div className="mt-2 space-y-3 text-sm">
          <p className="font-medium text-red-600">{error}</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className="btn-primary" onClick={() => setPhase("intro")}>
              <RotateCcw className="h-4 w-4" /> Try again
            </button>
            <button type="button" className="btn-secondary" onClick={cancel}>
              <X className="h-4 w-4" /> Cancel
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
