import { createHash, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import { HttpError, bad, insert, newId, now } from './db.js';

const scrypt = promisify(scryptCb);
export const COOKIE = 'rxtrail_session';
export const DEMO_COOKIE = 'rxtrail_demo';
const DAYS = 30;
const hashToken = (t) => createHash('sha256').update(t).digest('hex');

export async function hashPassword(password) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await scrypt(password, salt, 64)).toString('hex')}`;
}
export async function checkPassword(password, stored) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(Buffer.from(hash, 'hex'), await scrypt(password, Buffer.from(salt, 'hex'), 64));
}
export function checkNewUser({ name, email, password }) {
  name = String(name ?? '').trim(); email = String(email ?? '').trim().toLowerCase(); password = String(password ?? '');
  if (!name) throw bad('Enter a name.');
  if (!/^\S+@\S+\.\S+$/.test(email)) throw bad('Enter a valid email address.');
  if (password.length < 8) throw bad('The password needs at least 8 characters.');
  return { name, email, password };
}
export async function createUser(db, input, role) {
  const u = checkNewUser(input);
  if (await db.get('SELECT 1 x FROM users WHERE email=?', [u.email])) throw new HttpError(409, 'Someone already signs in with that email.');
  const user = { id: newId('usr'), name: u.name, email: u.email, pass_hash: await hashPassword(u.password), role, created_at: now() };
  const { sql, args } = insert('users', user);
  await db.run(sql, args);
  return user;
}

// Slows down password guessing. Kept in memory: it resets when the server restarts.
const attempts = new Map();
function guard(key) {
  const a = attempts.get(key);
  if (a && a.until < Date.now()) attempts.delete(key);
  else if (a && a.count >= 10) throw new HttpError(429, 'Too many wrong passwords. Try again in 15 minutes.');
}
function fail(key) {
  if (attempts.size > 5000) attempts.clear();
  attempts.set(key, { count: (attempts.get(key)?.count ?? 0) + 1, until: Date.now() + 15 * 60e3 });
}

export async function login(db, c, { email, password }, cookie = COOKIE) {
  const key = String(email ?? '').trim().toLowerCase();
  guard(key);
  const user = await db.get('SELECT * FROM users WHERE email=?', [key]);
  if (!user || !(await checkPassword(String(password ?? ''), user.pass_hash))) { fail(key); throw new HttpError(401, 'That email and password don’t match.'); }
  attempts.delete(key);
  await startSession(db, c, user, cookie);
  return user;
}
export async function startSession(db, c, user, cookie = COOKIE) {
  const token = randomBytes(32).toString('hex');
  await db.batch([
    { sql: 'DELETE FROM sessions WHERE expires_at < ?', args: [Date.now()] },
    insert('sessions', { token_hash: hashToken(token), user_id: user.id, expires_at: Date.now() + DAYS * 864e5 }),
  ]);
  const secure = new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
  setCookie(c, cookie, token, { httpOnly: true, sameSite: 'Lax', path: '/', secure, maxAge: DAYS * 86400 });
}
export async function logout(db, c, cookie = COOKIE) {
  const token = getCookie(c, cookie);
  if (token) await db.run('DELETE FROM sessions WHERE token_hash=?', [hashToken(token)]);
  deleteCookie(c, cookie, { path: '/' });
}
export async function currentUser(db, c, cookie = COOKIE) {
  const token = getCookie(c, cookie);
  if (!token) return null;
  return (await db.get(
    'SELECT u.id, u.name, u.email, u.role, s.token_hash FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',
    [hashToken(token), Date.now()])) ?? null;
}
