import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSnapshot, type Snapshot } from "./api";

/** Target time between frames. A slow request stretches a gap; it never shortens the next one. */
export const FRAME_MS = 850;

export type TimelinePhase = "idle" | "playing" | "paused" | "ended";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Playback dates: the first date in the data, then the 23rd of every later month up to and including
 * the last date (the data ends on 2023-03-23, so the final frame is the last date itself).
 * Dates are ISO strings, compared as text.
 */
export function buildFrames(first: string, last: string): string[] {
  const frames = [first];
  let y = Number(first.slice(0, 4));
  let m = Number(first.slice(5, 7));
  for (;;) {
    m += 1;
    if (m > 12) { m = 1; y += 1; }
    const d = `${y}-${pad(m)}-23`;
    if (d >= last) break;
    if (d > first) frames.push(d);
  }
  if (frames[frames.length - 1] !== last) frames.push(last);
  return frames;
}

interface Run {
  ctrl: AbortController;
  timer?: number;
}

/**
 * One request at a time: frame i+1 is fetched as soon as frame i is shown, and shown at
 * max(previous frame + FRAME_MS, when it arrives). Every request belongs to a run; cancelling the run
 * aborts the request and the pending timer, and any late result is ignored.
 */
export function useTimeline(frames: string[] | null, visibleDate: string | undefined, onFrame: (s: Snapshot) => void) {
  const [phase, setPhase] = useState<TimelinePhase>("idle");
  const [failedDate, setFailedDate] = useState<string | null>(null);
  const run = useRef<Run | null>(null);
  const onFrameRef = useRef(onFrame);
  onFrameRef.current = onFrame;

  const cancelRun = useCallback(() => {
    const r = run.current;
    if (!r) return;
    run.current = null;
    r.ctrl.abort();
    window.clearTimeout(r.timer);
  }, []);

  useEffect(() => cancelRun, [cancelRun]);

  const start = useCallback((from: number) => {
    if (!frames) return;
    cancelRun();
    const r: Run = { ctrl: new AbortController() };
    run.current = r;
    const alive = () => run.current === r;
    setFailedDate(null);
    setPhase("playing");

    const step = (i: number, shownAt: number) => {
      fetchSnapshot(frames[i], r.ctrl.signal).then(
        (data) => {
          if (!alive()) return;
          const wait = Math.max(0, shownAt + FRAME_MS - performance.now());
          r.timer = window.setTimeout(() => {
            if (!alive()) return;
            onFrameRef.current(data);
            if (i === frames.length - 1) {
              run.current = null;
              setPhase("ended");
            } else {
              step(i + 1, performance.now());
            }
          }, wait);
        },
        () => {
          if (!alive()) return; // aborted by pause, a manual date or a new run
          run.current = null;
          setFailedDate(frames[i]);
          setPhase("paused");
        },
      );
    };
    step(from, -Infinity); // the first frame is shown as soon as it arrives
  }, [frames, cancelRun]);

  // Where Resume would continue: the first frame after the date on screen (also after a manual pick).
  const next = frames && visibleDate ? frames.findIndex((d) => d > visibleDate) : 0;
  const atEnd = phase === "ended" || (phase === "paused" && next === -1);

  const toggle = useCallback(() => {
    if (phase === "playing") {
      cancelRun();
      setPhase("paused");
    } else if (phase === "paused" && !atEnd) {
      start(next);
    } else {
      start(0); // Play timeline, or Replay
    }
  }, [phase, atEnd, next, start, cancelRun]);

  /** Stop playback for a manual date: the pending frame is dropped and cannot overwrite the pick. */
  const interrupt = useCallback(() => {
    cancelRun();
    setFailedDate(null);
    setPhase((p) => (p === "idle" ? "idle" : "paused"));
  }, [cancelRun]);

  const label = phase === "playing" ? "Pause" : atEnd ? "Replay" : phase === "paused" ? "Resume" : "Play timeline";
  return { phase, label, atEnd, failedDate, toggle, interrupt };
}
