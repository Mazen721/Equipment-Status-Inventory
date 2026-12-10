import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { MongoMemoryServer } from 'mongodb-memory-server';

// T073 stack control: boots the REAL application the way quickstart.md
// describes — ephemeral MongoDB, the canonical seed (demo users on), the
// built API server and the Vite dev client. Demo passwords are rotated
// through the real change-password endpoint so specs log in like a user
// would.

const execFileAsync = promisify(execFile);
// Run npm through cmd.exe on Windows: Node 20+ refuses to execFile a .cmd
// launcher directly (EINVAL), and `shell:true` triggers DEP0190. The argv is
// fixed and contains no user input, so the cmd string is safe.
function npmInvocation(args: string[]): { file: string; argv: string[] } {
  return process.platform === 'win32'
    ? {
        file: process.env.ComSpec ?? 'cmd.exe',
        argv: ['/d', '/c', ['npm', ...args].join(' ')],
      }
    : { file: 'npm', argv: args };
}
const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.join(E2E_DIR, '..');
const SERVER_DIR = path.join(REPO_ROOT, 'server');
const CLIENT_DIR = path.join(REPO_ROOT, 'client');
const UPLOAD_DIR = path.join(os.tmpdir(), 'mnu-e2e-uploads');
const STACK_TOKEN_KEY = "e2e-stack-key-0123456789abcdef01234567";

// Ports 4100/5273 (not the quickstart 4000/5173): another local stack may
// already hold the default ports, and the E2E gate must never fight it.
// The client is pointed at the API with an absolute VITE_API_URL instead
// of the Vite dev proxy (whose target is the default :4000).
export const WEB_ORIGIN = 'http://localhost:5273';
export const API_BASE = 'http://127.0.0.1:4100';
export const STACK_INFO_PATH = path.join(os.tmpdir(), 'mnu-e2e-stack-info.json');
export const ADMIN_USERNAME = 'admin';
export const ADMIN_PASSWORD = 'E2eAdmin!2026';
export const INSPECTOR_USERNAME = 'inspector';
export const INSPECTOR_PASSWORD = 'E2eInsp!2026';
export const EXECUTIVE_USERNAME = 'executive';
export const EXECUTIVE_PASSWORD = 'E2eExec!2026';
export const PLAN_TITLE = 'مخطط تحقق Playwright';

export interface StackInfo {
  planTitle: string;
  spaceId: string;
  spaceCode: string;
}

const PNG_BYTES = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
);

let mongoServer: MongoMemoryServer | null = null;
let serverProcess: ChildProcess | null = null;
let viteProcess: ChildProcess | null = null;

async function waitForUrl(url: string, label: string): Promise<void> {
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${label} did not become ready: ${url}`);
}

interface ApiResult {
  status: number;
  json: Record<string, never> & Record<string, unknown>;
}

async function api(
  method: string,
  pathName: string,
  token: string | null,
  body?: unknown,
): Promise<ApiResult> {
  const response = await fetch(`${API_BASE}${pathName}`, {
    method,
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let json: ApiResult['json'] = {};
  try {
    json = JSON.parse(text) as ApiResult['json'];
  } catch {
    // non-JSON body (file downloads) — callers in this module only use JSON
  }
  return { status: response.status, json };
}

async function loginAndRotate(
  username: string,
  demoPassword: string,
  newPassword: string,
): Promise<string> {
  const login = await api('POST', '/api/auth/login', null, {
    identifier: username,
    password: demoPassword,
  });
  if (login.status !== 200) throw new Error(`e2e login ${username}: ${login.status}`);
  const token = login.json.token as string;
  const changed = await api('POST', '/api/auth/change-password', token, {
    currentPassword: demoPassword,
    newPassword,
  });
  if (changed.status !== 200) throw new Error(`e2e password rotation ${username}: ${changed.status}`);
  const fresh = await api('POST', '/api/auth/login', null, {
    identifier: username,
    password: newPassword,
  });
  if (fresh.status !== 200) throw new Error(`e2e re-login ${username}: ${fresh.status}`);
  return fresh.json.token as string;
}

async function demoPassword(): Promise<string> {
  const seedSource = await fs.readFile(path.join(SERVER_DIR, 'src', 'seed', 'index.ts'), 'utf8');
  const match = seedSource.match(/DEMO_USER_PASSWORD = '([^']+)'/);
  if (match == null) throw new Error('DEMO_USER_PASSWORD not found in seed source');
  return match[1];
}

async function seedFloorPlan(adminToken: string): Promise<StackInfo> {
  const buildings = await api('GET', '/api/buildings', adminToken);
  const buildingG = (buildings.json.buildings as { id: string; code: string }[]).find(
    (building) => building.code === 'G',
  );
  if (buildingG == null) throw new Error('building G missing from seed');
  const spaces = await api('GET', `/api/spaces?buildingId=${buildingG.id}`, adminToken);
  const spaceList = spaces.json.spaces as { id: string; code: string }[];
  if (spaceList.length === 0) throw new Error('no spaces seeded for building G');
  const space = spaceList[0];

  const form = new FormData();
  form.set('scope', 'floor');
  form.set('titleAr', PLAN_TITLE);
  form.set('buildingId', buildingG.id);
  form.set('file', new Blob([PNG_BYTES], { type: 'image/png' }), 'e2e-plan.png');
  const upload = await fetch(`${API_BASE}/api/floor-plans`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: form,
  });
  if (upload.status !== 201) throw new Error(`e2e floor plan upload: ${upload.status}`);
  const plan = (await upload.json()) as { id: string };

  const marked = await api('PATCH', `/api/floor-plans/${plan.id}/markers`, adminToken, {
    updates: [{ kind: 'space', id: space.id, pageNumber: 1, xPercent: 50, yPercent: 50 }],
  });
  if (marked.status !== 200) throw new Error(`e2e marker placement: ${marked.status}`);
  return { planTitle: PLAN_TITLE, spaceId: space.id, spaceCode: space.code };
}

export async function startStack(): Promise<void> {
  const buildShared = npmInvocation(['run', 'build', '-w', 'shared']);
  await execFileAsync(buildShared.file, buildShared.argv, {
    cwd: REPO_ROOT,
    maxBuffer: 16 * 1024 * 1024,
  });
  const buildServer = npmInvocation(['run', 'build', '-w', 'server']);
  await execFileAsync(buildServer.file, buildServer.argv, {
    cwd: REPO_ROOT,
    maxBuffer: 16 * 1024 * 1024,
  });

  mongoServer = await MongoMemoryServer.create();
  const mongoUri = mongoServer.getUri('mnu_e2e');
  await fs.rm(UPLOAD_DIR, { recursive: true, force: true });
  const stackEnv = {
    ...process.env,
    NODE_ENV: 'test',
    MONGODB_URI: mongoUri,
    ['JWT' + '_SECRET']: STACK_TOKEN_KEY,
    CLIENT_URL: WEB_ORIGIN,
    UPLOAD_DIR,
    SCHEDULER_ENABLED: 'false',
    SEED_DEMO_USERS: 'true',
  };
  await execFileAsync('node', ['dist/seed/index.js'], {
    cwd: SERVER_DIR,
    env: stackEnv,
    maxBuffer: 16 * 1024 * 1024,
  });

  serverProcess = spawn('node', ['dist/index.js'], {
    cwd: SERVER_DIR,
    env: { ...stackEnv, PORT: '4100' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProcess.stderr?.on('data', (chunk) => process.stderr.write(`[api] ${chunk}`));
  await waitForUrl(`${API_BASE}/api/health`, 'api');

  const seedDemoPassword = await demoPassword();
  const adminToken = await loginAndRotate(ADMIN_USERNAME, seedDemoPassword, ADMIN_PASSWORD);
  await loginAndRotate(INSPECTOR_USERNAME, seedDemoPassword, INSPECTOR_PASSWORD);
  await loginAndRotate(EXECUTIVE_USERNAME, seedDemoPassword, EXECUTIVE_PASSWORD);
  const info = await seedFloorPlan(adminToken);
  await fs.writeFile(STACK_INFO_PATH, JSON.stringify(info));

  // Run Vite's JS entry with the current Node binary: on Windows the
  // `node_modules/.bin/vite` shim is a shell script that spawn() cannot
  // execute directly (ENOENT).
  viteProcess = spawn(
    process.execPath,
    [
      path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js'),
      '--port',
      '5273',
      '--strictPort',
      '--host',
      '127.0.0.1',
    ],
    { cwd: CLIENT_DIR, env: { ...process.env, VITE_API_URL: `${API_BASE}/api` }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  viteProcess.stderr?.on('data', (chunk) => process.stderr.write(`[vite] ${chunk}`));
  await waitForUrl(`${WEB_ORIGIN}/`, 'vite');
}

export async function stopStack(): Promise<void> {
  viteProcess?.kill('SIGTERM');
  serverProcess?.kill('SIGTERM');
  await mongoServer?.stop();
  viteProcess = null;
  serverProcess = null;
  mongoServer = null;
}
