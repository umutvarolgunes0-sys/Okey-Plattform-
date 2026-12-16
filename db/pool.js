'use strict';

const { Pool } = require('pg');

const connectionString = String(process.env.DATABASE_URL || '').trim();
let pool = null;

if (connectionString) {
  const needsSsl =
    !/localhost|127\.0\.0\.1/i.test(connectionString) ||
    /sslmode=require|neon\.tech/i.test(connectionString);

  pool = new Pool({
    connectionString,
    ssl: needsSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000
  });

  pool.on('error', (err) => {
    console.error('[Neon PG] Havuz hatası:', err.message);
  });
}

async function initNeonDatabase() {
  if (!pool) {
    console.warn('[Neon PG] DATABASE_URL tanımlı değil; bellek içi mod aktif.');
    return false;
  }

  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id BIGSERIAL PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      username_key TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role_key TEXT NOT NULL DEFAULT 'uye',
      is_gold BOOLEAN NOT NULL DEFAULT FALSE,
      gold_expires_at TIMESTAMPTZ,
      avatar_url TEXT NOT NULL DEFAULT '',
      bio TEXT NOT NULL DEFAULT '',
      chat_color TEXT NOT NULL DEFAULT '#eef5ff',
      gold_style_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      emblem_before TEXT NOT NULL DEFAULT '',
      emblem_after TEXT NOT NULL DEFAULT '',
      emblem_motion TEXT NOT NULL DEFAULT 'none',
      points INTEGER NOT NULL DEFAULT 1000,
      is_banned BOOLEAN NOT NULL DEFAULT FALSE,
      muted_until TIMESTAMPTZ,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS salons (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      game_type TEXT NOT NULL DEFAULT '101',
      min_role_key TEXT NOT NULL DEFAULT 'misafir',
      is_active BOOLEAN NOT NULL DEFAULT TRUE,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS tables_state (
      salon_id TEXT NOT NULL DEFAULT 'genel-salon',
      table_no TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'Boş Masa',
      game_mode TEXT NOT NULL DEFAULT '101 Okey',
      min_points INTEGER NOT NULL DEFAULT 0,
      is_locked BOOLEAN NOT NULL DEFAULT FALSE,
      seat_0 TEXT NOT NULL DEFAULT '',
      seat_1 TEXT NOT NULL DEFAULT '',
      seat_2 TEXT NOT NULL DEFAULT '',
      seat_3 TEXT NOT NULL DEFAULT '',
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (salon_id, table_no)
    );

    CREATE TABLE IF NOT EXISTS chat_messages (
      id BIGSERIAL PRIMARY KEY,
      salon_id TEXT NOT NULL DEFAULT 'genel-salon',
      kind TEXT NOT NULL DEFAULT 'chat',
      username TEXT NOT NULL,
      role_key TEXT NOT NULL DEFAULT 'uye',
      chat_color TEXT NOT NULL DEFAULT '#eef5ff',
      message_text TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id BIGSERIAL PRIMARY KEY,
      actor_username TEXT NOT NULL,
      actor_role TEXT NOT NULL,
      action_type TEXT NOT NULL,
      target_username TEXT NOT NULL DEFAULT '',
      details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  // Eski şemadan kalma tablolarda eksik sütunlar varsa güvenli biçimde ekle
  await pool.query(`
    ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS salon_id TEXT NOT NULL DEFAULT 'genel-salon';
    ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS kind TEXT NOT NULL DEFAULT 'chat';
    ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS role_key TEXT NOT NULL DEFAULT 'uye';
    ALTER TABLE chat_messages ADD COLUMN IF NOT EXISTS chat_color TEXT NOT NULL DEFAULT '#eef5ff';
    ALTER TABLE tables_state ADD COLUMN IF NOT EXISTS salon_id TEXT NOT NULL DEFAULT 'genel-salon';
  `);

  await pool.query(`
    CREATE INDEX IF NOT EXISTS idx_chat_messages_salon_id ON chat_messages (salon_id, id DESC);
    CREATE INDEX IF NOT EXISTS idx_users_role_key ON users (role_key);
  `);

  console.log('[Neon PG] Tüm tablolar, kolon geçişleri ve indeksler hazır.');
  return true;
}

module.exports = {
  pool,
  initNeonDatabase,
  hasNeonDb: () => Boolean(pool)
};
