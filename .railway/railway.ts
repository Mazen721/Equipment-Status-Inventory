import { defineRailway, github, project, service, volume } from "railway/iac";

export default defineRailway(() => {
  const api = service("api", {
    source: github("Mazen721/Equipment-Status-Inventory", {
      branch: "001-mnu-low-current-platform",
      rootDirectory: "/",
    }),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "server/Dockerfile",
    },
    deploy: {
      startCommand: "node server/dist/index.js",
      healthcheckPath: "/api/health",
      healthcheckTimeout: 300,
      restartPolicyType: "ON_FAILURE",
      restartPolicyMaxRetries: 5,
    },
    env: {
      NODE_ENV: "production",
      MONGODB_URI: "${{ MongoDB.MONGO_URL }}",
      JWT_SECRET: { generate: { length: 64 } },
      JWT_EXPIRES_IN: "12h",
      CLIENT_URL: "https://mnu-low-current.vercel.app",
      UPLOAD_DIR: "/data/uploads",
      SCHEDULER_ENABLED: "true",
      SEED_DEMO_USERS: "false",
      ENABLE_DEMO_LOGIN: "false",
      ALLOW_VERCEL_PREVIEWS: "false",
      VERCEL_PROJECT_SLUG: "mnu-low-current",
    },
  });

  const uploads = volume("uploads", { sizeMB: 4096 }).mount("/data/uploads");

  const mongo = service("MongoDB", {
    source: { image: "mongo:7" },
    env: {
      MONGO_INITDB_ROOT_USERNAME: "mongo",
      MONGO_INITDB_ROOT_PASSWORD: { generate: { length: 32 } },
    },
  }).addVolume(volume("mongo-data", { sizeMB: 2048 }).mount("/data/db"));

  return project("mnu-low-current-platform", {
    resources: [api, uploads, mongo],
  });
});
