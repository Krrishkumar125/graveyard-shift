import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  test: {
    // Web tests opt into jsdom with a comment at the top of the file.
    include: ['test/**/*.test.ts', 'web/test/**/*.test.{ts,tsx}'],
    environment: 'node',
    restoreMocks: true,
  },
});
