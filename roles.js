'use strict';

// Geliştirici ve Webmaster en yüksek yetki seviyesindedir.
const ROLE_HIERARCHY = Object.freeze([
  { key: 'developer',     label: 'Geliştirici / Yazılımcı', level: 100, badge: 'DEV',  color: '#38bdf8' },
  { key: 'webmaster',     label: 'Webmaster',             level: 95,  badge: 'WM',   color: '#facc15' },
  { key: 'site_yetkilisi',label: 'Site Yetkilisi',        level: 80,  badge: 'SY',   color: '#f97316' },
  { key: 'koordinator',   label: 'Koordinatör',           level: 65,  badge: 'KRD',  color: '#a855f7' },
  { key: 'denetmen',      label: 'Denetmen',              level: 50,  badge: 'DNT',  color: '#ec4899' },
  { key: 'op',            label: 'Op',                    level: 35,  badge: 'OP',   color: '#10b981' },
  { key: 'admin',         label: 'Admin',                 level: 25,  badge: 'ADM',  color: '#ef4444' },
  { key: 'gold',          label: 'Gold Üye',              level: 15,  badge: 'GOLD', color: '#eab308' },
  { key: 'uye',           label: 'Üye',                   level: 10,  badge: 'ÜYE',  color: '#94a3b8' },
  { key: 'misafir',       label: 'Misafir',               level: 0,   badge: 'GÜST', color: '#64748b' }
]);

const ROLE_MAP = new Map(ROLE_HIERARCHY.map((r) => [r.key, r]));

function getRoleMeta(roleKey) {
  const k = String(roleKey || 'uye').trim().toLowerCase();
  return ROLE_MAP.get(k) || ROLE_MAP.get('uye');
}

function getRoleLevel(roleKey) {
  return getRoleMeta(roleKey).level;
}

function isAtLeast(roleKey, minRoleKey) {
  return getRoleLevel(roleKey) >= getRoleLevel(minRoleKey);
}

function canManageTarget(actorRoleKey, targetRoleKey) {
  const actorLvl = getRoleLevel(actorRoleKey);
  const targetLvl = getRoleLevel(targetRoleKey);
  // Developer ve Webmaster (seviye >= 95) tüm rolleri yönetebilir; diğer yetkililer yalnızca alt seviyeyi yönetebilir.
  if (actorLvl >= 95) return true;
  return actorLvl >= 25 && actorLvl > targetLvl;
}

module.exports = {
  ROLE_HIERARCHY,
  getRoleMeta,
  getRoleLevel,
  isAtLeast,
  canManageTarget
};
