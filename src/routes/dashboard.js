const express = require('express');
const pool = require('../config/db');
const { requireAuth } = require('../middleware/auth');

const router = express.Router();

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const user = req.session.user;
    const params = [];
    let personalFilter = '';
    if (user.role === 'student') {
      params.push(user.id);
      personalFilter = 'WHERE student_id = $1';
    }

    const totals = await pool.query(
      `SELECT COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE status = 'submitted')::int AS submitted,
        COUNT(*) FILTER (WHERE status IN ('verification_in_progress', 'documents_required'))::int AS in_review,
        COUNT(*) FILTER (WHERE status = 'verified')::int AS verified,
        COUNT(*) FILTER (WHERE status = 'approved')::int AS approved,
        COUNT(*) FILTER (WHERE status = 'payment_processing')::int AS processing,
        COUNT(*) FILTER (WHERE status = 'disbursed')::int AS disbursed,
        COUNT(*) FILTER (WHERE status = 'rejected')::int AS rejected
       FROM scholarship_applications ${personalFilter}`,
      params
    );

    let queueWhere = personalFilter;
    if (user.role === 'verifier') queueWhere = "WHERE status IN ('submitted', 'verification_in_progress', 'documents_required')";
    if (user.role === 'approver') queueWhere = "WHERE status = 'verified'";
    if (user.role === 'finance') queueWhere = "WHERE status IN ('approved', 'payment_processing')";
    const queue = await pool.query(`SELECT COUNT(*)::int AS queue_total FROM scholarship_applications ${queueWhere}`, params);

    let recentWhere = personalFilter.replaceAll('student_id', 'a.student_id');
    if (user.role === 'verifier') recentWhere = "WHERE a.status IN ('submitted', 'verification_in_progress', 'documents_required')";
    if (user.role === 'approver') recentWhere = "WHERE a.status = 'verified'";
    if (user.role === 'finance') recentWhere = "WHERE a.status IN ('approved', 'payment_processing')";
    const recent = await pool.query(
      `SELECT a.id, a.scholarship_name, a.academic_year, a.requested_amount, a.status,
              a.updated_at, u.full_name AS student_name
       FROM scholarship_applications a
       JOIN users u ON u.id = a.student_id
       ${recentWhere}
       ORDER BY a.updated_at DESC LIMIT 6`,
      params
    );

    res.json({ summary: { ...totals.rows[0], queue_total: queue.rows[0].queue_total }, recent: recent.rows });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
