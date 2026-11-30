const express = require('express');
const bcrypt = require('bcryptjs');
const { z } = require('zod');
const pool = require('../config/db');
const { requireAuth, csrfToken } = require('../middleware/auth');

const router = express.Router();
const registerSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(190),
  password: z.string().min(2).max(10)
});
const loginSchema = z.object({
  email: z.string().trim().email().max(190),
  password: z.string().min(1).max(100)
});

function publicUser(row) {
  return { id: Number(row.id), fullName: row.full_name, email: row.email, role: row.role };
}

router.get('/csrf', csrfToken);

router.post('/register', async (req, res, next) => {
  try {
    const parsed = registerSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a valid name, email and password (at least 10 characters).' });

    const { fullName, email, password } = parsed.data;
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      `INSERT INTO users (full_name, email, password_hash, role)
       VALUES ($1, LOWER($2), $3, 'student')
       RETURNING id, full_name, email, role`,
      [fullName, email, passwordHash]
    );

    await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
    req.session.user = publicUser(result.rows[0]);
    req.session.csrfToken = require('node:crypto').randomBytes(32).toString('hex');
    res.status(201).json({ user: req.session.user, csrfToken: req.session.csrfToken });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'An account with this email already exists.' });
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const parsed = loginSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Enter a valid email and password.' });

    const { email, password } = parsed.data;
    const result = await pool.query(
      'SELECT id, full_name, email, password_hash, role, is_active FROM users WHERE email = LOWER($1)',
      [email]
    );
    const user = result.rows[0];
    const validPassword = user ? await bcrypt.compare(password, user.password_hash) : false;
    if (!user || !validPassword || !user.is_active) {
      return res.status(401).json({ error: 'Email or password is incorrect.' });
    }

    await new Promise((resolve, reject) => req.session.regenerate((error) => error ? reject(error) : resolve()));
    req.session.user = publicUser(user);
    req.session.csrfToken = require('node:crypto').randomBytes(32).toString('hex');
    res.json({ user: req.session.user, csrfToken: req.session.csrfToken });
  } catch (error) {
    next(error);
  }
});

router.get('/me', requireAuth, (req, res) => res.json({ user: req.session.user }));

router.post('/logout', requireAuth, (req, res, next) => {
  req.session.destroy((error) => {
    if (error) return next(error);
    res.clearCookie('scholarship.sid');
    res.json({ message: 'Signed out successfully.' });
  });
});

module.exports = router;
