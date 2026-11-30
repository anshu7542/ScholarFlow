require('dotenv').config();
const bcrypt = require('bcryptjs');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const demoUsers = [
  ['Aarav Student', 'student@demo.com', 'Student@123', 'student'],
  ['Mira Verifier', 'verifier@demo.com', 'Verifier@123', 'verifier'],
  ['Kabir Approver', 'approver@demo.com', 'Approver@123', 'approver'],
  ['Anaya Finance', 'finance@demo.com', 'Finance@123', 'finance'],
  ['Portal Administrator', 'admin@demo.com', 'Admin@123', 'admin']
];

(async () => {
  try {
    for (const [fullName, email, password, role] of demoUsers) {
      const passwordHash = await bcrypt.hash(password, 12);
      await pool.query(
        `INSERT INTO users (full_name, email, password_hash, role)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email) DO UPDATE SET
           full_name = EXCLUDED.full_name,
           password_hash = EXCLUDED.password_hash,
           role = EXCLUDED.role,
           is_active = TRUE`,
        [fullName, email, passwordHash, role]
      );
    }
    console.log('Demo accounts created/updated. Change these passwords before any shared deployment.');
  } catch (error) {
    console.error('Seeding failed:', error.message);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
})();
