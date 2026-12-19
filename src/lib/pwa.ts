import { registerSW } from 'virtual:pwa-register';

export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface PwaState {
  deferredPrompt: BeforeInstallPromptEvent | null;
  isInstalled: boolean;
  isIOS: boolean;
  isAndroid: boolean;
  isInIframe: boolean;
  swReady: boolean;
}

const listeners = new Set<() => void>();

function detectInitialState(): PwaState {
  if (typeof window === 'undefined') {
    return {
      deferredPrompt: null,
      isInstalled: false,
      isIOS: false,
      isAndroid: false,
      isInIframe: false,
      swReady: false,
    };
  }
  const ua = window.navigator.userAgent.toLowerCase();
  const isStandalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    (window.navigator as unknown as { standalone?: boolean }).standalone === true;
  let isInIframe = false;
  try {
    isInIframe = window.self !== window.top;
  } catch {
    isInIframe = true;
  }
  return {
    deferredPrompt: null,
    isInstalled: isStandalone,
    isIOS: /iphone|ipad|ipod/.test(ua),
    isAndroid: /android/.test(ua),
    isInIframe,
    swReady: false,
  };
}

let state: PwaState = detectInitialState();
let initialized = false;
let scannerBusy = false;
let pendingReload = false;

export function setScannerBusy(busy: boolean): void {
  scannerBusy = busy;
  if (!busy && pendingReload && typeof window !== 'undefined') {
    pendingReload = false;
    window.location.reload();
  }
}

function notify() {
  listeners.forEach((cb) => cb());
}

export function initPWA(): void {
  if (initialized || typeof window === 'undefined') return;
  initialized = true;

  window.addEventListener('beforeinstallprompt', (e: Event) => {
    e.preventDefault();
    state = { ...state, deferredPrompt: e as BeforeInstallPromptEvent };
    notify();
  });

  window.addEventListener('appinstalled', () => {
    state = { ...state, isInstalled: true, deferredPrompt: null };
    notify();
  });

  const standaloneMq = window.matchMedia('(display-mode: standalone)');
  const onDisplayChange = (e: MediaQueryListEvent) => {
    if (e.matches) {
      state = { ...state, isInstalled: true, deferredPrompt: null };
      notify();
    }
  };
  if (typeof standaloneMq.addEventListener === 'function') {
    standaloneMq.addEventListener('change', onDisplayChange);
  }

  try {
    const hadController = Boolean(navigator.serviceWorker?.controller);
    let reloading = false;
    if (navigator.serviceWorker) {
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloading) return;
        if (scannerBusy) {
          pendingReload = true;
          return;
        }
        reloading = true;
        window.location.reload();
      });
    }

    const updateSW = registerSW({
      immediate: true,
      onNeedRefresh() {
        if (scannerBusy) {
          pendingReload = true;
          return;
        }
        void updateSW(true);
      },
      onRegisteredSW(_swUrl, registration) {
        state = { ...state, swReady: true };
        notify();
        if (registration) {
          void registration.update().catch(() => {});
          document.addEventListener('visibilitychange', () => {
            if (document.visibilityState === 'visible') {
              void registration.update().catch(() => {});
            }
          });
        }
      },
    });
  } catch {
    // Ignore SW registration failure in unsupported environments
  }
}

export function getPWAState(): PwaState {
  return state;
}

export function subscribePWA(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export async function triggerPWAInstall(): Promise<boolean> {
  if (!state.deferredPrompt) return false;
  await state.deferredPrompt.prompt();
  const { outcome } = await state.deferredPrompt.userChoice;
  if (outcome === 'accepted') {
    state = { ...state, isInstalled: true, deferredPrompt: null };
    notify();
    return true;
  }
  return false;
}
