/*
 * Copyright (c) 2025-2026 Datalayer, Inc.
 * Distributed under the terms of the Modified BSD License.
 */

import { defineConfig } from 'vitest/config';

// The model, the JupyterLab shared model and the provider are tested in
// Node, against a local relay of `@datalayer/loro-sync/server`. The
// CodeMirror binding's test asks for jsdom itself.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['__tests__/**/*.test.ts'],
    testTimeout: 20_000,
  },
});
