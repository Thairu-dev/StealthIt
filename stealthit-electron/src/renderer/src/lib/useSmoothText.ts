import { useEffect, useRef, useState } from 'react';

function commonPrefixLength(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

/**
 * Smoothly reveals text toward `target` at an adaptive pace so bursty
 * streaming updates (STT interim results, LLM token batches) render as a
 * steady flow instead of jumping in chunks.
 *
 * - Mounts showing the full target (no re-animation of history).
 * - Catches up within ~300ms no matter how far behind it falls.
 * - If the target is revised (e.g. STT corrects a word), it rewinds to the
 *   common prefix and continues from there.
 */
export function useSmoothText(target: string, enabled = true): string {
  const [shown, setShown] = useState(target);
  const shownRef = useRef(target);
  const targetRef = useRef(target);
  const rafRef = useRef<number | null>(null);
  const lastTickRef = useRef(0);
  const lastPaintRef = useRef(0);
  targetRef.current = target;

  useEffect(() => {
    if (!enabled) {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      shownRef.current = target;
      setShown(target);
      return;
    }
    if (rafRef.current !== null) return;

    lastTickRef.current = performance.now();
    const tick = (ts: number): void => {
      const dt = Math.min(64, ts - lastTickRef.current);
      lastTickRef.current = ts;
      const tgt = targetRef.current;
      let cur = shownRef.current;

      if (!tgt.startsWith(cur)) {
        cur = tgt.slice(0, commonPrefixLength(cur, tgt));
      }
      if (cur === tgt) {
        shownRef.current = tgt;
        setShown(tgt);
        rafRef.current = null;
        return;
      }

      const remaining = tgt.length - cur.length;
      const charsPerSec = Math.max(55, remaining / 0.3);
      const step = Math.max(1, Math.round((charsPerSec * dt) / 1000));
      shownRef.current = tgt.slice(0, cur.length + step);

      // Paint at ~40fps max so heavy renderers (Markdown/KaTeX) stay smooth
      if (ts - lastPaintRef.current >= 24 || shownRef.current === tgt) {
        lastPaintRef.current = ts;
        setShown(shownRef.current);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  }, [target, enabled]);

  useEffect(
    () => () => {
      if (rafRef.current !== null) {
        cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
    },
    []
  );

  return enabled ? shown : target;
}
