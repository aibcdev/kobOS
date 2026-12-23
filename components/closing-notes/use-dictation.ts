"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { joinFinals } from "@/lib/closing-notes/transcript";

type Recognition = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((ev: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onerror: ((ev: { error?: string }) => void) | null;
  onend: (() => void) | null;
};

function recognitionCtor(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const MAX_SECONDS = 120;
const never = () => () => undefined;

/**
 * Tap to start, tap to stop, using the browser's own speech-to-text. KOB only ever gets the words. Phones end a
 * session after a pause, so it restarts until the owner stops; each stretch is handed over once.
 */
export function useDictation({ lang, onStretch }: { lang: string; onStretch: (words: string) => void }) {
  const supported = useSyncExternalStore(never, () => recognitionCtor() !== null, () => true);
  const [listening, setListening] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [interim, setInterim] = useState("");
  const [error, setError] = useState<string | null>(null);
  const wanted = useRef(false);
  const rec = useRef<Recognition | null>(null);
  const deliver = useRef(onStretch);
  useEffect(() => {
    deliver.current = onStretch;
  }, [onStretch]);

  // The last words can land a moment after stopping, so `listening` stays true until the session ends. A second tap
  // gives up waiting.
  const stop = useCallback(() => {
    if (wanted.current) {
      wanted.current = false;
      rec.current?.stop();
    } else {
      rec.current?.abort();
      setListening(false);
    }
  }, []);

  const start = useCallback(() => {
    const Ctor = recognitionCtor();
    if (!Ctor || wanted.current) return;
    setError(null);
    setSeconds(0);
    wanted.current = true;
    setListening(true);

    const session = () => {
      const r = new Ctor();
      let words = "";
      const began = Date.now();
      r.continuous = true;
      r.interimResults = true;
      r.lang = lang;
      r.onresult = (ev) => {
        const finals: string[] = [];
        let pending = "";
        for (let i = 0; i < ev.results.length; i++) {
          const row = ev.results[i];
          if (row.isFinal) finals.push(row[0].transcript);
          else pending += row[0].transcript;
        }
        words = joinFinals(finals);
        setInterim([words, pending.trim()].filter(Boolean).join(" "));
      };
      r.onerror = (ev) => {
        if (ev.error === "no-speech" || ev.error === "aborted") return;
        wanted.current = false;
        setError(
          ev.error === "not-allowed" || ev.error === "service-not-allowed"
            ? "KOB can't hear you: allow the microphone for this site in your browser, or type your note below."
            : "Listening stopped. Tap to carry on, or type your note below.",
        );
      };
      r.onend = () => {
        if (words) deliver.current(words);
        setInterim("");
        // A session that dies instantly would restart in a tight loop.
        if (wanted.current && Date.now() - began > 500) session();
        else {
          wanted.current = false;
          setListening(false);
        }
      };
      rec.current = r;
      try {
        r.start();
      } catch {
        wanted.current = false;
        setListening(false);
        setError("Listening didn't start. Tap to try again, or type your note below.");
      }
    };
    session();
  }, [lang]);

  useEffect(() => {
    if (!listening) return;
    const began = Date.now();
    const t = window.setInterval(() => {
      const s = Math.floor((Date.now() - began) / 1000);
      setSeconds(s);
      if (s >= MAX_SECONDS && wanted.current) stop();
    }, 250);
    return () => window.clearInterval(t);
  }, [listening, stop]);

  useEffect(
    () => () => {
      wanted.current = false;
      rec.current?.abort();
    },
    [],
  );

  return { supported, listening, seconds, interim, error, start, stop };
}
