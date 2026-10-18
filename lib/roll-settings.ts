import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

const WHEEL_STORAGE_KEY = 'roll_wheel_animation_enabled';

async function getStored(): Promise<boolean | null> {
  const raw = Platform.OS === 'web'
    ? (typeof localStorage !== 'undefined' ? localStorage.getItem(WHEEL_STORAGE_KEY) : null)
    : await SecureStore.getItemAsync(WHEEL_STORAGE_KEY);
  return raw === 'true' ? true : raw === 'false' ? false : null;
}

async function setStored(enabled: boolean): Promise<void> {
  if (Platform.OS === 'web') {
    if (typeof localStorage !== 'undefined') localStorage.setItem(WHEEL_STORAGE_KEY, String(enabled));
    return;
  }
  await SecureStore.setItemAsync(WHEEL_STORAGE_KEY, String(enabled));
}

// Only the Roll screen reads this, unlike lib/motion.tsx's app-wide reduced-motion
// flag — a shared Context would be unnecessary ceremony for one screen's own
// preference, so this is plain per-mount state + storage read/write instead.
export function useRollWheelAnimation() {
  const [wheelEnabled, setWheelEnabledState] = useState(true);

  useEffect(() => {
    let alive = true;
    getStored().then(stored => { if (alive && stored !== null) setWheelEnabledState(stored); });
    return () => { alive = false; };
  }, []);

  const setWheelEnabled = (enabled: boolean) => {
    setWheelEnabledState(enabled);
    setStored(enabled);
  };

  return { wheelEnabled, setWheelEnabled };
}
