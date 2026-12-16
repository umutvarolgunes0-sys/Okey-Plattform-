'use strict';

require('dotenv').config();

const path = require('path');
const fs = require('fs');
const http = require('http');
const crypto = require('crypto');
const { execFile } = require('child_process');
const express = require('express');
const { Server } = require('socket.io');
const { pool, initNeonDatabase } = require('./db/pool');
const {
  ROLE_HIERARCHY,
  getRoleMeta,
  isAtLeast,
  canManageTarget
} = require('./roles');

const PORT = Number(process.env.PORT || 3000);
const PUBLIC_DIR = path.join(__dirname, 'public');
const JAVA_BUILD_DIR = path.join(__dirname, 'java-engine', 'build');
const JAVA_SRC_FILE = path.join(__dirname, 'java-engine', 'src', 'Okey101Engine.java');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: true, credentials: true }
});

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(express.static(PUBLIC_DIR));

function normKey(v) {
  return String(v || '').trim().toLocaleLowerCase('tr-TR');
}

function hashPassword(plain) {
  return crypto.createHash('sha256').update(String(plain || '')).digest('hex');
}

function isHexColor(v) {
  return typeof v === 'string' && /^#[\da-fA-F]{6}$/.test(v.trim());
}

// Bellek içi durum + Neon PostgreSQL senkronizasyonu
const usersByKey = new Map();
const tokensByToken = new Map();
const onlineSockets = new Map(); // socket.id -> { username, roleKey, salonId, tableNo, seatIndex, chatColor, avatarUrl, points, isGold }
const chatBySalon = new Map(); // salonId -> Array<msg>

const DEFAULT_SALONS = [
  { id: 'genel-salon', name: '101 & Okey Ana Salon', gameType: '101', minRoleKey: 'misafir', isActive: true },
  { id: 'vip-101-salon', name: 'VIP 101 Salon', gameType: '101', minRoleKey: 'gold', isActive: true },
  { id: 'yetkili-salon', name: 'Yetkili & Turnuva Salonu', gameType: 'Okey', minRoleKey: 'admin', isActive: true }
];

const salonsMap = new Map(DEFAULT_SALONS.map((s) => [s.id, { ...s }]));
const tablesBySalon = new Map(); // `${salonId}:${tableNo}` -> tableObj

function createDefaultTablesForSalon(salonId) {
  const presets = [
    { no: '1', title: '101 Masa 1', gameMode: '101 Okey', minPoints: 0, isLocked: false, seats: ['', '', '', ''] },
    { no: '2', title: '101 Masa 2', gameMode: '101 Eşli', minPoints: 0, isLocked: false, seats: ['', '', '', ''] },
    { no: '3', title: 'Okey Masa 3', gameMode: 'Klasik Okey', minPoints: 0, isLocked: false, seats: ['', '', '', ''] },
    { no: '4', title: '101 Masa 4', gameMode: '101 Okey', minPoints: 0, isLocked: false, seats: ['', '', '', ''] },
    { no: '5', title: '101 Masa 5', gameMode: '101 Eşli', minPoints: 0, isLocked: false, seats: ['', '', '', ''] },
    { no: '6', title: 'Okey Masa 6', gameMode: 'Klasik Okey', minPoints: 0, isLocked: false, seats: ['', '', '', ''] }
  ];

  for (const p of presets) {
    const key = `${salonId}:${p.no}`;
    if (!tablesBySalon.has(key)) {
      tablesBySalon.set(key, {
        salonId,
        tableNo: p.no,
        title: p.title,
        gameMode: p.gameMode,
        minPoints: p.minPoints,
        isLocked: p.isLocked,
        seats: [...p.seats]
      });
    }
  }
}

function seedDefaultUsers() {
  const devUsername = String(process.env.DEV_USERNAME || 'Gelistirici').trim();
  const devPass = String(process.env.DEV_PASSWORD || 'BURAYA_GELISTIRICI_SIFRESI_YAZIN');
  const wmUsername = String(process.env.WM_USERNAME || 'Webmaster').trim();
  const wmPass = String(process.env.WM_PASSWORD || 'BURAYA_WEBMASTER_SIFRESI_YAZIN');
  const forceSyncSuper = String(process.env.RESET_SUPER_ADMINS_ON_BOOT || 'true').toLowerCase() === 'true';

  const defaults = [
    { username: devUsername, pass: devPass, roleKey: 'developer', isGold: true, chatColor: '#38bdf8', points: 99999 },
    { username: wmUsername,  pass: wmPass,  roleKey: 'webmaster', isGold: true, chatColor: '#facc15', points: 88888 },
    { username: 'SiteYetkilisi', pass: 'sy1234', roleKey: 'site_yetkilisi', isGold: true, chatColor: '#fb923c', points: 25000 },
    { username: 'Koordinator',   pass: 'krd1234', roleKey: 'koordinator', isGold: true, chatColor: '#c084fc', points: 15000 },
    { username: 'Denetmen',      pass: 'dnt1234', roleKey: 'denetmen',  isGold: true, chatColor: '#f472b6', points: 10000 },
    { username: 'OpUsta',        pass: 'op1234',  roleKey: 'op',        isGold: false, chatColor: '#34d399', points: 5000 },
    { username: 'AdminOkey',     pass: 'adm1234', roleKey: 'admin',     isGold: false, chatColor: '#f87171', points: 3500 },
    { username: 'GoldOyuncu',    pass: 'gold1234',roleKey: 'gold',      isGold: true, chatColor: '#fde047', points: 2500 }
  ];

  for (const d of defaults) {
    const k = normKey(d.username);
    if (!usersByKey.has(k) || (forceSyncSuper && (d.roleKey === 'developer' || d.roleKey === 'webmaster'))) {
      usersByKey.set(k, {
        id: usersByKey.size + 1,
        username: d.username,
        usernameKey: k,
        passwordHash: hashPassword(d.pass),
        roleKey: d.roleKey,
        isGold: d.isGold,
        goldExpiresAt: null,
        avatarUrl: '',
        bio: `${getRoleMeta(d.roleKey).label} hesabı`,
        chatColor: d.chatColor,
        goldStyleJson: {},
        emblemBefore: '',
        emblemAfter: '',
        emblemMotion: 'none',
        points: d.points,
        isBanned: false,
        mutedUntil: null
      });
    }
  }
}

async function persistUserToNeon(u) {
  if (!pool || !u) return;
  try {
    await pool.query(
      `INSERT INTO users (
         username, username_key, password_hash, role_key, is_gold, gold_expires_at,
         avatar_url, bio, chat_color, gold_style_json, emblem_before, emblem_after,
         emblem_motion, points, is_banned, muted_until, updated_at
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13,$14,$15,$16,NOW())
       ON CONFLICT (username_key)
       DO UPDATE SET
         username = EXCLUDED.username,
         password_hash = EXCLUDED.password_hash,
         role_key = EXCLUDED.role_key,
         is_gold = EXCLUDED.is_gold,
         gold_expires_at = EXCLUDED.gold_expires_at,
         avatar_url = EXCLUDED.avatar_url,
         bio = EXCLUDED.bio,
         chat_color = EXCLUDED.chat_color,
         gold_style_json = EXCLUDED.gold_style_json,
         emblem_before = EXCLUDED.emblem_before,
         emblem_after = EXCLUDED.emblem_after,
         emblem_motion = EXCLUDED.emblem_motion,
         points = EXCLUDED.points,
         is_banned = EXCLUDED.is_banned,
         muted_until = EXCLUDED.muted_until,
         updated_at = NOW()`,
      [
        u.username,
        u.usernameKey,
        u.passwordHash,
        u.roleKey,
        Boolean(u.isGold),
        u.goldExpiresAt || null,
        u.avatarUrl || '',
        u.bio || '',
        u.chatColor || '#eef5ff',
        JSON.stringify(u.goldStyleJson || {}),
        u.emblemBefore || '',
        u.emblemAfter || '',
        u.emblemMotion || 'none',
        Number(u.points ?? 1000),
        Boolean(u.isBanned),
        u.mutedUntil || null
      ]
    );
  } catch (err) {
    console.error('[Neon PG] users yazma hatası:', err.message);
  }
}

async function persistSalonToNeon(s) {
  if (!pool || !s) return;
  try {
    await pool.query(
      `INSERT INTO salons (id, name, game_type, min_role_key, is_active)
       VALUES ($1,$2,$3,$4,$5)
       ON CONFLICT (id)
       DO UPDATE SET name = EXCLUDED.name, game_type = EXCLUDED.game_type,
                     min_role_key = EXCLUDED.min_role_key, is_active = EXCLUDED.is_active`,
      [s.id, s.name, s.gameType, s.minRoleKey, Boolean(s.isActive)]
    );
  } catch (err) {
    console.error('[Neon PG] salons yazma hatası:', err.message);
  }
}

async function persistTableToNeon(t) {
  if (!pool || !t) return;
  try {
    await pool.query(
      `INSERT INTO tables_state (
         salon_id, table_no, title, game_mode, min_points, is_locked,
         seat_0, seat_1, seat_2, seat_3, updated_at
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,NOW())
       ON CONFLICT (salon_id, table_no)
       DO UPDATE SET
         title = EXCLUDED.title,
         game_mode = EXCLUDED.game_mode,
         min_points = EXCLUDED.min_points,
         is_locked = EXCLUDED.is_locked,
         seat_0 = EXCLUDED.seat_0,
         seat_1 = EXCLUDED.seat_1,
         seat_2 = EXCLUDED.seat_2,
         seat_3 = EXCLUDED.seat_3,
         updated_at = NOW()`,
      [
        t.salonId,
        t.tableNo,
        t.title,
        t.gameMode,
        Number(t.minPoints || 0),
        Boolean(t.isLocked),
        t.seats[0] || '',
        t.seats[1] || '',
        t.seats[2] || '',
        t.seats[3] || ''
      ]
    );
  } catch (err) {
    console.error('[Neon PG] tables_state yazma hatası:', err.message);
  }
}

async function persistChatMessageToNeon(m) {
  if (!pool || !m) return;
  try {
    await pool.query(
      `INSERT INTO chat_messages (salon_id, kind, username, role_key, chat_color, message_text)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [m.salonId || 'genel-salon', m.kind || 'chat', m.username, m.roleKey || 'uye', m.chatColor || '#eef5ff', m.text]
    );
  } catch (err) {
    console.error('[Neon PG] chat_messages yazma hatası:', err.message);
  }
}

async function writeAuditLog(actorUser, actionType, targetUsername = '', details = {}) {
  const entry = {
    actorUsername: actorUser?.username || 'Sistem',
    actorRole: actorUser?.roleKey || 'system',
    actionType,
    targetUsername,
    details,
    at: new Date().toISOString()
  };
  if (pool) {
    try {
      await pool.query(
        `INSERT INTO audit_logs (actor_username, actor_role, action_type, target_username, details_json)
         VALUES ($1,$2,$3,$4,$5::jsonb)`,
        [entry.actorUsername, entry.actorRole, entry.actionType, entry.targetUsername, JSON.stringify(details)]
      );
    } catch (err) {
      console.error('[Neon PG] audit_logs yazma hatası:', err.message);
    }
  }
  return entry;
}

async function hydrateFromNeon() {
  for (const s of salonsMap.values()) {
    createDefaultTablesForSalon(s.id);
  }
  seedDefaultUsers();

  if (!pool) return;

  try {
    const sRes = await pool.query('SELECT id, name, game_type, min_role_key, is_active FROM salons ORDER BY id ASC');
    for (const r of sRes.rows) {
      salonsMap.set(r.id, {
        id: r.id,
        name: r.name,
        gameType: r.game_type || '101',
        minRoleKey: r.min_role_key || 'misafir',
        isActive: r.is_active !== false
      });
      createDefaultTablesForSalon(r.id);
    }

    const tRes = await pool.query(
      'SELECT salon_id, table_no, title, game_mode, min_points, is_locked, seat_0, seat_1, seat_2, seat_3 FROM tables_state'
    );
    for (const r of tRes.rows) {
      const key = `${r.salon_id}:${r.table_no}`;
      tablesBySalon.set(key, {
        salonId: r.salon_id,
        tableNo: String(r.table_no),
        title: r.title || `Masa ${r.table_no}`,
        gameMode: r.game_mode || '101 Okey',
        minPoints: Number(r.min_points || 0),
        isLocked: Boolean(r.is_locked),
        seats: [r.seat_0 || '', r.seat_1 || '', r.seat_2 || '', r.seat_3 || '']
      });
    }

    const uRes = await pool.query(
      `SELECT id, username, username_key, password_hash, role_key, is_gold, gold_expires_at,
              avatar_url, bio, chat_color, gold_style_json, emblem_before, emblem_after,
              emblem_motion, points, is_banned, muted_until FROM users ORDER BY id ASC`
    );
    for (const r of uRes.rows) {
      usersByKey.set(r.username_key, {
        id: Number(r.id),
        username: r.username,
        usernameKey: r.username_key,
        passwordHash: r.password_hash,
        roleKey: r.role_key || 'uye',
        isGold: Boolean(r.is_gold),
        goldExpiresAt: r.gold_expires_at,
        avatarUrl: r.avatar_url || '',
        bio: r.bio || '',
        chatColor: r.chat_color || '#eef5ff',
        goldStyleJson: r.gold_style_json || {},
        emblemBefore: r.emblem_before || '',
        emblemAfter: r.emblem_after || '',
        emblemMotion: r.emblem_motion || 'none',
        points: Number(r.points ?? 1000),
        isBanned: Boolean(r.is_banned),
        mutedUntil: r.muted_until
      });
    }

    const mRes = await pool.query(
      'SELECT id, salon_id, kind, username, role_key, chat_color, message_text, created_at FROM chat_messages ORDER BY id DESC LIMIT 120'
    );
    for (const r of mRes.rows.reverse()) {
      const sid = r.salon_id || 'genel-salon';
      const arr = chatBySalon.get(sid) || [];
      arr.push({
        id: String(r.id),
        salonId: sid,
        kind: r.kind || 'chat',
        username: r.username,
        roleKey: r.role_key || 'uye',
        chatColor: r.chat_color || '#eef5ff',
        text: r.message_text,
        at: new Date(r.created_at).getTime()
      });
      chatBySalon.set(sid, arr.slice(-80));
    }
  } catch (err) {
    console.error('[Neon PG] Hidrasyon hatası:', err.message);
  }
}

function getAuthenticatedUser(req) {
  const authHeader = String(req.headers.authorization || '');
  const bearerToken = authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
  const token = String(req.headers['x-auth-token'] || req.query?.token || req.body?.token || bearerToken).trim();
  if (!token) return null;
  const userKey = tokensByToken.get(token);
  if (!userKey) return null;
  return usersByKey.get(userKey) || null;
}

function sanitizePublicUser(u) {
  const meta = getRoleMeta(u.roleKey);
  return {
    username: u.username,
    roleKey: u.roleKey,
    roleLabel: meta.label,
    roleLevel: meta.level,
    roleBadge: meta.badge,
    roleColor: meta.color,
    isGold: Boolean(u.isGold || u.roleKey === 'gold' || meta.level >= 25),
    goldExpiresAt: u.goldExpiresAt || null,
    avatarUrl: u.avatarUrl || '',
    bio: u.bio || '',
    chatColor: u.chatColor || '#eef5ff',
    goldStyle: u.goldStyleJson || {},
    emblem: {
      before: u.emblemBefore || '',
      after: u.emblemAfter || '',
      motion: u.emblemMotion || 'none'
    },
    points: Number(u.points ?? 1000),
    isBanned: Boolean(u.isBanned),
    mutedUntil: u.mutedUntil || null
  };
}

function getTablesForSalon(salonId) {
  createDefaultTablesForSalon(salonId);
  const out = [];
  for (let i = 1; i <= 6; i++) {
    const t = tablesBySalon.get(`${salonId}:${i}`);
    if (t) {
      const occupied = t.seats.filter(Boolean).length;
      out.push({
        ...t,
        occupancy: `${occupied}/4`
      });
    }
  }
  return out;
}

function getOnlineList() {
  const seen = new Map();
  for (const s of onlineSockets.values()) {
    const k = normKey(s.username);
    if (!k) continue;
    const dbUser = usersByKey.get(k);
    const merged = dbUser ? sanitizePublicUser(dbUser) : {
      username: s.username,
      roleKey: s.roleKey || 'misafir',
      roleLabel: getRoleMeta(s.roleKey || 'misafir').label,
      roleLevel: getRoleMeta(s.roleKey || 'misafir').level,
      roleBadge: getRoleMeta(s.roleKey || 'misafir').badge,
      roleColor: getRoleMeta(s.roleKey || 'misafir').color,
      isGold: false,
      avatarUrl: s.avatarUrl || '',
      chatColor: s.chatColor || '#eef5ff',
      points: Number(s.points ?? 500)
    };
    seen.set(k, {
      ...merged,
      salonId: s.salonId || 'genel-salon',
      tableNo: s.tableNo || '',
      seatIndex: s.seatIndex ?? null
    });
  }
  return [...seen.values()].sort((a, b) => (b.roleLevel || 0) - (a.roleLevel || 0));
}

function emitLobbyState(salonId = 'genel-salon') {
  io.emit('platform:state', {
    roles: ROLE_HIERARCHY,
    salons: [...salonsMap.values()],
    activeSalonId: salonId,
    tables: getTablesForSalon(salonId),
    onlineUsers: getOnlineList(),
    messages: (chatBySalon.get(salonId) || []).slice(-50),
    at: Date.now()
  });
}

// REST Uçları
app.get('/api/health', async (_req, res) => {
  let dbConnected = false;
  if (pool) {
    try {
      await pool.query('SELECT 1');
      dbConnected = true;
    } catch {
      dbConnected = false;
    }
  }
  res.json({
    ok: true,
    dbConnected,
    registeredUsers: usersByKey.size,
    onlineSockets: io.engine.clientsCount,
    roles: ROLE_HIERARCHY,
    time: new Date().toISOString()
  });
});

app.get('/api/roles', (_req, res) => {
  res.json({ ok: true, roles: ROLE_HIERARCHY });
});

app.get('/api/salons', (_req, res) => {
  res.json({ ok: true, salons: [...salonsMap.values()] });
});

app.post('/api/salons', async (req, res) => {
  const actor = getAuthenticatedUser(req);
  if (!actor || !isAtLeast(actor.roleKey, 'admin')) {
    return res.status(403).json({ ok: false, message: 'Salon oluşturmak için en az Admin yetkisi gerekir.' });
  }
  const name = String(req.body?.name || '').trim();
  const gameType = String(req.body?.gameType || '101').trim();
  const minRoleKey = getRoleMeta(req.body?.minRoleKey || 'misafir').key;
  if (!name) return res.status(400).json({ ok: false, message: 'Salon adı zorunludur.' });

  const id = `salon-${Date.now().toString(36)}`;
  const salon = { id, name, gameType, minRoleKey, isActive: true };
  salonsMap.set(id, salon);
  createDefaultTablesForSalon(id);
  await persistSalonToNeon(salon);
  for (let i = 1; i <= 6; i++) {
    await persistTableToNeon(tablesBySalon.get(`${id}:${i}`));
  }
  await writeAuditLog(actor, 'CREATE_SALON', name, { id, gameType, minRoleKey });
  emitLobbyState(id);
  return res.json({ ok: true, salon });
});

// Üye Kaydı (Neon SQL)
app.post('/api/auth/register', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const avatarUrl = String(req.body?.avatarUrl || '').trim();
  const bio = String(req.body?.bio || '').trim();

  if (username.length < 2 || username.length > 24) {
    return res.status(400).json({ ok: false, message: 'Kullanıcı adı 2-24 karakter olmalıdır.' });
  }
  if (password.length < 4) {
    return res.status(400).json({ ok: false, message: 'Şifre en az 4 karakter olmalıdır.' });
  }

  const key = normKey(username);
  if (usersByKey.has(key)) {
    return res.status(409).json({ ok: false, message: 'Bu kullanıcı adı zaten kayıtlı.' });
  }

  const user = {
    id: usersByKey.size + 1,
    username,
    usernameKey: key,
    passwordHash: hashPassword(password),
    roleKey: 'uye',
    isGold: false,
    goldExpiresAt: null,
    avatarUrl,
    bio,
    chatColor: '#eef5ff',
    goldStyleJson: {},
    emblemBefore: '',
    emblemAfter: '',
    emblemMotion: 'none',
    points: 1000,
    isBanned: false,
    mutedUntil: null
  };

  usersByKey.set(key, user);
  await persistUserToNeon(user);

  const token = crypto.randomBytes(24).toString('hex');
  tokensByToken.set(token, key);

  return res.status(201).json({
    ok: true,
    token,
    user: sanitizePublicUser(user)
  });
});

// Üye / Yetkili Girişi (Neon SQL)
app.post('/api/auth/login', async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');
  const key = normKey(username);
  const user = usersByKey.get(key);

  if (!user || user.passwordHash !== hashPassword(password)) {
    return res.status(401).json({ ok: false, message: 'Kullanıcı adı veya şifre hatalı.' });
  }
  if (user.isBanned) {
    return res.status(403).json({ ok: false, message: 'Bu hesap yasaklanmıştır.' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  tokensByToken.set(token, key);
  return res.json({
    ok: true,
    token,
    user: sanitizePublicUser(user)
  });
});

// Profil, Avatar ve Sohbet Yazı Rengi Ayarları
app.put('/api/user/profile', async (req, res) => {
  const user = getAuthenticatedUser(req);
  if (!user) return res.status(401).json({ ok: false, message: 'Oturum gerekli.' });

  if (typeof req.body?.avatarUrl === 'string') {
    user.avatarUrl = req.body.avatarUrl.trim().slice(0, 400);
  }
  if (typeof req.body?.bio === 'string') {
    user.bio = req.body.bio.trim().slice(0, 220);
  }
  if (typeof req.body?.chatColor === 'string' && isHexColor(req.body.chatColor)) {
    user.chatColor = req.body.chatColor.trim();
  }

  await persistUserToNeon(user);
  emitLobbyState('genel-salon');
  return res.json({ ok: true, user: sanitizePublicUser(user) });
});

// Masa Ayarı (En az OP yetkisi)
app.post('/api/tables/settings', async (req, res) => {
  const actor = getAuthenticatedUser(req);
  if (!actor || !isAtLeast(actor.roleKey, 'op')) {
    return res.status(403).json({ ok: false, message: 'Masa ayarları için en az Op yetkisi gerekir.' });
  }

  const salonId = String(req.body?.salonId || 'genel-salon').trim();
  const tableNo = String(req.body?.tableNo || '').trim();
  createDefaultTablesForSalon(salonId);
  const t = tablesBySalon.get(`${salonId}:${tableNo}`);
  if (!t) return res.status(404).json({ ok: false, message: 'Masa bulunamadı.' });

  if (typeof req.body?.title === 'string' && req.body.title.trim()) {
    t.title = req.body.title.trim().slice(0, 40);
  }
  if (typeof req.body?.gameMode === 'string' && req.body.gameMode.trim()) {
    t.gameMode = req.body.gameMode.trim().slice(0, 24);
  }
  if (req.body?.minPoints !== undefined) {
    t.minPoints = Math.max(0, Number(req.body.minPoints) || 0);
  }
  if (req.body?.isLocked !== undefined) {
    t.isLocked = Boolean(req.body.isLocked);
  }
  if (req.body?.clearSeats === true) {
    t.seats = ['', '', '', ''];
  }

  await persistTableToNeon(t);
  await writeAuditLog(actor, 'TABLE_SETTINGS', `${salonId}#${tableNo}`, t);
  emitLobbyState(salonId);
  return res.json({ ok: true, table: t });
});

// Kullanıcı Ayarı (Puan, Mute, Ban, Gold Süresi — Yetki Hiyerarşisi Kontrollü)
app.post('/api/admin/user-settings', async (req, res) => {
  const actor = getAuthenticatedUser(req);
  if (!actor || !isAtLeast(actor.roleKey, 'admin')) {
    return res.status(403).json({ ok: false, message: 'Kullanıcı ayarı için yetkiniz yok.' });
  }

  const targetKey = normKey(req.body?.username);
  const target = usersByKey.get(targetKey);
  if (!target) return res.status(404).json({ ok: false, message: 'Hedef kullanıcı bulunamadı.' });
  if (!canManageTarget(actor.roleKey, target.roleKey)) {
    return res.status(403).json({ ok: false, message: 'Kendi seviyenizdeki veya üstünüzdeki kullanıcıyı düzenleyemezsiniz.' });
  }

  if (req.body?.points !== undefined) {
    target.points = Number(req.body.points);
  }
  if (req.body?.isBanned !== undefined) {
    target.isBanned = Boolean(req.body.isBanned);
  }
  if (req.body?.muteMinutes !== undefined) {
    const mins = Number(req.body.muteMinutes);
    target.mutedUntil = mins > 0 ? new Date(Date.now() + mins * 60000).toISOString() : null;
  }
  if (req.body?.isGold !== undefined) {
    target.isGold = Boolean(req.body.isGold);
    if (target.isGold && req.body?.goldDays) {
      target.goldExpiresAt = new Date(Date.now() + Number(req.body.goldDays) * 86400000).toISOString();
    }
  }
  if (typeof req.body?.chatColor === 'string' && isHexColor(req.body.chatColor)) {
    target.chatColor = req.body.chatColor.trim();
  }
  if (req.body?.emblem && typeof req.body.emblem === 'object') {
    target.emblemBefore = String(req.body.emblem.before || '').trim().slice(0, 12);
    target.emblemAfter = String(req.body.emblem.after || '').trim().slice(0, 12);
    target.emblemMotion = String(req.body.emblem.motion || 'none').trim().slice(0, 12);
  }
  if (req.body?.goldStyle && typeof req.body.goldStyle === 'object') {
    target.goldStyleJson = req.body.goldStyle;
    target.isGold = true;
  }

  await persistUserToNeon(target);
  await writeAuditLog(actor, 'USER_SETTINGS', target.username, req.body);
  emitLobbyState('genel-salon');
  return res.json({ ok: true, user: sanitizePublicUser(target) });
});

// Yetkili Ayarı / Yetki Atama (Developer ve Webmaster her yetkiyi verebilir; diğer yetkililer alt kademeye)
app.post('/api/admin/role-assign', async (req, res) => {
  const actor = getAuthenticatedUser(req);
  if (!actor || !isAtLeast(actor.roleKey, 'admin')) {
    return res.status(403).json({ ok: false, message: 'Yetki atama için yetkiniz yok.' });
  }

  const targetKey = normKey(req.body?.username);
  const target = usersByKey.get(targetKey);
  if (!target) return res.status(404).json({ ok: false, message: 'Hedef kullanıcı bulunamadı.' });

  const nextRoleMeta = getRoleMeta(req.body?.roleKey);
  if (!canManageTarget(actor.roleKey, target.roleKey)) {
    return res.status(403).json({ ok: false, message: 'Bu kullanıcının yetkisini değiştiremezsiniz.' });
  }
  if (actor.roleKey !== 'developer' && actor.roleKey !== 'webmaster' && nextRoleMeta.level >= getRoleMeta(actor.roleKey).level) {
    return res.status(403).json({ ok: false, message: 'Kendi seviyenizde veya üstünde yetki veremezsiniz.' });
  }

  target.roleKey = nextRoleMeta.key;
  if (nextRoleMeta.key === 'gold' || nextRoleMeta.level >= 25) {
    target.isGold = true;
  }

  await persistUserToNeon(target);
  await writeAuditLog(actor, 'ROLE_ASSIGN', target.username, { roleKey: nextRoleMeta.key });
  emitLobbyState('genel-salon');
  return res.json({ ok: true, user: sanitizePublicUser(target) });
});

// Tüm Kayıtlı Üyeler ve Yetkililer Listesi
app.get('/api/admin/users', (req, res) => {
  const actor = getAuthenticatedUser(req);
  if (!actor || !isAtLeast(actor.roleKey, 'op')) {
    return res.status(403).json({ ok: false, message: 'Üye listesi için yetki gerekli.' });
  }
  const list = [...usersByKey.values()]
    .map(sanitizePublicUser)
    .sort((a, b) => b.roleLevel - a.roleLevel);
  return res.json({ ok: true, users: list });
});

// Java Okey & 101 Motoru Çalıştırıcı Uç
app.get('/api/java-engine/deal', (req, res) => {
  const mod = String(req.query?.mod || '101').toUpperCase() === 'OKEY' ? 'OKEY' : '101';
  const classFile = path.join(JAVA_BUILD_DIR, 'Okey101Engine.class');

  const runJava = () => {
    execFile('java', ['-cp', JAVA_BUILD_DIR, 'Okey101Engine', mod], { timeout: 5000 }, (err, stdout) => {
      if (!err && stdout) {
        try {
          return res.json(JSON.parse(stdout.trim()));
        } catch {}
      }
      // Java runtime ortamda yoksa deterministik/rastgele JS yedek dağıtımı dön
      const colors = ['kirmizi', 'sari', 'mavi', 'siyah'];
      const handSize = mod === '101' ? 21 : 14;
      const hand = [];
      for (let i = 0; i < handSize; i++) {
        hand.push({
          renk: colors[i % colors.length],
          sayi: ((i * 3 + Math.floor(Math.random() * 13)) % 13) + 1,
          sahteOkey: false
        });
      }
      return res.json({ ok: true, motor: 'Fallback-JS-101', mod, elTasSayisi: handSize, ornekEl: hand });
    });
  };

  if (!fs.existsSync(classFile) && fs.existsSync(JAVA_SRC_FILE)) {
    fs.mkdirSync(JAVA_BUILD_DIR, { recursive: true });
    execFile('javac', ['-d', JAVA_BUILD_DIR, JAVA_SRC_FILE], { timeout: 8000 }, () => runJava());
  } else {
    runJava();
  }
});

// Socket.IO Gerçek Zamanlı Lobi, Salonlar, 6 Masa, Sohbet ve Sağ Tık Yetki İşlemleri
io.on('connection', (socket) => {
  onlineSockets.set(socket.id, {
    username: `Misafir_${socket.id.slice(0, 4)}`,
    roleKey: 'misafir',
    salonId: 'genel-salon',
    tableNo: '',
    seatIndex: null,
    chatColor: '#eef5ff',
    avatarUrl: '',
    points: 500
  });
  emitLobbyState('genel-salon');

  socket.on('auth:session', (payload = {}) => {
    const token = String(payload.token || '').trim();
    const userKey = token ? tokensByToken.get(token) : null;
    const dbUser = userKey ? usersByKey.get(userKey) : null;
    const prev = onlineSockets.get(socket.id) || {};

    if (dbUser) {
      onlineSockets.set(socket.id, {
        ...prev,
        username: dbUser.username,
        roleKey: dbUser.roleKey,
        chatColor: dbUser.chatColor || '#eef5ff',
        avatarUrl: dbUser.avatarUrl || '',
        points: dbUser.points
      });
    } else if (payload.username) {
      onlineSockets.set(socket.id, {
        ...prev,
        username: String(payload.username).trim().slice(0, 24),
        roleKey: 'misafir'
      });
    }
    emitLobbyState((onlineSockets.get(socket.id)?.salonId) || 'genel-salon');
  });

  socket.on('salon:switch', (payload = {}) => {
    const targetSalonId = String(payload.salonId || 'genel-salon').trim();
    if (!salonsMap.has(targetSalonId)) return;
    const cur = onlineSockets.get(socket.id) || {};
    cur.salonId = targetSalonId;
    cur.tableNo = '';
    cur.seatIndex = null;
    onlineSockets.set(socket.id, cur);
    emitLobbyState(targetSalonId);
  });

  socket.on('table:seat:action', async (payload = {}) => {
    const cur = onlineSockets.get(socket.id);
    if (!cur) return;
    const salonId = String(payload.salonId || cur.salonId || 'genel-salon').trim();
    const tableNo = String(payload.tableNo || '').trim();
    const seatIndex = Number(payload.seatIndex);
    if (!Number.isInteger(seatIndex) || seatIndex < 0 || seatIndex > 3) return;

    createDefaultTablesForSalon(salonId);
    const t = tablesBySalon.get(`${salonId}:${tableNo}`);
    if (!t) return;
    if (t.isLocked && !isAtLeast(cur.roleKey, 'op')) return;

    const occupant = t.seats[seatIndex];
    if (!occupant) {
      // Önceki masadaki koltuğunu boşalt
      for (const [k, tbl] of tablesBySalon.entries()) {
        for (let i = 0; i < 4; i++) {
          if (normKey(tbl.seats[i]) === normKey(cur.username)) {
            tbl.seats[i] = '';
            await persistTableToNeon(tbl);
          }
        }
      }
      t.seats[seatIndex] = cur.username;
      cur.salonId = salonId;
      cur.tableNo = tableNo;
      cur.seatIndex = seatIndex;
    } else if (normKey(occupant) === normKey(cur.username)) {
      t.seats[seatIndex] = '';
      cur.tableNo = '';
      cur.seatIndex = null;
    } else {
      return;
    }

    await persistTableToNeon(t);
    emitLobbyState(salonId);
  });

  socket.on('chat:send', async (payload = {}) => {
    const cur = onlineSockets.get(socket.id);
    if (!cur) return;
    const text = String(payload.text || '').trim().slice(0, 400);
    if (!text) return;

    const dbUser = usersByKey.get(normKey(cur.username));
    if (dbUser?.isBanned) return;
    if (dbUser?.mutedUntil && new Date(dbUser.mutedUntil).getTime() > Date.now()) return;

    const salonId = String(payload.salonId || cur.salonId || 'genel-salon').trim();
    const roleKey = dbUser?.roleKey || cur.roleKey || 'misafir';
    const chatColor = isHexColor(payload.chatColor)
      ? payload.chatColor
      : (dbUser?.chatColor || cur.chatColor || '#eef5ff');

    const msg = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      salonId,
      kind: 'chat',
      username: cur.username,
      roleKey,
      roleBadge: getRoleMeta(roleKey).badge,
      roleColor: getRoleMeta(roleKey).color,
      chatColor,
      text,
      at: Date.now()
    };

    const list = chatBySalon.get(salonId) || [];
    list.push(msg);
    chatBySalon.set(salonId, list.slice(-80));

    await persistChatMessageToNeon(msg);
    io.emit('chat:message', msg);
  });

  // Sağ Tık Yetkili Menüsü Aksiyonları (Sustur, Kick, Ban, Yetki Ver, Masadan Düşür)
  socket.on('mod:action', async (payload = {}) => {
    const cur = onlineSockets.get(socket.id);
    const actorUser = cur ? usersByKey.get(normKey(cur.username)) : null;
    const actorRole = actorUser?.roleKey || cur?.roleKey || 'misafir';
    if (!isAtLeast(actorRole, 'admin')) return;

    const action = String(payload.action || '').trim();
    const targetName = String(payload.targetUsername || '').trim();
    const targetUser = usersByKey.get(normKey(targetName));
    const targetRole = targetUser?.roleKey || 'misafir';

    if (targetUser && !canManageTarget(actorRole, targetRole)) {
      return;
    }

    if (action === 'mute' && targetUser) {
      targetUser.mutedUntil = new Date(Date.now() + 10 * 60000).toISOString();
      await persistUserToNeon(targetUser);
    } else if (action === 'unmute' && targetUser) {
      targetUser.mutedUntil = null;
      await persistUserToNeon(targetUser);
    } else if (action === 'ban' && targetUser) {
      targetUser.isBanned = true;
      await persistUserToNeon(targetUser);
    } else if (action === 'kick') {
      for (const [sockId, info] of onlineSockets.entries()) {
        if (normKey(info.username) === normKey(targetName)) {
          io.to(sockId).emit('mod:kicked', { reason: 'Yetkili tarafından odadan çıkarıldınız.' });
          onlineSockets.delete(sockId);
        }
      }
    } else if (action === 'set_role' && targetUser && payload.roleKey) {
      const nextMeta = getRoleMeta(payload.roleKey);
      if (actorRole === 'developer' || actorRole === 'webmaster' || nextMeta.level < getRoleMeta(actorRole).level) {
        targetUser.roleKey = nextMeta.key;
        if (nextMeta.key === 'gold' || nextMeta.level >= 25) targetUser.isGold = true;
        await persistUserToNeon(targetUser);
      }
    }

    await writeAuditLog(actorUser || { username: cur.username, roleKey: actorRole }, `MOD_${action.toUpperCase()}`, targetName, payload);
    emitLobbyState((cur?.salonId) || 'genel-salon');
  });

  socket.on('disconnect', () => {
    const info = onlineSockets.get(socket.id);
    if (info) {
      // Koltukta oturan kullanıcı çıkarsa koltuğu boşalt
      for (const tbl of tablesBySalon.values()) {
        let changed = false;
        for (let i = 0; i < 4; i++) {
          if (normKey(tbl.seats[i]) === normKey(info.username)) {
            tbl.seats[i] = '';
            changed = true;
          }
        }
        if (changed) persistTableToNeon(tbl);
      }
      onlineSockets.delete(socket.id);
    }
    emitLobbyState('genel-salon');
  });
});

app.get('*', (_req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

(async () => {
  await initNeonDatabase();
  await hydrateFromNeon();
  server.listen(PORT, () => {
    console.log(`[Okey & 101 Platform] Sunucu çalışıyor: http://localhost:${PORT}`);
  });
})();
