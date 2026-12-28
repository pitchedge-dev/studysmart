"use client";

import { useEffect, useState } from "react";
import { Brain } from "lucide-react";
import { BrainDump } from "./GuideSlots";
import { standaloneBrainDumpKey } from "@/lib/brainDump";
import type { AgeTierId } from "@/lib/ageTier";

/**
 * Wave 112 — the standalone 60-Second Brain Dump screen.
 *
 * Before this, the "brain-dump" hub screen rendered the Practice
 * Worksheet (the anchor was wrapped around the wrong tool in
 * app/page.tsx), and the real BrainDump only existed collapsed
 * inside a generated guide — so a student following Battle Arena →
 * Brain Dump, the nav, search, or /features could not find or use
 * it at all.
 *
 * This screen needs no guide and no account: the student types the
 * topic they are dumping about, then the real BrainDump timer +
 * free-write box runs immediately, signed out included. Dumps are
 * saved on this device under a topic-slug key (see
 * standaloneBrainDumpKey), so returning to the same topic shows
 * that topic's earlier dumps.
 *
 * HONESTY: there is deliberately no AI check here. The AI check
 * grades a dump against a study guide's own key concepts, and a
 * standalone topic has none — inventing concepts to grade against
 * would fake the score. The copy says so plainly and points to the
 * in-guide Brain Dump for the AI check.
 */

const TOPIC_STORAGE_KEY = "studysmart-brain-dump-standalone:topic";

export default function BrainDumpStandalone({
  ageTier,
  onMakeGuide,
}: {
  ageTier?: AgeTierId;
  /** Prefill the guide generator with the typed topic (the route
   *  to an AI-checked dump: guide first, Brain Dump inside it). */
  onMakeGuide?: (topic: string) => void;
}) {
  const [topic, setTopic] = useState("");

  // Restore the last topic dumped about, so a returning student
  // lands back on their topic (and its saved dumps) instead of a
  // blank box. Loaded in an effect, not the state initializer, so
  // the server-rendered input and the first client render agree.
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(TOPIC_STORAGE_KEY);
      if (saved) setTopic(saved);
    } catch {
      // Storage unavailable — the box just starts blank.
    }
  }, []);

  function changeTopic(next: string) {
    setTopic(next);
    try {
      window.localStorage.setItem(TOPIC_STORAGE_KEY, next);
    } catch {
      // Storage unavailable — the topic just won't be remembered.
    }
  }

  const trimmedTopic = topic.trim();

  return (
    <section
      id="brain-dump"
      className="card flat-container enter-up scroll-mt-32 p-6"
      aria-label="60-Second Brain Dump"
    >
      <h2 className="flex items-center gap-2 text-lg font-extrabold tracking-tight text-ink-900">
        <Brain className="h-5 w-5 text-brand-600" /> 60-Second Brain Dump
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-ink-500">
        Pick a topic, start the clock, and write down everything you
        remember about it in 60 seconds — no notes, no peeking. The gaps
        are what to study next. Works right here, no study guide and no
        account needed; your dumps are saved on this device.
      </p>

      <label
        htmlFor="brain-dump-topic"
        className="mt-4 block text-sm font-bold text-ink-900"
      >
        What are you dumping about?
      </label>
      <input
        id="brain-dump-topic"
        type="text"
        value={topic}
        onChange={(e) => changeTopic(e.target.value)}
        placeholder="Type a topic — anything you are studying"
        className="input mt-1.5 w-full"
        autoComplete="off"
      />

      <div className="mt-4">
        <BrainDump
          guideKey={standaloneBrainDumpKey(topic)}
          ageTier={ageTier}
          guideTitle={trimmedTopic || undefined}
          standalone
        />
      </div>

      <p className="mt-4 text-sm leading-relaxed text-ink-500">
        Want an AI check of your dump? That needs a study guide&apos;s key
        concepts to grade against, so it lives inside a guide — make a
        guide on this topic, then use the Brain Dump in it.
      </p>
      {onMakeGuide && trimmedTopic && (
        <button
          type="button"
          className="btn-secondary btn-sm mt-2"
          onClick={() => onMakeGuide(trimmedTopic)}
        >
          Make a study guide on “{trimmedTopic}”
        </button>
      )}
    </section>
  );
}
