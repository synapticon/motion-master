import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    name: 'glscope',
    include: ['tests/**/*.test.ts'],
    environment: 'node',
  },
});
