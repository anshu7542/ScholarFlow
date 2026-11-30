# ScholarFlow — Scholarship Management Portal

A full-stack web application for digitising scholarship application intake, document collection, verification, approval and fund disbursement. It replaces repeated paper hand-offs with a shared application record, role-based workflow, protected document storage and live status updates.

## Technology

- **Frontend:** HTML5, CSS3 and vanilla JavaScript
- **Backend:** Node.js and Express
- **Database:** PostgreSQL
- **Live updates:** Socket.IO
- **Authentication:** Session-based login, bcrypt password hashing and PostgreSQL session storage
- **Security controls:** Helmet security headers, CSRF tokens, role-based authorisation, login/register rate limiting, parameterised SQL queries, private uploads and file-signature checks

## Roles and workflow

| Role | Main permissions |
|---|---|
| Student | Register, create a draft, upload supporting documents, submit and resubmit after a document request, track status and activity |
| Verifier | View the verification queue, start verification, mark an application verified, request more documents or reject with a reason |
| Approver | Review verified applications and approve or reject with a reason |
| Finance | Start payment processing and record a disbursement amount, date and transaction reference |
| Administrator | View the overall application register and monitor activity; cannot bypass the designated approval roles |

Typical workflow:

1. A student creates an application draft and uploads identity proof, income certificate, latest marksheet and bank proof.
2. The student submits the application. The verifier starts the review and either verifies it, requests more information or rejects it.
3. A student can upload further files and resubmit when information is requested.
4. Verified applications move to the approver for an approval decision.
5. Approved applications move to finance for payment processing and disbursement recording.
6. Each workflow transition is written to the application activity history. Socket.IO sends a live status event to the student and staff role channels.

## Requirements

- Node.js 20 or newer
- PostgreSQL 13 or newer
- npm

## Important: open the application through Node.js

Do **not** double-click `public/index.html`, use the VS Code Live Server extension, or serve the `public` folder with Python's HTTP server. Those options display the frontend but do not provide the `/api` routes, PostgreSQL sessions or Socket.IO service. This causes registration to fail even though the page and CSS appear correctly.

The correct address is `http://localhost:3000` after starting the Node.js server with `npm run dev`. The app now displays a specific setup message when it detects that it is being served without its backend.

## Local setup

1. Create a PostgreSQL database:

   ```sql
   CREATE DATABASE scholarship_portal;
   ```

2. Open a terminal in this project folder and install dependencies:

   ```bash
   npm install
   ```

3. Copy the environment template and edit the connection details:

   ```bash
   cp .env.example .env
   ```

   Set `DATABASE_URL` to your PostgreSQL connection string and replace `SESSION_SECRET` with a random string of at least 32 characters.

4. Create the database tables:

   ```bash
   npm run db:migrate
   ```

5. Optional: create demo logins for all five roles:

   ```bash
   npm run db:seed
   ```

6. Start the application:

   ```bash
   npm run dev
   ```

7. Open **http://localhost:3000**.

The app serves the frontend and API from the same origin, so no separate frontend server or permissive CORS configuration is needed.

## Demo accounts

These are local demonstration accounts created by `npm run db:seed`:

| Role | Email | Password |
|---|---|---|
| Student | `student@demo.com` | `Student@123` |
| Verifier | `verifier@demo.com` | `Verifier@123` |
| Approver | `approver@demo.com` | `Approver@123` |
| Finance | `finance@demo.com` | `Finance@123` |
| Administrator | `admin@demo.com` | `Admin@123` |

A newly registered account always receives the **student** role. Staff accounts should be provisioned by an administrator through a controlled process or directly in the database. Do not use the demo passwords outside a local demo.

## Main API routes

All state-changing requests require the `X-CSRF-Token` header. The browser client obtains the token from `GET /api/auth/csrf` and includes it automatically.

| Method | Route | Purpose |
|---|---|---|
| GET | `/api/health` | Check app and database health |
| GET | `/api/auth/csrf` | Obtain a CSRF token |
| POST | `/api/auth/register` | Register a student |
| POST | `/api/auth/login` | Sign in |
| GET | `/api/auth/me` | Get the signed-in user |
| POST | `/api/auth/logout` | Sign out |
| GET | `/api/dashboard` | Role-aware dashboard metrics and recent applications |
| GET | `/api/applications` | List applications visible to the signed-in role |
| POST | `/api/applications` | Create a student draft |
| GET | `/api/applications/:id` | Get an application, documents and activity history |
| PUT | `/api/applications/:id` | Update an editable student draft / document-requested application |
| POST | `/api/applications/:id/documents` | Upload a supporting document (`multipart/form-data`) |
| GET | `/api/applications/documents/:documentId/download` | Authorised document download |
| POST | `/api/applications/:id/actions` | Perform a role-authorised workflow action |

## Database tables

- `users` — user identities, password hashes and roles
- `scholarship_applications` — application and eligibility information
- `application_documents` — private document metadata and storage names
- `application_reviews` — workflow history, comments and disbursement references
- `user_sessions` — created by the PostgreSQL session store

The uploaded files themselves are stored in the local `uploads/` directory and are never served as a public static folder. Downloading a file goes through an authenticated API route.

## Security and production notes

This project is a functional academic/demo foundation, not a completed institutional deployment. Before handling real student records:

- Deploy behind HTTPS and set `NODE_ENV=production`; session cookies will then use the `Secure` flag. Set `TRUST_PROXY=true` only when the app is behind a correctly configured trusted reverse proxy.
- Use a unique high-entropy `SESSION_SECRET`, rotate demo credentials, restrict database access and enable encrypted backups.
- Provision staff roles through a controlled process and add institution-specific approval rules, eligibility checks and audit retention requirements.
- Add malware scanning for uploaded files and consider private object storage instead of local disk for multiple app servers. The current implementation checks extension, MIME type and common file signatures, but it does not scan for malware.
- Configure a shared rate-limit store such as Redis for multi-instance deployments. The included rate limiter uses its default in-process store.
- Add email/SMS delivery, password reset, multi-factor authentication, formal retention/deletion rules and accessibility testing before production use.
- Review local privacy, scholarship and financial-record requirements before storing real applicant data.

## Notes

- The application uses INR for currency display; adjust formatting and eligibility fields to suit the institution.
- The four base document categories are enforced at submission. An additional `other` category is available for supplementary files.
- Socket.IO events carry only the application ID, status and a generic update message, not applicant documents or sensitive form fields.
