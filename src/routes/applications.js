const express = require('express');
const multer = require('multer');
const path = require('node:path');
const crypto = require('node:crypto');
const { z } = require('zod');
const pool = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { publishApplicationUpdate } = require('../services/realtime');

const router = express.Router();
const uploadDir = path.join(__dirname, '..', '..', 'uploads');
const allowedMimes = new Set(['application/pdf', 'image/jpeg', 'image/png']);
const allowedExtensions = new Set(['.pdf', '.jpg', '.jpeg', '.png']);
const requiredDocuments = ['identity', 'income_certificate', 'marksheet', 'bank_proof'];

const applicationSchema = z.object({
  scholarshipName: z.string().trim().min(3).max(160),
  academicYear: z.string().trim().min(4).max(20),
  institution: z.string().trim().min(2).max(180),
  course: z.string().trim().min(2).max(160),
  yearOfStudy: z.string().trim().min(1).max(40),
  annualIncome: z.coerce.number().min(0).max(100000000),
  requestedAmount: z.coerce.number().positive().max(100000000),
  personalStatement: z.string().trim().min(20).max(3000)
});

const actionSchema = z.object({
  action: z.enum(['submit', 'resubmit', 'start_verification', 'request_documents', 'verify', 'approve', 'reject', 'mark_payment_processing', 'disburse']),
  comment: z.string().trim().max(2000).optional().default(''),
  amount: z.coerce.number().positive().optional(),
  transactionReference: z.string().trim().max(120).optional(),
  disbursedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()
});

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadDir,
    filename: (req, file, callback) => callback(null, `${crypto.randomUUID()}${path.extname(file.originalname).toLowerCase()}`)
  }),
  limits: { fileSize: 5 * 1024 * 1024, files: 1 },
  fileFilter: (req, file, callback) => {
    const extension = path.extname(file.originalname).toLowerCase();
    if (!allowedMimes.has(file.mimetype) || !allowedExtensions.has(extension)) {
      const error = new Error('UNSUPPORTED_FILE_TYPE');
      return callback(error);
    }
    callback(null, true);
  }
});

async function getApplication(id) {
  const result = await pool.query(
    `SELECT a.*, u.full_name AS student_name, u.email AS student_email
     FROM scholarship_applications a JOIN users u ON u.id = a.student_id
     WHERE a.id = $1`, [id]
  );
  return result.rows[0];
}

function canView(user, application) {
  return user.role !== 'student' || Number(application.student_id) === Number(user.id);
}

async function requireApplication(req, res, next) {
  try {
    const application = await getApplication(req.params.id);
    if (!application) return res.status(404).json({ error: 'Application not found.' });
    if (!canView(req.session.user, application)) return res.status(403).json({ error: 'You cannot access this application.' });
    req.application = application;
    next();
  } catch (error) {
    next(error);
  }
}

async function requireStudentCanEdit(req, res, next) {
  try {
    const application = await getApplication(req.params.id);
    if (!application) return res.status(404).json({ error: 'Application not found.' });
    const user = req.session.user;
    if (user.role !== 'student' || Number(application.student_id) !== Number(user.id)) {
      return res.status(403).json({ error: 'Only the student who owns this application can change it.' });
    }
    if (!['draft', 'documents_required'].includes(application.status)) {
      return res.status(409).json({ error: 'This application can no longer be edited.' });
    }
    req.application = application;
    next();
  } catch (error) {
    next(error);
  }
}

async function assertRequiredDocuments(applicationId) {
  const result = await pool.query(
    'SELECT DISTINCT document_type FROM application_documents WHERE application_id = $1',
    [applicationId]
  );
  const present = new Set(result.rows.map((row) => row.document_type));
  return requiredDocuments.filter((type) => !present.has(type));
}

router.get('/', requireAuth, async (req, res, next) => {
  try {
    const user = req.session.user;
    const conditions = [];
    const params = [];
    if (user.role === 'student') {
      params.push(user.id);
      conditions.push(`a.student_id = $${params.length}`);
    } else if (user.role === 'verifier') {
      conditions.push("a.status IN ('submitted', 'verification_in_progress', 'documents_required')");
    } else if (user.role === 'approver') {
      conditions.push("a.status = 'verified'");
    } else if (user.role === 'finance') {
      conditions.push("a.status IN ('approved', 'payment_processing')");
    }

    if (req.query.status) {
      const allowedStatuses = ['draft', 'submitted', 'verification_in_progress', 'documents_required', 'verified', 'rejected', 'approved', 'payment_processing', 'disbursed'];
      if (!allowedStatuses.includes(req.query.status)) return res.status(400).json({ error: 'Invalid status filter.' });
      params.push(req.query.status);
      conditions.push(`a.status = $${params.length}`);
    }
    if (req.query.search) {
      const search = String(req.query.search).trim().slice(0, 80);
      params.push(`%${search}%`);
      conditions.push(`(a.scholarship_name ILIKE $${params.length} OR u.full_name ILIKE $${params.length} OR a.institution ILIKE $${params.length})`);
    }

    const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';
    const result = await pool.query(
      `SELECT a.id, a.scholarship_name, a.academic_year, a.institution,
              a.requested_amount, a.status, a.updated_at, u.full_name AS student_name
       FROM scholarship_applications a JOIN users u ON u.id = a.student_id
       ${where} ORDER BY a.updated_at DESC LIMIT 100`, params
    );
    res.json({ applications: result.rows });
  } catch (error) {
    next(error);
  }
});

router.post('/', requireAuth, requireRole('student'), async (req, res, next) => {
  try {
    const parsed = applicationSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please complete all application fields correctly.' });
    const d = parsed.data;
    const result = await pool.query(
      `INSERT INTO scholarship_applications
       (student_id, scholarship_name, academic_year, institution, course, year_of_study, annual_income, requested_amount, personal_statement)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING *`,
      [req.session.user.id, d.scholarshipName, d.academicYear, d.institution, d.course, d.yearOfStudy, d.annualIncome, d.requestedAmount, d.personalStatement]
    );
    res.status(201).json({ application: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.put('/:id', requireAuth, requireStudentCanEdit, async (req, res, next) => {
  try {
    const parsed = applicationSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Please complete all application fields correctly.' });
    const d = parsed.data;
    const result = await pool.query(
      `UPDATE scholarship_applications SET scholarship_name=$1, academic_year=$2, institution=$3,
       course=$4, year_of_study=$5, annual_income=$6, requested_amount=$7, personal_statement=$8,
       updated_at=NOW() WHERE id=$9 RETURNING *`,
      [d.scholarshipName, d.academicYear, d.institution, d.course, d.yearOfStudy, d.annualIncome, d.requestedAmount, d.personalStatement, req.application.id]
    );
    res.json({ application: result.rows[0] });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/documents', requireAuth, requireStudentCanEdit, upload.single('document'), async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'Choose a document to upload.' });
    const fs = require('node:fs/promises');
    const handle = await fs.open(req.file.path, 'r');
    const signature = Buffer.alloc(8);
    await handle.read(signature, 0, 8, 0);
    await handle.close();
    const validSignature = (req.file.mimetype === 'application/pdf' && signature.subarray(0, 5).toString() === '%PDF-')
      || (req.file.mimetype === 'image/jpeg' && signature[0] === 0xff && signature[1] === 0xd8 && signature[2] === 0xff)
      || (req.file.mimetype === 'image/png' && signature.subarray(0, 8).equals(Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a])));
    if (!validSignature) {
      await fs.unlink(req.file.path).catch(() => {});
      return res.status(415).json({ error: 'The uploaded file content does not match its file type.' });
    }
    const documentType = String(req.body.documentType || 'other');
    if (!['identity', 'income_certificate', 'marksheet', 'bank_proof', 'other'].includes(documentType)) {
      require('node:fs').unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Select a valid document category.' });
    }
    const inserted = await pool.query(
      `INSERT INTO application_documents
       (application_id, uploaded_by, document_type, original_name, stored_name, mime_type, size_bytes)
       VALUES ($1,$2,$3,$4,$5,$6,$7)
       RETURNING id, document_type, original_name, mime_type, size_bytes, created_at`,
      [req.application.id, req.session.user.id, documentType, path.basename(req.file.originalname).slice(0, 255), req.file.filename, req.file.mimetype, req.file.size]
    );
    await pool.query('UPDATE scholarship_applications SET updated_at=NOW() WHERE id=$1', [req.application.id]);
    res.status(201).json({ document: inserted.rows[0] });
  } catch (error) {
    if (req.file) require('node:fs').unlink(req.file.path, () => {});
    next(error);
  }
});

router.get('/:id', requireAuth, requireApplication, async (req, res, next) => {
  try {
    const [documents, timeline] = await Promise.all([
      pool.query(
        `SELECT id, document_type, original_name, mime_type, size_bytes, created_at
         FROM application_documents WHERE application_id=$1 ORDER BY created_at DESC`, [req.application.id]
      ),
      pool.query(
        `SELECT r.id, r.action, r.from_status, r.to_status, r.comment, r.amount,
                r.transaction_reference, r.disbursed_at, r.created_at, u.full_name AS actor_name, u.role AS actor_role
         FROM application_reviews r JOIN users u ON u.id=r.actor_id
         WHERE r.application_id=$1 ORDER BY r.created_at DESC`, [req.application.id]
      )
    ]);
    res.json({ application: req.application, documents: documents.rows, timeline: timeline.rows });
  } catch (error) {
    next(error);
  }
});

router.get('/documents/:documentId/download', requireAuth, async (req, res, next) => {
  try {
    const result = await pool.query(
      `SELECT d.*, a.student_id FROM application_documents d
       JOIN scholarship_applications a ON a.id=d.application_id WHERE d.id=$1`,
      [req.params.documentId]
    );
    const document = result.rows[0];
    if (!document) return res.status(404).json({ error: 'Document not found.' });
    if (req.session.user.role === 'student' && Number(document.student_id) !== Number(req.session.user.id)) {
      return res.status(403).json({ error: 'You cannot access this document.' });
    }
    const filePath = path.join(uploadDir, path.basename(document.stored_name));
    res.download(filePath, path.basename(document.original_name), (error) => {
      if (error && !res.headersSent) next(error);
    });
  } catch (error) {
    next(error);
  }
});

router.post('/:id/actions', requireAuth, requireApplication, async (req, res, next) => {
  let client;
  try {
    client = await pool.connect();
    const parsed = actionSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid workflow action.' });
    const { action, comment, amount, transactionReference, disbursedAt } = parsed.data;
    const user = req.session.user;
    const app = req.application;
    const current = app.status;
    let nextStatus;
    let message;

    if (user.role === 'student' && Number(app.student_id) === Number(user.id)) {
      if (action === 'submit' && current === 'draft') nextStatus = 'submitted';
      else if (action === 'resubmit' && current === 'documents_required') nextStatus = 'submitted';
      else return res.status(403).json({ error: 'This action is not available to students at the current stage.' });
      const missing = await assertRequiredDocuments(app.id);
      if (missing.length) return res.status(400).json({ error: `Upload the required documents first: ${missing.join(', ').replaceAll('_', ' ')}.` });
      message = 'Application submitted for verification.';
    } else if (user.role === 'verifier') {
      if (action === 'start_verification' && current === 'submitted') {
        nextStatus = 'verification_in_progress'; message = 'Verification has started.';
      } else if (action === 'request_documents' && ['submitted', 'verification_in_progress'].includes(current)) {
        if (!comment) return res.status(400).json({ error: 'Add a note explaining which documents or details are required.' });
        nextStatus = 'documents_required'; message = 'Additional information has been requested.';
      } else if (action === 'verify' && ['submitted', 'verification_in_progress'].includes(current)) {
        nextStatus = 'verified'; message = 'Application verification completed.';
      } else if (action === 'reject' && ['submitted', 'verification_in_progress'].includes(current)) {
        if (!comment) return res.status(400).json({ error: 'A reason is required when rejecting an application.' });
        nextStatus = 'rejected'; message = 'Application was rejected during verification.';
      } else return res.status(403).json({ error: 'This action is not available to verifiers at the current stage.' });
    } else if (user.role === 'approver') {
      if (current !== 'verified') return res.status(403).json({ error: 'Only verified applications can be decided.' });
      if (action === 'approve') { nextStatus = 'approved'; message = 'Scholarship application approved.'; }
      else if (action === 'reject') {
        if (!comment) return res.status(400).json({ error: 'A reason is required when rejecting an application.' });
        nextStatus = 'rejected'; message = 'Application was not approved.';
      } else return res.status(403).json({ error: 'This action is not available to approvers.' });
    } else if (user.role === 'finance') {
      if (action === 'mark_payment_processing' && current === 'approved') {
        nextStatus = 'payment_processing'; message = 'Payment processing has started.';
      } else if (action === 'disburse' && ['approved', 'payment_processing'].includes(current)) {
        if (!amount || !transactionReference || !disbursedAt) {
          return res.status(400).json({ error: 'Enter the amount, transaction reference and payment date.' });
        }
        const paymentDate = new Date(`${disbursedAt}T00:00:00Z`);
        if (Number.isNaN(paymentDate.getTime()) || paymentDate.toISOString().slice(0, 10) !== disbursedAt) {
          return res.status(400).json({ error: 'Enter a valid payment date.' });
        }
        if (paymentDate.getTime() > Date.now() + 24 * 60 * 60 * 1000) {
          return res.status(400).json({ error: 'The payment date cannot be in the future.' });
        }
        if (amount > Number(app.requested_amount)) {
          return res.status(400).json({ error: 'Disbursement cannot exceed the requested amount.' });
        }
        nextStatus = 'disbursed'; message = 'Scholarship funds marked as disbursed.';
      } else return res.status(403).json({ error: 'This action is not available to finance at the current stage.' });
    } else {
      return res.status(403).json({ error: 'Administrators can view records but workflow decisions must be made by the designated role.' });
    }

    await client.query('BEGIN');
    const updated = await client.query(
      'UPDATE scholarship_applications SET status=$1, submitted_at=CASE WHEN $1=\'submitted\' THEN NOW() ELSE submitted_at END, updated_at=NOW() WHERE id=$2 RETURNING *',
      [nextStatus, app.id]
    );
    await client.query(
      `INSERT INTO application_reviews
       (application_id, actor_id, action, from_status, to_status, comment, amount, transaction_reference, disbursed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [app.id, user.id, action, current, nextStatus, comment || null, amount || null, transactionReference || null, disbursedAt || null]
    );
    await client.query('COMMIT');
    publishApplicationUpdate({ applicationId: app.id, studentId: app.student_id, status: nextStatus, message });
    res.json({ application: updated.rows[0], message });
  } catch (error) {
    if (client) await client.query('ROLLBACK').catch(() => {});
    next(error);
  } finally {
    if (client) client.release();
  }
});

module.exports = router;
