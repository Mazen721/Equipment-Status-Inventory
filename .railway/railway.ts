import {
  defineRailway,
  mongo,
  preserve,
  project,
  service,
  volume,
} from "railway/iac";

export default defineRailway(() => {
  const db = mongo("mongo");

  const api = service("api", {
    source: {
      repo: preserve(),
      rootDirectory: ".",
    },
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "server/Dockerfile",
    },
    deploy: {
      startCommand: "node server/dist/index.js",
      healthcheckPath: "/api/health",
      healthcheckTimeout: 120,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 5,
    },
    env: {
      NODE_ENV: "production",
      MONGODB_URI: db.env.MONGO_URL,
      UPLOAD_DIR: "/data/uploads",
      UPLOAD_VOLUME_LIMIT_MB: "4096",
      UPLOAD_QUOTA_ALERT_PCT: "80",
      SEED_DEMO_USERS: "false",
      ENABLE_DEMO_LOGIN: "false",
      ALLOW_VERCEL_PREVIEWS: "false",
      VERCEL_PROJECT_SLUG: "mnu-low-current",
      SCHEDULER_ENABLED: "true",
      CLIENT_URL: preserve(),
      JWT_SECRET: preserve(),
    },
    volumeMounts: {
      "/data/uploads": volume("uploads", { sizeMB: 4096 }),
    },
  });

  return project("mnu-low-current-platform", {
    resources: [db, api],
  });
});
