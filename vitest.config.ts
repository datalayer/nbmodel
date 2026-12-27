/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { defineConfig } from 'vitest/config';

// The model and the JupyterLab shared model are tested in Node, on Loro
// documents alone. What needs a room (the provider, presence in the editor
// binding) is tested in `@datalayer/loro-sync`.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    testTimeout: 20_000,
  },
});
