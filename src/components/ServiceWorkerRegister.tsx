'use client';

import { useEffect } from 'react';
import { purgeLegacyStorage } from '../lib/legacyStorage';

export function ServiceWorkerRegister() {
  useEffect(() => {
    void purgeLegacyStorage().catch(() => {
      /* AuthProvider shows cleanup failures. */
    });
  }, []);
  return null;
}
