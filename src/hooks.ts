import {
  Dispatch,
  useEffect,
  useState,
  SetStateAction,
  useCallback,
  useRef,
} from 'react';
import isEqual from 'lodash.isequal';
import browser, { Storage } from 'webextension-polyfill';
import {
  getBrowserStorageValue,
  setBrowserStorageValue,
  Store,
} from './storage';

export function useBrowserStorageState<K extends keyof Store>(
  key: K,
  initialValue: Store[K]
): [Store[K], Dispatch<SetStateAction<Store[K]>>, boolean] {
  const [state, setState] = useState(initialValue);
  const [isLoading, setIsLoading] = useState(true);
  // The latest value, so that updates are computed outside of state updaters.
  const stateRef = useRef(initialValue);
  const initialValueRef = useRef(initialValue);
  // Set once the value was changed by this hook or in storage, after which the
  // result of the initial read is outdated.
  const hasNewerValueRef = useRef(false);

  useEffect(() => {
    let isActive = true;

    const applyValue = (value: Store[K]) => {
      if (!isActive || isEqual(stateRef.current, value)) return;
      stateRef.current = value;
      setState(value);
    };

    // Keeps instances for the same key, and changes made by the background
    // script, in sync with this one.
    const onStorageChanged = (
      changes: Record<string, Storage.StorageChange>,
      areaName: string
    ) => {
      const change = changes[key];
      if (areaName !== 'local' || change === undefined) return;

      hasNewerValueRef.current = true;
      applyValue(
        change.newValue === undefined
          ? initialValueRef.current
          : (change.newValue as Store[K])
      );
    };
    browser.storage.onChanged.addListener(onStorageChanged);

    setIsLoading(true);
    getBrowserStorageValue(key)
      .then((value) => {
        if (!hasNewerValueRef.current && value !== undefined) {
          applyValue(value);
        }
      })
      .catch(console.error)
      .finally(() => {
        if (isActive) setIsLoading(false);
      });

    return () => {
      isActive = false;
      browser.storage.onChanged.removeListener(onStorageChanged);
    };
  }, [key]);

  const setBrowserStorageState = useCallback(
    (value: SetStateAction<Store[K]>) => {
      const newValue =
        value instanceof Function ? value(stateRef.current) : value;
      hasNewerValueRef.current = true;
      stateRef.current = newValue;
      setState(newValue);
      setBrowserStorageValue(key, newValue).catch(console.error);
    },
    [key]
  );

  return [state, setBrowserStorageState, isLoading];
}
