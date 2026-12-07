import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import mongoose from 'mongoose';

// Coordinated backup / restore verification — the Dorak Rule
// (contracts/shared-schemas-and-cloud-iac.md §3.4): MongoDB records and the
// UPLOAD_DIR evidence files are captured as ONE snapshot unit and restored
// together, so a StoredFile row can never point at a photo that is not there.
// Production path uses the official `mongodump --archive --gzip` +
// `mongorestore` binaries; when they are not installed (minimal containers,
// CI sandboxes) the script falls back to a driver-level dump in mongodump's
// own directory layout (<db>/<collection>.bson + .metadata.json), so the
// restore gate can still run end-to-end. The manifest records which path was
// taken — the verification never pretends the tools ran when they did not.
//
// Usage (after `npm run build`):
//   node dist/jobs/backup-restore-verify.js [full|backup|restore|verify]
// Env: BACKUP_SOURCE_MONGODB_URI, BACKUP_SOURCE_UPLOAD_DIR, BACKUP_DIR,
//      BACKUP_SNAPSHOT_DIR (restore/verify), BACKUP_STAGING_MONGODB_URI,
//      BACKUP_STAGING_UPLOAD_DIR, MONGODUMP_BIN, MONGORESTORE_BIN.

const execFileAsync = promisify(execFile);
const { MongoClient, BSON } = mongoose.mongo;

const serverEnvFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '.env');
if (existsSync(serverEnvFile)) {
  process.loadEnvFile(serverEnvFile);
}

interface BackupManifest {
  createdAt: string;
  database: string;
  mongoTool: 'mongodump' | 'driver-bson';
  collections: Record<string, number>;
  storedFiles: { fileId: string; storageRelativePath: string; sha256: string; sizeBytes: number }[];
}

interface BackupConfig {
  sourceUri: string;
  sourceUploadDir: string;
  backupRoot: string;
  snapshotDir: string;
  stagingUri: string;
  stagingUploadDir: string;
}

function databaseNameOf(uri: string): string {
  const name = new URL(uri).pathname.replace(/^\//, '');
  if (name === '') throw new Error(`لا يوجد اسم قاعدة بيانات في رابط الاتصال: ${uri}`);
  return name;
}

function stagingUriFor(sourceUri: string): string {
  const url = new URL(sourceUri);
  url.pathname = `/${databaseNameOf(sourceUri)}_restore_verify`;
  return url.toString();
}

function loadConfig(mode: string): BackupConfig {
  const sourceUri = process.env.BACKUP_SOURCE_MONGODB_URI ?? process.env.MONGODB_URI;
  if (sourceUri == null || sourceUri === '') {
    throw new Error('BACKUP_SOURCE_MONGODB_URI (أو MONGODB_URI) غير مضبوط');
  }
  const backupRoot = process.env.BACKUP_DIR ?? path.resolve('backups');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const snapshotDir =
    mode === 'backup' || mode === 'full'
      ? path.join(backupRoot, stamp)
      : (process.env.BACKUP_SNAPSHOT_DIR ?? path.join(backupRoot, 'latest'));
  return {
    sourceUri,
    sourceUploadDir: process.env.BACKUP_SOURCE_UPLOAD_DIR ?? process.env.UPLOAD_DIR ?? './uploads',
    backupRoot,
    snapshotDir,
    stagingUri: process.env.BACKUP_STAGING_MONGODB_URI ?? stagingUriFor(sourceUri),
    stagingUploadDir:
      process.env.BACKUP_STAGING_UPLOAD_DIR ?? path.join(backupRoot, 'staging-uploads'),
  };
}

async function findBinary(name: 'mongodump' | 'mongorestore'): Promise<string | null> {
  const override = process.env[name === 'mongodump' ? 'MONGODUMP_BIN' : 'MONGORESTORE_BIN'];
  if (override != null && override !== '') return override;
  const pathDirs = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    const candidate = path.join(dir, name);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

async function sha256OfFile(filePath: string): Promise<string> {
  return createHash('sha256').update(await fs.readFile(filePath)).digest('hex');
}

// --- MongoDB dump -----------------------------------------------------------

async function dumpWithDriver(uri: string, mongoDir: string): Promise<Record<string, number>> {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db(databaseNameOf(uri));
    const dbDir = path.join(mongoDir, db.databaseName);
    await fs.mkdir(dbDir, { recursive: true });
    const counts: Record<string, number> = {};
    for (const info of await db.listCollections().toArray()) {
      if (info.name.startsWith('system.')) continue;
      const collection = db.collection(info.name);
      const chunks: Buffer[] = [];
      let count = 0;
      for await (const doc of collection.find()) {
        chunks.push(Buffer.from(BSON.serialize(doc)));
        count += 1;
      }
      await fs.writeFile(path.join(dbDir, `${info.name}.bson`), Buffer.concat(chunks));
      const indexes = await collection.indexes();
      await fs.writeFile(
        path.join(dbDir, `${info.name}.metadata.json`),
        JSON.stringify({ indexes }, null, 2),
      );
      counts[info.name] = count;
    }
    return counts;
  } finally {
    await client.close();
  }
}

async function restoreWithDriver(mongoDir: string, stagingUri: string): Promise<void> {
  const database = databaseNameOf(stagingUri);
  const sourceDbDir = await findDriverDumpDbDir(mongoDir);
  const client = await MongoClient.connect(stagingUri);
  try {
    const db = client.db(database);
    await db.dropDatabase();
    for (const entry of await fs.readdir(sourceDbDir)) {
      if (!entry.endsWith('.bson')) continue;
      const collectionName = entry.slice(0, -'.bson'.length);
      const bytes = await fs.readFile(path.join(sourceDbDir, entry));
      const docs: Record<string, unknown>[] = [];
      let offset = 0;
      while (offset < bytes.length) {
        const size = bytes.readInt32LE(offset);
        docs.push(BSON.deserialize(bytes.subarray(offset, offset + size)) as Record<string, unknown>);
        offset += size;
        if (docs.length === 1000) {
          await db.collection(collectionName).insertMany(docs.splice(0));
        }
      }
      if (docs.length > 0) await db.collection(collectionName).insertMany(docs);
      const metadataPath = path.join(sourceDbDir, `${collectionName}.metadata.json`);
      if (existsSync(metadataPath)) {
        const metadata = JSON.parse(await fs.readFile(metadataPath, 'utf8')) as {
          indexes: { key: Record<string, number>; name: string; unique?: boolean }[];
        };
        for (const index of metadata.indexes) {
          if (index.name === '_id_') continue;
          await db.collection(collectionName).createIndex(index.key, {
            name: index.name,
            unique: index.unique,
          });
        }
      }
    }
  } finally {
    await client.close();
  }
}

async function findDriverDumpDbDir(mongoDir: string): Promise<string> {
  const entries = await fs.readdir(mongoDir, { withFileTypes: true });
  const dbDir = entries.find((entry) => entry.isDirectory());
  if (dbDir == null) throw new Error(`لا يوجد مجلد قاعدة بيانات داخل ${mongoDir}`);
  return path.join(mongoDir, dbDir.name);
}

async function countCollections(uri: string): Promise<Record<string, number>> {
  const client = await MongoClient.connect(uri);
  try {
    const db = client.db(databaseNameOf(uri));
    const counts: Record<string, number> = {};
    for (const info of await db.listCollections().toArray()) {
      if (info.name.startsWith('system.')) continue;
      counts[info.name] = await db.collection(info.name).countDocuments();
    }
    return counts;
  } finally {
    await client.close();
  }
}

async function readStoredFileManifest(uri: string): Promise<BackupManifest['storedFiles']> {
  const client = await MongoClient.connect(uri);
  try {
    const docs = await client
      .db(databaseNameOf(uri))
      .collection('storedfiles')
      .find({}, { projection: { fileId: 1, storageRelativePath: 1, sha256: 1, sizeBytes: 1, _id: 0 } })
      .toArray();
    return docs.map((doc) => ({
      fileId: doc.fileId as string,
      storageRelativePath: doc.storageRelativePath as string,
      sha256: doc.sha256 as string,
      sizeBytes: doc.sizeBytes as number,
    }));
  } finally {
    await client.close();
  }
}

// --- Coordinated steps ------------------------------------------------------

async function runBackup(config: BackupConfig): Promise<BackupManifest> {
  await fs.mkdir(config.snapshotDir, { recursive: true });
  if (!existsSync(config.sourceUploadDir)) {
    throw new Error(`مجلد الرفع المصدر غير موجود: ${config.sourceUploadDir}`);
  }
  const mongodump = await findBinary('mongodump');
  let collections: Record<string, number>;
  let mongoTool: BackupManifest['mongoTool'];
  if (mongodump != null) {
    const archivePath = path.join(config.snapshotDir, 'mongo.archive.gz');
    await execFileAsync(mongodump, ['--uri', config.sourceUri, '--archive', archivePath, '--gzip']);
    collections = await countCollections(config.sourceUri);
    mongoTool = 'mongodump';
  } else {
    collections = await dumpWithDriver(config.sourceUri, path.join(config.snapshotDir, 'mongo'));
    mongoTool = 'driver-bson';
  }
  const uploadsArchive = path.join(config.snapshotDir, 'uploads.tar.gz');
  await execFileAsync('tar', ['-czf', uploadsArchive, '-C', config.sourceUploadDir, '.']);
  const manifest: BackupManifest = {
    createdAt: new Date().toISOString(),
    database: databaseNameOf(config.sourceUri),
    mongoTool,
    collections,
    storedFiles: await readStoredFileManifest(config.sourceUri),
  };
  await fs.writeFile(path.join(config.snapshotDir, 'manifest.json'), JSON.stringify(manifest, null, 2));
  console.log(
    `[backup-verify] backup written to ${config.snapshotDir} (mongo via ${mongoTool}, ` +
      `${Object.keys(collections).length} collections, ${manifest.storedFiles.length} stored files)`,
  );
  return manifest;
}

async function runRestore(config: BackupConfig, manifest: BackupManifest): Promise<void> {
  const mongorestore = await findBinary('mongorestore');
  const archivePath = path.join(config.snapshotDir, 'mongo.archive.gz');
  if (manifest.mongoTool === 'mongodump' && mongorestore != null && existsSync(archivePath)) {
    await execFileAsync(mongorestore, [
      '--uri',
      config.stagingUri,
      '--archive',
      archivePath,
      '--gzip',
      '--drop',
    ]);
  } else {
    await restoreWithDriver(path.join(config.snapshotDir, 'mongo'), config.stagingUri);
  }
  await fs.rm(config.stagingUploadDir, { recursive: true, force: true });
  await fs.mkdir(config.stagingUploadDir, { recursive: true });
  await execFileAsync('tar', [
    '-xzf',
    path.join(config.snapshotDir, 'uploads.tar.gz'),
    '-C',
    config.stagingUploadDir,
  ]);
  console.log(`[backup-verify] restored into staging db + ${config.stagingUploadDir}`);
}

async function runVerify(config: BackupConfig, manifest: BackupManifest): Promise<void> {
  const stagingCounts = await countCollections(config.stagingUri);
  for (const [name, expected] of Object.entries(manifest.collections)) {
    const actual = stagingCounts[name] ?? 0;
    if (actual !== expected) {
      throw new Error(`عدد مستندات ${name} بعد الاسترجاع ${actual} ≠ المتوقع ${expected}`);
    }
  }
  console.log(`[backup-verify] collection counts reconciled (${Object.keys(manifest.collections).length})`);

  for (const stored of manifest.storedFiles) {
    const restoredPath = path.join(config.stagingUploadDir, stored.storageRelativePath);
    if (!existsSync(restoredPath)) {
      throw new Error(`الملف ${stored.fileId} مفقود من مجلد الاسترجاع`);
    }
    const digest = await sha256OfFile(restoredPath);
    if (digest !== stored.sha256) {
      throw new Error(`بصمة SHA-256 للملف ${stored.fileId} لا تطابق قاعدة البيانات`);
    }
  }
  console.log(`[backup-verify] stored files byte-verified (${manifest.storedFiles.length})`);

  const client = await MongoClient.connect(config.stagingUri);
  try {
    const snapshot = await client
      .db(databaseNameOf(config.stagingUri))
      .collection('handoverapprovalsnapshots')
      .findOne({});
    if (snapshot != null) {
      // Certificate render data: the frozen summary must recount exactly from
      // the frozen point roster (total includes still-pending points when a
      // plan was approved with exception notes).
      const metrics = snapshot.summaryMetrics as {
        totalPoints: number;
        passedPoints: number;
        blockedPoints: number;
        notTestablePoints: number;
      };
      const roster = snapshot.pointRosterSnapshot as { status: string }[];
      const rosterCount = (status: string) =>
        roster.filter((point) => point.status === status).length;
      const reconciles =
        metrics.totalPoints === roster.length &&
        metrics.passedPoints === rosterCount('passed') &&
        metrics.blockedPoints === rosterCount('blocked') &&
        metrics.notTestablePoints === rosterCount('not_testable');
      if (!reconciles) {
        throw new Error('بيانات شهادة الاستلام المسترجعة لا تتطابق حسابياً (render data)');
      }
      console.log('[backup-verify] handover snapshot render data reconciles');
    } else {
      console.log('[backup-verify] no handover snapshot in source data — render check skipped');
    }
  } finally {
    await client.close();
  }
}

async function main(): Promise<void> {
  const mode = process.argv[2] ?? 'full';
  if (!['full', 'backup', 'restore', 'verify'].includes(mode)) {
    throw new Error(`وضع غير معروف: ${mode} (المسموح: full|backup|restore|verify)`);
  }
  const config = loadConfig(mode);
  let manifest: BackupManifest;
  if (mode === 'backup' || mode === 'full') {
    manifest = await runBackup(config);
  } else {
    manifest = JSON.parse(
      await fs.readFile(path.join(config.snapshotDir, 'manifest.json'), 'utf8'),
    ) as BackupManifest;
  }
  if (mode === 'restore' || mode === 'full') await runRestore(config, manifest);
  if (mode === 'verify' || mode === 'full') await runVerify(config, manifest);
  console.log('[backup-verify] PASS');
}

main().catch((error: unknown) => {
  console.error('[backup-verify] FAIL', error);
  process.exitCode = 1;
});
