/**
 * Profile accounts with roles.
 * Passwords are hashed with scrypt + per-user salt (Node crypto, no deps).
 * Sessions are opaque random tokens stored server-side.
 * NOTE: beyond the original Round 2 plan ("multi-user accounts: not building"),
 * added at the team's request; disclosed in README.
 */
const crypto = require('crypto');

const ROLES = ['freelancer', 'developer', 'agency', 'small_team', 'client_owner', 'general'];
const ROLE_LABELS = {
  freelancer: 'Freelancer',
  developer: 'Developer',
  agency: 'Agency',
  small_team: 'Small Team',
  client_owner: 'Client / Business Owner',
  general: 'General',
};

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const candidate = crypto.scryptSync(password, salt, 64);
  const expected = Buffer.from(hash, 'hex');
  return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
}

function newToken() {
  return crypto.randomBytes(32).toString('hex');
}

function publicUser(u) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, roleLabel: ROLE_LABELS[u.role] || u.role, createdAt: u.createdAt };
}

function validateRegistration({ name, email, password, role }) {
  if (!name || !String(name).trim()) return 'Please enter your name.';
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email).trim())) return 'Please enter a valid email address.';
  if (!password || String(password).length < 6) return 'Password must be at least 6 characters.';
  if (String(password).length > 200) return 'Password is too long (maximum 200 characters).';
  if (!ROLES.includes(role)) return 'Please choose your role.';
  return null;
}

const DUMMY_HASH = hashPassword(crypto.randomBytes(24).toString('hex'));
module.exports = { ROLES, ROLE_LABELS, hashPassword, verifyPassword, newToken, publicUser, validateRegistration, DUMMY_HASH };
