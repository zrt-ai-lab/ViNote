import { useEffect } from 'react';

/** One pointer listener feeds --mx/--my to whichever .spotlight element is under the cursor. */
export function useSpotlightTracker() {
  useEffect(() => {
    let frame = 0;
    let target: HTMLElement | null = null;
    let x = 0;
    let y = 0;
    const paint = () => {
      frame = 0;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--mx', (x - rect.left) + 'px');
      target.style.setProperty('--my', (y - rect.top) + 'px');
    };
    const onMove = (event: PointerEvent) => {
      const element = (event.target as Element | null)?.closest?.('.spotlight') as HTMLElement | null;
      if (!element) return;
      target = element; x = event.clientX; y = event.clientY;
      if (!frame) frame = requestAnimationFrame(paint);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => { window.removeEventListener('pointermove', onMove); cancelAnimationFrame(frame); };
  }, []);
}
