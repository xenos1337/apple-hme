import React, { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import { ErrorBoundary } from '../../commonComponents';
import { clearHmeListCache } from '../../hmeCache';
import { DEFAULT_STORE, setBrowserStorageValue } from '../../storage';
import Popup from './Popup';
import './index.css';

// The saved view and the cached addresses are restored when the popup opens,
// so a view that fails to render would otherwise fail again every time.
const resetPopup = async (): Promise<void> => {
  await Promise.all([
    setBrowserStorageValue('popupState', DEFAULT_STORE.popupState),
    clearHmeListCache(),
  ]);
};

const container = document.getElementById('app-container') as HTMLElement;
const root = createRoot(container);
root.render(
  <StrictMode>
    <ErrorBoundary onReset={resetPopup} resetLabel="Reset popup">
      <Popup />
    </ErrorBoundary>
  </StrictMode>
);
