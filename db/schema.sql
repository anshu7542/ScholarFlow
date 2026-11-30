CREATE TABLE IF NOT EXISTS users (
    id BIGSERIAL PRIMARY KEY,
    full_name VARCHAR(120) NOT NULL,
    email VARCHAR(190) NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role VARCHAR(20) NOT NULL CHECK (role IN ('student', 'verifier', 'approver', 'finance', 'admin')),
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS scholarship_applications (
    id BIGSERIAL PRIMARY KEY,
    student_id BIGINT NOT NULL REFERENCES users(id),
    scholarship_name VARCHAR(160) NOT NULL,
    academic_year VARCHAR(20) NOT NULL,
    institution VARCHAR(180) NOT NULL,
    course VARCHAR(160) NOT NULL,
    year_of_study VARCHAR(40) NOT NULL,
    annual_income NUMERIC(12, 2) NOT NULL CHECK (annual_income >= 0),
    requested_amount NUMERIC(12, 2) NOT NULL CHECK (requested_amount > 0),
    personal_statement TEXT NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'draft' CHECK (status IN (
        'draft', 'submitted', 'verification_in_progress', 'documents_required',
        'verified', 'rejected', 'approved', 'payment_processing', 'disbursed'
    )),
    submitted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS application_documents (
    id BIGSERIAL PRIMARY KEY,
    application_id BIGINT NOT NULL REFERENCES scholarship_applications(id) ON DELETE CASCADE,
    uploaded_by BIGINT NOT NULL REFERENCES users(id),
    document_type VARCHAR(40) NOT NULL CHECK (document_type IN (
        'identity', 'income_certificate', 'marksheet', 'bank_proof', 'other'
    )),
    original_name VARCHAR(255) NOT NULL,
    stored_name VARCHAR(255) NOT NULL UNIQUE,
    mime_type VARCHAR(100) NOT NULL,
    size_bytes BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS application_reviews (
    id BIGSERIAL PRIMARY KEY,
    application_id BIGINT NOT NULL REFERENCES scholarship_applications(id) ON DELETE CASCADE,
    actor_id BIGINT NOT NULL REFERENCES users(id),
    action VARCHAR(40) NOT NULL,
    from_status VARCHAR(32) NOT NULL,
    to_status VARCHAR(32) NOT NULL,
    comment TEXT,
    amount NUMERIC(12, 2),
    transaction_reference VARCHAR(120),
    disbursed_at DATE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_applications_student ON scholarship_applications(student_id);
CREATE INDEX IF NOT EXISTS idx_applications_status ON scholarship_applications(status);
CREATE INDEX IF NOT EXISTS idx_documents_application ON application_documents(application_id);
CREATE INDEX IF NOT EXISTS idx_reviews_application ON application_reviews(application_id, created_at DESC);
