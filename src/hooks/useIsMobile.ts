import { useEffect, useState } from 'react';

/**
 * Reactively tracks whether the viewport matches a mobile/tablet breakpoint (< 1024px by default).
 */
export function useIsMobile(breakpointPx = 1023): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    if (typeof window.matchMedia === 'function') {
      return window.matchMedia(`(max-width: ${breakpointPx}px)`).matches;
    }
    return window.innerWidth <= breakpointPx;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mq = window.matchMedia(`(max-width: ${breakpointPx}px)`);
    const update = (matches: boolean) => setIsMobile(matches);
    update(mq.matches);

    const handleChange = (event: MediaQueryListEvent) => update(event.matches);
    mq.addEventListener('change', handleChange);
    return () => mq.removeEventListener('change', handleChange);
  }, [breakpointPx]);

  return isMobile;
}
