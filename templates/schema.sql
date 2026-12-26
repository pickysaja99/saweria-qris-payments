-- Saweria QRIS Payments — schema (SQLite dialect).
-- For PostgreSQL / MySQL: use BOOLEAN, BIGINT for timestamps and JSON/TEXT columns.
-- Reuse the project's database and translate this file; keep column names.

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

-- One row per Saweria transaction id: guarantees a transaction activates at most once.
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
