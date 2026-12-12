import { useSyncExternalStore } from 'react';
import { getPWAState, subscribePWA, triggerPWAInstall } from '../lib/pwa';

export function usePWAInstall() {
  const snapshot = useSyncExternalStore(subscribePWA, getPWAState, getPWAState);

  return {
    isInstallable: Boolean(snapshot.deferredPrompt),
    isInstalled: snapshot.isInstalled,
    isIOS: snapshot.isIOS,
    isAndroid: snapshot.isAndroid,
    isInIframe: snapshot.isInIframe,
    swReady: snapshot.swReady,
    install: triggerPWAInstall,
  };
}
