import { defineConfig } from 'vitest/config';

// Sequential execution: the sandbox has ~1.5 CPUs and mongodb-memory-server
// instances are heavy — parallel test files time out en masse.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
    testTimeout: 240_000,
    hookTimeout: 240_000,
    env: {
      NODE_ENV: 'test',
      MONGODB_URI: 'mongodb://127.0.0.1:27017/mnu-test-placeholder',
      JWT_SECRET: 'test-secret-test-secret-test-secret-0123456789',
      CLIENT_URL: 'http://localhost:5173',
      UPLOAD_DIR: '/tmp/mnu-test-uploads',
      SCHEDULER_ENABLED: 'false',
      SEED_DEMO_USERS: 'false',
    },
  },
});
