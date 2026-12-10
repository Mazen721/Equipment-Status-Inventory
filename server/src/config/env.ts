import { z } from 'zod';

// Single validated source for every server environment variable
// (contracts/shared-schemas-and-cloud-iac.md §3.5). Parsing happens once at
// module load so a misconfigured deployment fails loudly at boot instead of
// drifting into undefined behaviour per request.
const booleanFromEnv = z
  .string()
  .transform((value) => value.trim().toLowerCase() === 'true');

const envSchema = z.object({
  NODE_ENV: z.string().default('development'),
  PORT: z.coerce.number().int().positive().default(4000),
  MONGODB_URI: z.string().min(1).default('mongodb://127.0.0.1:27017/mnu_low_current'),
  JWT_SECRET: z.string().default(''),
  JWT_EXPIRES_IN: z.string().default('7d'),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  UPLOAD_VOLUME_LIMIT_MB: z.coerce.number().positive().default(4096),
  UPLOAD_QUOTA_ALERT_PCT: z.coerce.number().min(1).max(100).default(80),
  CLIENT_URL: z.string().min(1).default('http://localhost:5173'),
  ALLOW_VERCEL_PREVIEWS: booleanFromEnv.default(false),
  VERCEL_PROJECT_SLUG: z.string().min(1).default('mnu-low-current'),
  SEED_DEMO_USERS: booleanFromEnv.default(false),
  ENABLE_DEMO_LOGIN: booleanFromEnv.default(false),
  SCHEDULER_ENABLED: booleanFromEnv.default(true),
  // R2-015: all deadline comparisons are done on calendar dates in this
  // business timezone, never on raw UTC instants.
  PLAN_DEADLINE_TIME_ZONE: z.string().min(1).default('Africa/Cairo'),
});

export interface ServerEnv {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  mongodbUri: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  uploadDir: string;
  uploadVolumeLimitMb: number;
  uploadQuotaAlertPct: number;
  clientUrl: string;
  allowVercelPreviews: boolean;
  vercelProjectSlug: string;
  seedDemoUsers: boolean;
  enableDemoLogin: boolean;
  schedulerEnabled: boolean;
  planDeadlineTimeZone: string;
}

function parseEnv(source: NodeJS.ProcessEnv): ServerEnv {
  const parsed = envSchema.parse(source);
  // A missing/short JWT secret is tolerable only for local development; in
  // production it would silently sign forgeable tokens, so refuse to boot.
  if (parsed.NODE_ENV === 'production' && parsed.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must be set to at least 32 characters in production.');
  }
  return {
    nodeEnv: parsed.NODE_ENV,
    isProduction: parsed.NODE_ENV === 'production',
    port: parsed.PORT,
    mongodbUri: parsed.MONGODB_URI,
    jwtSecret: parsed.JWT_SECRET === '' ? 'local-dev-only-secret-do-not-use-in-production' : parsed.JWT_SECRET,
    jwtExpiresIn: parsed.JWT_EXPIRES_IN,
    uploadDir: parsed.UPLOAD_DIR,
    uploadVolumeLimitMb: parsed.UPLOAD_VOLUME_LIMIT_MB,
    uploadQuotaAlertPct: parsed.UPLOAD_QUOTA_ALERT_PCT,
    clientUrl: parsed.CLIENT_URL,
    allowVercelPreviews: parsed.ALLOW_VERCEL_PREVIEWS,
    vercelProjectSlug: parsed.VERCEL_PROJECT_SLUG,
    seedDemoUsers: parsed.SEED_DEMO_USERS,
    enableDemoLogin: parsed.ENABLE_DEMO_LOGIN,
    schedulerEnabled: parsed.SCHEDULER_ENABLED,
    planDeadlineTimeZone: parsed.PLAN_DEADLINE_TIME_ZONE,
  };
}

export const env: ServerEnv = parseEnv(process.env);
