import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/**
 * Template SQLite connection for the payment tables.
 *
 * ADAPT: if the project already has a database (better-sqlite3, Prisma, Drizzle,
 * Knex, Postgres, MySQL...), replace the store functions to use that client and
 * translate templates/schema.sql. Keep this file only when the project has no DB.
 */
type SqliteDb = InstanceType<typeof Database>;

let db: SqliteDb | null = null;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS payment_plans (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  price INTEGER NOT NULL DEFAULT 0,
  durationDays INTEGER NOT NULL DEFAULT 0,
  description TEXT NOT NULL DEFAULT '',
  features TEXT NOT NULL DEFAULT '[]',
  limits TEXT NOT NULL DEFAULT '{}',
  badge TEXT,
  popular INTEGER NOT NULL DEFAULT 0,
  isActive INTEGER NOT NULL DEFAULT 1,
  updatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payment_transactions (
  id TEXT PRIMARY KEY,
  transactionId TEXT NOT NULL DEFAULT '',
  userId TEXT NOT NULL,
  userName TEXT NOT NULL DEFAULT '',
  userEmail TEXT NOT NULL DEFAULT '',
  planId TEXT NOT NULL,
  planCode TEXT NOT NULL,
  planName TEXT NOT NULL,
  originalAmount INTEGER NOT NULL,
  finalAmount INTEGER NOT NULL,
  qrString TEXT NOT NULL DEFAULT '',
  qrImagePath TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  createdAt TEXT NOT NULL,
  expiresAt TEXT NOT NULL,
  paidAt TEXT,
  activatedAt TEXT,
  failureReason TEXT,
  metadata TEXT
);
CREATE INDEX IF NOT EXISTS idx_pay_trx_user ON payment_transactions(userId, createdAt);
CREATE INDEX IF NOT EXISTS idx_pay_trx_saweria_id ON payment_transactions(transactionId);
CREATE INDEX IF NOT EXISTS idx_pay_trx_status ON payment_transactions(status, createdAt);
CREATE TABLE IF NOT EXISTS payment_activations (
  transactionId TEXT PRIMARY KEY,
  userId TEXT NOT NULL,
  activatedAt TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS payment_subscriptions (
  id TEXT PRIMARY KEY,
  userId TEXT NOT NULL UNIQUE,
  planId TEXT NOT NULL,
  planCode TEXT NOT NULL,
  status TEXT NOT NULL,
  startDate TEXT NOT NULL,
  endDate TEXT,
  lastTransactionId TEXT NOT NULL,
  createdAt TEXT NOT NULL,
  updatedAt TEXT NOT NULL
);
`;

function resolveDbPath(): string {
  const configured = process.env.PAYMENT_DB_PATH || join('data', 'app.db');
  return resolve(process.cwd(), configured);
}

export function getPaymentDb(): SqliteDb {
  if (db) return db;

  const file = resolveDbPath();
  mkdirSync(dirname(file), { recursive: true });

  const instance = new Database(file);
  instance.pragma('journal_mode = WAL');
  instance.pragma('busy_timeout = 5000');
  instance.exec(SCHEMA_SQL);
  db = instance;
  return db;
}

/** Test helper: close and reset the singleton so a new PAYMENT_DB_PATH applies. */
export function closePaymentDb(): void {
  if (db) {
    try {
      db.close();
    } catch {
      // ignore
    }
    db = null;
  }
}
