export type ToastType = 'success' | 'error' | 'info';

export interface ToastOptions {
  action?: { label: string; onClick: () => void };
  duration?: number;
}

type ToastHandler = (message: string, type: ToastType, options?: ToastOptions) => void;

let toastHandler: ToastHandler | null = null;

export function toast(message: string, type: ToastType = 'info', options?: ToastOptions) {
  toastHandler?.(message, type, options);
}

export function setToastHandler(handler: ToastHandler | null) {
  toastHandler = handler;
}
