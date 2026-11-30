import { useEffect, useState } from 'react';

export interface TrayState { active: number; attention: number; progress: number | null }

let current: TrayState = { active: 0, attention: 0, progress: null };
const listeners = new Set<(state: TrayState) => void>();

/** Published by the task tray so docked entry points (like the search header) can show live counts. */
export function publishTrayState(next: TrayState) {
  if (next.active === current.active && next.attention === current.attention && next.progress === current.progress) return;
  current = next;
  listeners.forEach((listener) => listener(current));
}

export function useTrayState(): TrayState {
  const [state, setState] = useState(current);
  useEffect(() => {
    listeners.add(setState);
    return () => { listeners.delete(setState); };
  }, []);
  return state;
}
