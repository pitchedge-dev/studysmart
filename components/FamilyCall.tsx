"use client";

/**
 * Wave 45 Part 5 — Call Parent (child) + incoming-call receiver
 * (parent portal) + Share-a-Code (student), and the light family
 * status hook the home page uses for nav hiding.
 *
 * Signaling: Supabase Realtime broadcast on the family channel,
 * whose name is only handed out by POST /api/family/call-token
 * after server-side membership validation — a child can only ring
 * their own linked family. Audio: WebRTC (getUserMedia + RTCPeer-
 * Connection, public STUN). Honest states for mic-denied /
 * unsupported browsers; nothing here fakes a connected call.
 *
 * NOTE: WebRTC audio cannot be verified headless — it needs two
 * real signed-in browsers (parent portal + child) with microphones.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Phone, PhoneOff, PhoneIncoming, Share2, X } from "lucide-react";
import { getSupabase } from "@/lib/supabase";
import { authedFetch } from "@/lib/authedFetch";
import {
  callTransition,
  type CallState,
  type ChildPermissions,
} from "@/lib/familyPortal";

// ---------------------------------------------------------------------------
// Family status hook (role + child permissions), lightly cached so the
// header button, mascot card and nav gate share one request.
// ---------------------------------------------------------------------------

export type FamilyStatus = {
  loading: boolean;
  live: boolean;
  role: "parent" | "child" | null;
  permissions: ChildPermissions | null;
};

let statusCache: { at: number; userId: string; value: FamilyStatus } | null = null;

export function useFamilyStatus(userId: string | null): FamilyStatus {
  const [status, setStatus] = useState<FamilyStatus>({
    loading: Boolean(userId),
    live: false,
    role: null,
    permissions: null,
  });
  useEffect(() => {
    if (!userId) {
      setStatus({ loading: false, live: false, role: null, permissions: null });
      return;
    }
    if (statusCache && statusCache.userId === userId && Date.now() - statusCache.at < 30_000) {
      setStatus(statusCache.value);
      return;
    }
    let cancelled = false;
    authedFetch("/api/family/me")
      .then((r) => r.json())
      .then((data) => {
        if (cancelled) return;
        const value: FamilyStatus = {
          loading: false,
          live: data?.live === true,
          role: data?.role === "parent" || data?.role === "child" ? data.role : null,
          permissions: (data?.permissions as ChildPermissions | null) ?? null,
        };
        statusCache = { at: Date.now(), userId, value };
        setStatus(value);
      })
      .catch(() => {
        if (!cancelled)
          setStatus({ loading: false, live: false, role: null, permissions: null });
      });
    return () => {
      cancelled = true;
    };
  }, [userId]);
  return status;
}

// ---------------------------------------------------------------------------
// Shared call engine
// ---------------------------------------------------------------------------

type CallToken = {
  role: "parent" | "child";
  userId: string;
  displayName: string;
  channel: string;
};

type Signal = {
  callId: string;
  from: string;
  fromName?: string;
  text?: string;
  sdp?: RTCSessionDescriptionInit;
  candidate?: RTCIceCandidateInit;
};

async function fetchCallToken(): Promise<CallToken | { error: string }> {
  try {
    const res = await authedFetch("/api/family/call-token", { method: "POST" });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data?.ok) {
      return { error: data?.message ?? "Family calling is not available right now." };
    }
    return data as CallToken;
  } catch {
    return { error: "Could not reach the server — check your connection and try again." };
  }
}

function micErrorMessage(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Microphone permission was denied — allow the microphone in your browser to talk. The ring still went through.";
  }
  if (name === "NotFoundError") return "No microphone was found on this device.";
  return "The microphone could not start on this device.";
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: "stun:stun.l.google.com:19302" }],
};

type Engine = {
  state: CallState;
  message: string | null;
  incomingName: string | null;
  quickReply: string | null;
  startCall: () => Promise<void>;
  answer: () => Promise<void>;
  decline: () => void;
  sendQuickReply: (text: string) => void;
  hangup: () => void;
  dismiss: () => void;
};

/**
 * One call engine per mounted surface. `side` is who this browser is:
 * the child rings out; the parent listens for rings. Both join the
 * family channel only after the server hands over its name.
 */
function useCallEngine(side: "child" | "parent", enabled: boolean): Engine {
  const [state, setState] = useState<CallState>("idle");
  const [message, setMessage] = useState<string | null>(null);
  const [incomingName, setIncomingName] = useState<string | null>(null);
  const [quickReply, setQuickReply] = useState<string | null>(null);

  const tokenRef = useRef<CallToken | null>(null);
  const channelRef = useRef<ReturnType<NonNullable<ReturnType<typeof getSupabase>>["channel"]> | null>(null);
  const pcRef = useRef<RTCPeerConnection | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const callIdRef = useRef<string>("");
  const stateRef = useRef<CallState>("idle");
  const iceQueueRef = useRef<RTCIceCandidateInit[]>([]);
  const ringtoneRef = useRef<{ stop: () => void } | null>(null);
  const timeoutRef = useRef<number | null>(null);

  const setCallState = useCallback((event: Parameters<typeof callTransition>[1]) => {
    stateRef.current = callTransition(stateRef.current, event);
    setState(stateRef.current);
  }, []);

  const send = useCallback((event: string, extra: Partial<Signal> = {}) => {
    const ch = channelRef.current;
    const token = tokenRef.current;
    if (!ch || !token) return;
    void ch.send({
      type: "broadcast",
      event,
      payload: {
        callId: callIdRef.current,
        from: token.userId,
        fromName: token.displayName,
        ...extra,
      } satisfies Signal,
    });
  }, []);

  const cleanupMedia = useCallback(() => {
    ringtoneRef.current?.stop();
    ringtoneRef.current = null;
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
    iceQueueRef.current = [];
  }, []);

  const endCall = useCallback(
    (event: "decline" | "quick-reply" | "hangup" | "timeout", note?: string) => {
      cleanupMedia();
      setCallState(event);
      if (note) setMessage(note);
    },
    [cleanupMedia, setCallState]
  );

  const startRingtone = useCallback(() => {
    // WebAudio two-tone ring; browsers may block audio before a user
    // gesture — the banner still shows, which is the honest fallback.
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      let stopped = false;
      const beep = () => {
        if (stopped) return;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.frequency.value = 880;
        gain.gain.value = 0.08;
        osc.connect(gain).connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.4);
      };
      beep();
      const id = window.setInterval(beep, 1600);
      ringtoneRef.current = {
        stop: () => {
          stopped = true;
          window.clearInterval(id);
          void ctx.close().catch(() => undefined);
        },
      };
    } catch {
      /* banner-only ring */
    }
  }, []);

  const ensurePeer = useCallback(async (): Promise<RTCPeerConnection | null> => {
    if (pcRef.current) return pcRef.current;
    if (typeof RTCPeerConnection === "undefined") {
      setMessage("Voice calls are not supported in this browser.");
      return null;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setMessage("This browser cannot use a microphone here (a secure connection is required).");
      return null;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setMessage(micErrorMessage(err));
      return null;
    }
    streamRef.current = stream;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;
    stream.getTracks().forEach((t) => pc.addTrack(t, stream));
    pc.ontrack = (e) => {
      if (!audioRef.current) audioRef.current = new Audio();
      audioRef.current.srcObject = e.streams[0];
      void audioRef.current.play().catch(() => undefined);
    };
    pc.onicecandidate = (e) => {
      if (e.candidate) send("ice", { candidate: e.candidate.toJSON() });
    };
    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "connected") setCallState("connected");
      if (pc.connectionState === "failed" || pc.connectionState === "disconnected") {
        endCall("hangup", "The call connection dropped.");
      }
    };
    return pc;
  }, [send, setCallState, endCall]);

  const flushIce = useCallback(async () => {
    const pc = pcRef.current;
    if (!pc?.remoteDescription) return;
    const queued = iceQueueRef.current.splice(0);
    for (const c of queued) {
      try {
        await pc.addIceCandidate(c);
      } catch {
        /* stale candidate */
      }
    }
  }, []);

  // Join the family channel (parent: listen immediately; child: join
  // lazily on first ring so idle pages hold no socket).
  const joinChannel = useCallback(async (): Promise<boolean> => {
    if (channelRef.current) return true;
    const sb = getSupabase();
    if (!sb) {
      setMessage("Accounts are not set up yet, so family calling cannot start.");
      return false;
    }
    const token = await fetchCallToken();
    if ("error" in token) {
      setMessage(token.error);
      return false;
    }
    tokenRef.current = token;
    const channel = sb.channel(token.channel, {
      config: { broadcast: { self: false } },
    });
    channelRef.current = channel;

    channel.on("broadcast", { event: "ring" }, ({ payload }) => {
      const p = payload as Signal;
      if (side !== "parent" || p.from === token.userId) return;
      if (stateRef.current !== "idle") return; // already busy
      callIdRef.current = p.callId;
      setIncomingName(p.fromName ?? "Your child");
      setMessage(null);
      setCallState("incoming");
      startRingtone();
      timeoutRef.current = window.setTimeout(
        () => endCall("timeout", "Missed call — it rang out."),
        45_000
      );
    });
    channel.on("broadcast", { event: "answer-ready" }, async ({ payload }) => {
      const p = payload as Signal;
      if (side !== "child" || p.callId !== callIdRef.current) return;
      setCallState("answer-ready");
      const pc = await ensurePeer();
      if (!pc) {
        send("hangup");
        endCall("hangup");
        return;
      }
      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);
      send("offer", { sdp: offer });
    });
    channel.on("broadcast", { event: "offer" }, async ({ payload }) => {
      const p = payload as Signal;
      if (side !== "parent" || p.callId !== callIdRef.current || !p.sdp) return;
      const pc = await ensurePeer();
      if (!pc) {
        send("hangup");
        endCall("hangup");
        return;
      }
      await pc.setRemoteDescription(p.sdp);
      await flushIce();
      const answer = await pc.createAnswer();
      await pc.setLocalDescription(answer);
      send("answer", { sdp: answer });
    });
    channel.on("broadcast", { event: "answer" }, async ({ payload }) => {
      const p = payload as Signal;
      if (side !== "child" || p.callId !== callIdRef.current || !p.sdp) return;
      const pc = pcRef.current;
      if (!pc) return;
      await pc.setRemoteDescription(p.sdp);
      await flushIce();
    });
    channel.on("broadcast", { event: "ice" }, async ({ payload }) => {
      const p = payload as Signal;
      if (p.callId !== callIdRef.current || !p.candidate) return;
      const pc = pcRef.current;
      if (pc?.remoteDescription) {
        try {
          await pc.addIceCandidate(p.candidate);
        } catch {
          /* stale candidate */
        }
      } else {
        iceQueueRef.current.push(p.candidate);
      }
    });
    channel.on("broadcast", { event: "decline" }, ({ payload }) => {
      const p = payload as Signal;
      if (p.callId !== callIdRef.current) return;
      endCall("decline", side === "child" ? "Your parent can't talk right now." : undefined);
    });
    channel.on("broadcast", { event: "quick-reply" }, ({ payload }) => {
      const p = payload as Signal;
      if (side !== "child" || p.callId !== callIdRef.current) return;
      setQuickReply(p.text ?? "On my way!");
      endCall("quick-reply");
    });
    channel.on("broadcast", { event: "hangup" }, ({ payload }) => {
      const p = payload as Signal;
      if (p.callId !== callIdRef.current) return;
      endCall("hangup", "Call ended.");
    });

    await new Promise<void>((resolve) => {
      channel.subscribe((status) => {
        if (status === "SUBSCRIBED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          resolve();
        }
      });
    });
    return true;
  }, [side, ensurePeer, flushIce, send, setCallState, startRingtone, endCall]);

  useEffect(() => {
    if (side === "parent" && enabled) void joinChannel();
    return () => {
      cleanupMedia();
      const ch = channelRef.current;
      const sb = getSupabase();
      if (ch && sb) void sb.removeChannel(ch);
      channelRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [side, enabled]);

  const startCall = useCallback(async () => {
    setMessage(null);
    setQuickReply(null);
    if (stateRef.current === "ended") setCallState("reset");
    if (!(await joinChannel())) return;
    callIdRef.current =
      typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : `call-${Date.now()}`;
    setCallState("ring");
    send("ring");
    timeoutRef.current = window.setTimeout(() => {
      send("hangup");
      endCall("timeout", "No answer — your parent may not have the Parent Portal open.");
    }, 45_000);
  }, [joinChannel, send, setCallState, endCall]);

  const answer = useCallback(async () => {
    ringtoneRef.current?.stop();
    ringtoneRef.current = null;
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);
    setCallState("answer");
    // Mic check happens when the offer arrives (ensurePeer); signal
    // readiness first so the child starts the handshake.
    send("answer-ready");
  }, [send, setCallState]);

  const decline = useCallback(() => {
    send("decline");
    endCall("decline");
  }, [send, endCall]);

  const sendQuickReply = useCallback(
    (text: string) => {
      send("quick-reply", { text });
      endCall("quick-reply", `Sent: “${text}”`);
    },
    [send, endCall]
  );

  const hangup = useCallback(() => {
    send("hangup");
    endCall("hangup", "Call ended.");
  }, [send, endCall]);

  const dismiss = useCallback(() => {
    setMessage(null);
    setQuickReply(null);
    setIncomingName(null);
    if (stateRef.current === "ended") setCallState("reset");
  }, [setCallState]);

  return {
    state,
    message,
    incomingName,
    quickReply,
    startCall,
    answer,
    decline,
    sendQuickReply,
    hangup,
    dismiss,
  };
}

// ---------------------------------------------------------------------------
// Child: Call Parent button (header + mascot card variants)
// ---------------------------------------------------------------------------

export function CallParentButton({
  userId,
  variant = "header",
}: {
  userId: string | null;
  variant?: "header" | "card";
}) {
  const status = useFamilyStatus(userId);
  const engine = useCallEngine("child", status.role === "child");
  if (!userId || status.loading || status.role !== "child") return null;

  const busy =
    engine.state === "ringing-out" ||
    engine.state === "connecting" ||
    engine.state === "in-call";

  return (
    <span className={variant === "card" ? "block" : "inline-flex items-center gap-2"}>
      {variant === "card" ? (
        <div className="card flex flex-wrap items-center gap-3 p-4">
          <div className="min-w-0 flex-1">
            <p className="font-extrabold">Need your parent?</p>
            <p className="text-sm text-ink-500">
              Ring them right from StudySMART — it pops up in their Parent Portal.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void engine.startCall()}
            disabled={busy}
            className="btn-primary"
          >
            <Phone className="h-4 w-4" /> Call Parent
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => void engine.startCall()}
          disabled={busy}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1.5 text-xs font-bold text-emerald-700 shadow-sm transition hover:bg-emerald-100 disabled:opacity-60"
        >
          <Phone className="h-3.5 w-3.5" /> Call Parent
        </button>
      )}

      {(busy || engine.quickReply || engine.message) && (
        <div
          role="status"
          className="fixed bottom-24 left-1/2 z-[80] md:bottom-4 w-[min(92vw,420px)] -translate-x-1/2 rounded-2xl border border-ink-100 bg-white p-4 shadow-lift"
        >
          {engine.quickReply ? (
            <p className="text-center text-lg font-extrabold">
              💬 {engine.quickReply}
            </p>
          ) : (
            <p className="text-center font-bold">
              {engine.state === "ringing-out" && "Ringing your parent…"}
              {engine.state === "connecting" && "Connecting…"}
              {engine.state === "in-call" && "You're talking to your parent 🎙️"}
              {engine.state === "ended" && (engine.message ?? "Call ended.")}
              {engine.state === "idle" && engine.message}
            </p>
          )}
          {busy && engine.state !== "in-call" && engine.message && (
            <p className="mt-1 text-center text-sm text-ink-500">{engine.message}</p>
          )}
          <div className="mt-3 flex justify-center gap-2">
            {busy ? (
              <button type="button" onClick={engine.hangup} className="btn-secondary">
                <PhoneOff className="h-4 w-4" /> Hang up
              </button>
            ) : (
              <button type="button" onClick={engine.dismiss} className="btn-secondary">
                OK
              </button>
            )}
          </div>
        </div>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Parent: incoming-call banner + receiver (mounted in the portal)
// ---------------------------------------------------------------------------

export function ParentCallReceiver({ enabled }: { enabled: boolean }) {
  const engine = useCallEngine("parent", enabled);
  const ringing = engine.state === "ringing-in";
  const active = engine.state === "connecting" || engine.state === "in-call";
  if (!enabled) return null;
  if (!ringing && !active && !engine.message) {
    return (
      <p className="text-sm text-ink-500">
        Listening for calls — keep this portal open and a banner will pop up
        here (with a ring) when your child taps Call Parent.
      </p>
    );
  }
  return (
    <div
      role="alert"
      className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4 shadow-soft"
    >
      <p className="flex items-center gap-2 text-lg font-extrabold text-emerald-900">
        <PhoneIncoming className="h-5 w-5 animate-pulse" />
        {ringing && `${engine.incomingName ?? "Your child"} is calling you!`}
        {engine.state === "connecting" && "Connecting…"}
        {engine.state === "in-call" && `Talking with ${engine.incomingName ?? "your child"} 🎙️`}
        {engine.state === "ended" && (engine.message ?? "Call ended.")}
        {engine.state === "idle" && engine.message}
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        {ringing && (
          <>
            <button type="button" onClick={() => void engine.answer()} className="btn-primary">
              <Phone className="h-4 w-4" /> Answer
            </button>
            <button
              type="button"
              onClick={() => engine.sendQuickReply("On my way! 🏃")}
              className="btn-secondary"
            >
              Quick Reply: On My Way
            </button>
            <button type="button" onClick={engine.decline} className="btn-secondary">
              <PhoneOff className="h-4 w-4" /> Decline
            </button>
          </>
        )}
        {active && (
          <button type="button" onClick={engine.hangup} className="btn-secondary">
            <PhoneOff className="h-4 w-4" /> Hang up
          </button>
        )}
        {!ringing && !active && (
          <button type="button" onClick={engine.dismiss} className="btn-secondary">
            OK
          </button>
        )}
      </div>
      {active && engine.message && (
        <p className="mt-2 text-sm text-emerald-900">{engine.message}</p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Student: Share a Code (Profile) — asks a parent to approve
// ---------------------------------------------------------------------------

export function ShareACodeButton({ userId }: { userId: string | null }) {
  const status = useFamilyStatus(userId);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (!userId || status.loading || status.role !== "child") return null;

  async function submit() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await authedFetch("/api/family/share-request", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ recipientName: name, recipientEmail: email }),
      });
      const data = await res.json().catch(() => null);
      setMessage(data?.message ?? "Could not send the request — try again.");
      if (data?.ok) {
        setName("");
        setEmail("");
      }
    } catch {
      setMessage("Could not reach the server — try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex items-center gap-2 text-sm font-bold text-emerald-800"
        aria-expanded={open}
      >
        <Share2 className="h-4 w-4" /> Share a Code
      </button>
      {open && (
        <div className="mt-2 space-y-2">
          <p className="text-xs leading-relaxed text-ink-500">
            Ask to share your family&apos;s spare seat code with a sibling or
            friend. A parent approves it first in the Parent Portal — nothing
            is sent until they say yes.
          </p>
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Their name"
            className="input"
            aria-label="Recipient name"
          />
          <input
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Their email"
            type="email"
            className="input"
            aria-label="Recipient email"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void submit()}
              disabled={busy || !name.trim() || !email.trim()}
              className="btn-primary btn-sm"
            >
              {busy ? "Sending…" : "Ask a parent to approve"}
            </button>
            <button type="button" onClick={() => setOpen(false)} className="btn-secondary btn-sm">
              <X className="h-3.5 w-3.5" /> Close
            </button>
          </div>
          {message && <p className="text-sm font-semibold">{message}</p>}
        </div>
      )}
    </div>
  );
}
