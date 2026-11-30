/** Window events let distant parts of the shell react without prop drilling. */
export interface FlyDetail {
  rect: { x: number; y: number; width: number; height: number };
  label?: string;
  image?: string;
}

export function flyToTray(from: Element | null | undefined, detail: { label?: string; image?: string } = {}) {
  const box = from?.getBoundingClientRect();
  const rect = box
    ? { x: box.left, y: box.top, width: box.width, height: box.height }
    : { x: window.innerWidth / 2 - 60, y: window.innerHeight / 2 - 40, width: 120, height: 80 };
  window.dispatchEvent(new CustomEvent<FlyDetail>('vinote:fly-to-tray', { detail: { rect, ...detail } }));
}

/** Open the task tray; pass 'active' right after starting work so it shows what just began. */
export const openTray = (filter?: 'active' | 'attention' | 'done') => window.dispatchEvent(new CustomEvent('vinote:open-tray', { detail: filter }));
export const toggleTray = () => window.dispatchEvent(new Event('vinote:toggle-tray'));
export const refreshTray = () => window.dispatchEvent(new Event('vinote:refresh-tray'));
export const openPalette = (query?: string) => window.dispatchEvent(new CustomEvent('vinote:open-palette', { detail: { query } }));
export const notifyAssetsChanged = () => window.dispatchEvent(new Event('vinote:assets-changed'));
