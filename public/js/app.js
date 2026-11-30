const state = {
  user: null,
  csrfToken: '',
  socket: null,
  page: 'overview',
  detailId: null,
  applications: [],
  authMode: 'login'
};

const $ = (selector, root = document) => root.querySelector(selector);
const pageContent = $('#page-content');

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function initials(name) {
  return String(name || 'ScholarFlow').split(/\s+/).slice(0, 2).map((part) => part[0] || '').join('').toUpperCase();
}

function roleLabel(role) {
  return ({ student: 'Student', verifier: 'Document verifier', approver: 'Approving officer', finance: 'Finance officer', admin: 'Administrator' })[role] || role;
}

function humanize(value) {
  return String(value || '').replaceAll('_', ' ').replace(/\b\w/g, (char) => char.toUpperCase());
}

function statusPill(status) {
  return `<span class="status-pill status-${escapeHtml(status)}">${escapeHtml(humanize(status))}</span>`;
}

function money(value) {
  const number = Number(value || 0);
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(number);
}

function shortDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(value));
}

function showToast(message, type = 'success') {
  const item = document.createElement('div');
  item.className = `toast ${type === 'error' ? 'error' : ''}`;
  item.textContent = message;
  $('#toast-region').appendChild(item);
  window.setTimeout(() => item.remove(), 4200);
}

const backendSetupMessage = 'The ScholarFlow backend is not responding. Start the Node.js server from the project folder with `npm run dev`, then open http://localhost:3000. Do not open index.html directly or use VS Code Live Server.';

async function fetchCsrf() {
  let response;
  try {
    response = await fetch('/api/auth/csrf', { credentials: 'same-origin' });
  } catch (error) {
    throw new Error(backendSetupMessage);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || !contentType.includes('application/json')) {
    throw new Error(backendSetupMessage);
  }

  const data = await response.json();
  if (!data.csrfToken) throw new Error('The security token could not be created. Check the Node.js server and PostgreSQL connection, then refresh this page.');
  state.csrfToken = data.csrfToken;
}

async function api(url, options = {}) {
  const method = (options.method || 'GET').toUpperCase();
  const headers = new Headers(options.headers || {});
  if (!(options.body instanceof FormData) && options.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(method)) {
    if (!state.csrfToken) {
      throw new Error('The security token is missing. Refresh the page from http://localhost:3000 and try again.');
    }
    headers.set('X-CSRF-Token', state.csrfToken);
  }

  let response;
  try {
    response = await fetch(url, { ...options, method, headers, credentials: 'same-origin' });
  } catch (error) {
    throw new Error(backendSetupMessage);
  }

  const contentType = response.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new Error(backendSetupMessage);
  }

  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && state.user && !url.includes('/auth/')) showAuth();
    throw new Error(data?.error || `Request failed with status ${response.status}.`);
  }
  return data;
}

function showAuth() {
  if (state.socket) {
    state.socket.disconnect();
    state.socket = null;
  }
  state.user = null;
  $('#app-shell').hidden = true;
  $('#auth-screen').hidden = false;
  setAuthMode('login');
}

function openApp(user) {
  state.user = user;
  $('#auth-screen').hidden = true;
  $('#app-shell').hidden = false;
  $('#sidebar-user-name').textContent = user.fullName;
  $('#sidebar-user-role').textContent = roleLabel(user.role);
  $('#user-avatar').textContent = initials(user.fullName);
  $('#topbar-avatar').textContent = initials(user.fullName);
  if (state.socket) state.socket.disconnect();
  if (window.io) {
    state.socket = window.io({ withCredentials: true });
    state.socket.on('connect_error', () => {});
    state.socket.on('application:updated', (event) => {
      showToast(event.message || 'An application was updated.');
      refreshCurrentPage();
    });
  }
  navigate('overview');
}

function setAuthMode(mode) {
  state.authMode = mode;
  const isSignup = mode === 'signup';
  $('#name-field').hidden = !isSignup;
  $('#auth-name').required = isSignup;
  $('#auth-password').minLength = isSignup ? 2 : 1;
  $('#auth-password').autocomplete = isSignup ? 'new-password' : 'current-password';
  $('#auth-eyebrow').textContent = isSignup ? 'GET STARTED' : 'WELCOME BACK';
  $('#auth-title').textContent = isSignup ? 'Create your student account' : 'Sign in to your portal';
  $('#auth-subtitle').textContent = isSignup ? 'Set up your account to begin an application.' : 'Continue where you left off.';
  $('#auth-submit').innerHTML = isSignup ? 'Create account <span>→</span>' : 'Sign in <span>→</span>';
  $('#auth-switch').innerHTML = isSignup
    ? 'Already have an account? <button type="button" class="text-button" id="auth-mode-toggle">Sign in</button>'
    : 'New to ScholarFlow? <button type="button" class="text-button" id="auth-mode-toggle">Create a student account</button>';
  $('#auth-mode-toggle').addEventListener('click', () => setAuthMode(isSignup ? 'login' : 'signup'));
}

function navigate(page) {
  state.page = page;
  state.detailId = null;
  $('#sidebar').classList.remove('open');
  $('#breadcrumb-current').textContent = page === 'overview' ? 'Overview' : page === 'applications' ? 'Applications' : 'New application';
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.page === page));
  if (page === 'overview') renderOverview();
  if (page === 'applications') renderApplications();
  if (page === 'new-application') renderNewApplication();
}

async function refreshCurrentPage() {
  if (state.page === 'overview') await renderOverview();
  else if (state.page === 'applications') await renderApplications();
  else if (state.page === 'detail' && state.detailId) await renderDetail(state.detailId);
}

function heading(eyebrow, title, description, action = '') {
  return `<div class="page-heading"><div><span class="eyebrow">${escapeHtml(eyebrow)}</span><h1>${escapeHtml(title)}</h1><p>${escapeHtml(description)}</p></div>${action ? `<div class="heading-actions">${action}</div>` : ''}</div>`;
}

function statCard(label, value, foot, icon) {
  return `<div class="stat-card"><div class="stat-top"><span>${escapeHtml(label)}</span><span class="stat-icon">${icon}</span></div><div class="stat-value">${Number(value || 0).toLocaleString('en-IN')}</div><div class="stat-foot">${escapeHtml(foot)}</div></div>`;
}

function recentTable(rows) {
  if (!rows.length) {
    return `<div class="empty-state"><span class="empty-state-icon">▤</span><strong>No applications yet</strong><p>When an application is created, it will appear here.</p></div>`;
  }
  const isStudent = state.user.role === 'student';
  return `<div class="table-scroll"><table><thead><tr><th>Scholarship</th>${isStudent ? '' : '<th>Applicant</th>'}<th>Requested</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>${rows.map((row) => `
    <tr><td><strong>${escapeHtml(row.scholarship_name)}</strong><span class="table-sub">${escapeHtml(row.academic_year)} · #${row.id}</span></td>
    ${isStudent ? '' : `<td>${escapeHtml(row.student_name || '—')}</td>`}
    <td>${money(row.requested_amount)}</td><td>${statusPill(row.status)}</td><td>${shortDate(row.updated_at)}</td>
    <td><button class="table-action" data-open-id="${row.id}">View →</button></td></tr>`).join('')}</tbody></table></div>`;
}

async function renderOverview() {
  pageContent.innerHTML = '<div class="loading-state"><span class="spinner"></span></div>';
  try {
    const data = await api('/api/dashboard');
    const s = data.summary;
    const role = state.user.role;
    let title = 'Good to see you';
    let description = 'Here is what is happening in your scholarship workspace.';
    let cards;
    if (role === 'student') {
      title = `Welcome back, ${state.user.fullName.split(' ')[0]}`;
      description = 'Keep your scholarship applications moving, all from one place.';
      cards = [
        statCard('My applications', s.total, 'Applications created', '▤'),
        statCard('In review', s.in_review + s.submitted, 'Awaiting verification', '◷'),
        statCard('Approved', s.approved, 'Ready for payment', '✓'),
        statCard('Disbursed', s.disbursed, 'Payments completed', '₹')
      ].join('');
    } else if (role === 'verifier') {
      title = 'Verification workspace';
      description = 'Review submitted applications and confirm supporting documents.';
      cards = [statCard('Queue', s.queue_total, 'Applications in your queue', '▤'), statCard('Submitted', s.submitted, 'Awaiting first review', '◷'), statCard('In progress', s.in_review, 'Verification underway', '⌕'), statCard('Verified', s.verified, 'Passed to approval', '✓')].join('');
    } else if (role === 'approver') {
      title = 'Approval workspace';
      description = 'Make informed scholarship decisions on verified applications.';
      cards = [statCard('Awaiting decision', s.queue_total, 'Verified applications', '▤'), statCard('Approved', s.approved, 'Approved by your office', '✓'), statCard('Rejected', s.rejected, 'Decision recorded', '×'), statCard('Total in view', s.total, 'Assigned to your queue', '◫')].join('');
    } else if (role === 'finance') {
      title = 'Disbursement workspace';
      description = 'Track approved awards and record completed payments.';
      cards = [statCard('Payment queue', s.queue_total, 'Ready for finance action', '▤'), statCard('Approved', s.approved, 'Ready to process', '✓'), statCard('Processing', s.processing, 'Payment underway', '◷'), statCard('Disbursed', s.disbursed, 'Completed payments', '₹')].join('');
    } else {
      title = 'Scholarship operations';
      description = 'Monitor the complete scholarship application lifecycle.';
      cards = [statCard('All applications', s.total, 'Across the portal', '▤'), statCard('Submitted', s.submitted, 'Awaiting verification', '◷'), statCard('Approved', s.approved, 'Awards approved', '✓'), statCard('Disbursed', s.disbursed, 'Payments completed', '₹')].join('');
    }
    const action = role === 'student' ? '<button class="button button-primary" id="new-application-button">＋ New application</button>' : '<button class="button button-secondary" id="view-queue-button">View queue →</button>';
    pageContent.innerHTML = `${heading('YOUR WORKSPACE', title, description, action)}
      <div class="stat-grid">${cards}</div>
      <div class="dashboard-grid">
        <section class="panel"><div class="panel-header"><div><h3>${role === 'student' ? 'Recent applications' : 'Recently updated applications'}</h3><p>${role === 'student' ? 'A quick view of your latest submissions.' : 'Latest activity in your assigned workflow.'}</p></div><button class="link-button" id="all-applications-link">View all →</button></div><div class="panel-body">${recentTable(data.recent || [])}</div></section>
        <section class="panel"><div class="panel-header"><div><h3>How the process works</h3><p>Every step is tracked in the portal.</p></div></div><div class="panel-body"><div class="process-list">
          <div class="process-row"><span class="process-number">01</span><div><strong>Application submitted</strong><p>Students complete their details and upload supporting documents.</p></div></div>
          <div class="process-row"><span class="process-number">02</span><div><strong>Document verification</strong><p>The verification team checks eligibility and supporting records.</p></div></div>
          <div class="process-row"><span class="process-number">03</span><div><strong>Approval decision</strong><p>Authorised officers approve or decline verified applications.</p></div></div>
          <div class="process-row"><span class="process-number">04</span><div><strong>Funds disbursed</strong><p>Finance records the transaction and payment date.</p></div></div>
        </div></div></section>
      </div>`;
    $('#new-application-button')?.addEventListener('click', () => navigate('new-application'));
    $('#view-queue-button')?.addEventListener('click', () => navigate('applications'));
    $('#all-applications-link')?.addEventListener('click', () => navigate('applications'));
    bindOpenButtons();
  } catch (error) {
    pageContent.innerHTML = `<div class="empty-state"><strong>Could not load the dashboard</strong><p>${escapeHtml(error.message)}</p></div>`;
  }
}

async function renderApplications() {
  pageContent.innerHTML = '<div class="loading-state"><span class="spinner"></span></div>';
  try {
    const data = await api('/api/applications');
    state.applications = data.applications || [];
    const isStudent = state.user.role === 'student';
    const title = isStudent ? 'My applications' : state.user.role === 'admin' ? 'All applications' : `${roleLabel(state.user.role)} queue`;
    const description = isStudent ? 'Manage your submissions, documents and application status.' : 'Open an application to review its documents and take the next workflow action.';
    const action = isStudent ? '<button class="button button-primary" id="new-application-button">＋ New application</button>' : '';
    pageContent.innerHTML = `${heading('APPLICATION REGISTER', title, description, action)}
      <section class="table-panel"><div class="table-toolbar"><div class="table-toolbar-left"><span class="table-toolbar-title">${state.applications.length} record${state.applications.length === 1 ? '' : 's'}</span><span class="status-pill">Live register</span></div><label class="search-box"><span>⌕</span><input id="application-search" type="search" placeholder="Search scholarship or applicant" /></label></div><div id="application-table-body">${applicationTable(state.applications)}</div></section>`;
    $('#new-application-button')?.addEventListener('click', () => navigate('new-application'));
    $('#application-search').addEventListener('input', (event) => {
      const query = event.target.value.toLowerCase().trim();
      const filtered = state.applications.filter((app) => [app.scholarship_name, app.student_name, app.institution, String(app.id)].join(' ').toLowerCase().includes(query));
      $('#application-table-body').innerHTML = applicationTable(filtered);
      bindOpenButtons();
    });
    bindOpenButtons();
  } catch (error) {
    pageContent.innerHTML = `<div class="empty-state"><strong>Could not load applications</strong><p>${escapeHtml(error.message)}</p></div>`;
  }
}

function applicationTable(rows) {
  if (!rows.length) return '<div class="empty-state"><span class="empty-state-icon">▤</span><strong>No matching applications</strong><p>Try another search or check back when a new application is available.</p></div>';
  const isStudent = state.user.role === 'student';
  return `<div class="table-scroll"><table><thead><tr><th>Application</th>${isStudent ? '' : '<th>Student</th>'}<th>Institution</th><th>Amount</th><th>Status</th><th>Last updated</th><th></th></tr></thead><tbody>${rows.map((app) => `<tr>
    <td><strong>${escapeHtml(app.scholarship_name)}</strong><span class="table-sub">${escapeHtml(app.academic_year)} · #${app.id}</span></td>
    ${isStudent ? '' : `<td>${escapeHtml(app.student_name || '—')}</td>`}
    <td>${escapeHtml(app.institution)}</td><td>${money(app.requested_amount)}</td><td>${statusPill(app.status)}</td><td>${shortDate(app.updated_at)}</td>
    <td><button class="table-action" data-open-id="${app.id}">Open →</button></td></tr>`).join('')}</tbody></table></div>`;
}

function bindOpenButtons() {
  document.querySelectorAll('[data-open-id]').forEach((button) => {
    button.addEventListener('click', () => renderDetail(button.dataset.openId));
  });
}

function renderNewApplication() {
  $('#breadcrumb-current').textContent = 'New application';
  pageContent.innerHTML = `${heading('NEW SUBMISSION', 'Start an application', 'Enter your scholarship and academic details. You can upload documents next.')}<section class="form-panel">
    <div class="form-panel-header"><h3>Application details</h3><p>Fields marked below are required to create your draft.</p></div>
    <form id="application-form" class="application-form">
      <div class="form-note">Your information is saved securely. After creating the draft, upload the four required documents before submitting it for verification.</div>
      <div class="form-grid">
        <div class="field"><label for="scholarship-name">Scholarship name</label><input id="scholarship-name" name="scholarshipName" required maxlength="160" placeholder="e.g. Merit-cum-Means Scholarship" /></div>
        <div class="field"><label for="academic-year">Academic year</label><input id="academic-year" name="academicYear" required maxlength="20" placeholder="2026–27" /></div>
        <div class="field"><label for="institution">Institution / college</label><input id="institution" name="institution" required maxlength="180" placeholder="Name of your institution" /></div>
        <div class="field"><label for="course">Course / programme</label><input id="course" name="course" required maxlength="160" placeholder="e.g. B.Tech Computer Science" /></div>
        <div class="field"><label for="year-of-study">Year of study</label><select id="year-of-study" name="yearOfStudy" required><option value="">Select year</option><option>1st year</option><option>2nd year</option><option>3rd year</option><option>4th year</option><option>5th year</option><option>Postgraduate</option><option>Other</option></select></div>
        <div class="field"><label for="annual-income">Family annual income (₹)</label><input id="annual-income" name="annualIncome" type="number" min="0" step="1" required placeholder="e.g. 250000" /></div>
        <div class="field"><label for="requested-amount">Scholarship amount requested (₹)</label><input id="requested-amount" name="requestedAmount" type="number" min="1" step="1" required placeholder="e.g. 50000" /></div>
        <div class="field full"><label for="personal-statement">Why are you applying?</label><textarea id="personal-statement" name="personalStatement" minlength="20" maxlength="3000" required placeholder="Briefly explain your educational goals, financial need and how this scholarship will support you."></textarea><span class="field-hint">20–3,000 characters.</span></div>
      </div>
      <div class="form-actions"><button type="button" class="button button-secondary" id="cancel-new-application">Cancel</button><button type="submit" class="button button-primary">Create draft <span>→</span></button></div>
    </form></section>`;
  $('#cancel-new-application').addEventListener('click', () => navigate('applications'));
  $('#application-form').addEventListener('submit', createApplication);
}

async function createApplication(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  try {
    const payload = Object.fromEntries(new FormData(form).entries());
    payload.annualIncome = Number(payload.annualIncome);
    payload.requestedAmount = Number(payload.requestedAmount);
    const data = await api('/api/applications', { method: 'POST', body: JSON.stringify(payload) });
    showToast('Draft created. Upload your documents to continue.');
    await renderDetail(data.application.id);
  } catch (error) {
    showToast(error.message, 'error');
    submit.disabled = false;
  }
}

async function renderDetail(id) {
  state.page = 'detail';
  state.detailId = id;
  document.querySelectorAll('.nav-item').forEach((item) => item.classList.toggle('active', item.dataset.page === 'applications'));
  $('#breadcrumb-current').textContent = `Application #${id}`;
  pageContent.innerHTML = '<div class="loading-state"><span class="spinner"></span></div>';
  try {
    const data = await api(`/api/applications/${encodeURIComponent(id)}`);
    const app = data.application;
    const user = state.user;
    const canUpload = user.role === 'student' && ['draft', 'documents_required'].includes(app.status);
    const missingDocs = ['identity', 'income_certificate', 'marksheet', 'bank_proof'].filter((type) => !data.documents.some((doc) => doc.document_type === type));
    const applicantInfo = user.role === 'student' ? '' : `<div class="detail-kv"><label>Applicant</label><strong>${escapeHtml(app.student_name)} · ${escapeHtml(app.student_email)}</strong></div>`;
    const docsHtml = data.documents.length ? data.documents.map((doc) => `<div class="document-row"><span class="document-icon">${doc.mime_type === 'application/pdf' ? 'PDF' : 'IMG'}</span><div class="document-name"><strong>${escapeHtml(doc.original_name)}</strong><span>${escapeHtml(humanize(doc.document_type))} · ${(Number(doc.size_bytes) / 1024).toFixed(0)} KB</span></div><button class="document-download" data-download-id="${doc.id}">Download</button></div>`).join('') : '<div class="empty-state"><strong>No documents uploaded</strong><p>Supporting documents will be listed here.</p></div>';
    const uploadHtml = canUpload ? `<form id="document-upload-form" class="upload-inline"><select name="documentType" required><option value="">Document type</option><option value="identity">Identity proof</option><option value="income_certificate">Income certificate</option><option value="marksheet">Latest marksheet</option><option value="bank_proof">Bank proof</option><option value="other">Other</option></select><input type="file" name="document" accept=".pdf,.jpg,.jpeg,.png" required /><button class="button button-soft button-small" type="submit">Upload file</button></form><p class="field-hint">PDF, JPG or PNG · 5 MB maximum per file. Required: identity, income certificate, marksheet and bank proof.</p>` : '';
    const actions = workflowActions(app, user, missingDocs);
    const timeline = data.timeline.length ? data.timeline.map((entry) => `<div class="timeline-item"><span class="timeline-dot"></span><div><strong>${escapeHtml(humanize(entry.action))} · ${escapeHtml(entry.actor_name)}</strong><p>${escapeHtml(entry.comment || `${humanize(entry.from_status)} → ${humanize(entry.to_status)}`)}</p>${entry.transaction_reference ? `<p>Transaction: ${escapeHtml(entry.transaction_reference)}${entry.amount ? ` · ${money(entry.amount)}` : ''}</p>` : ''}<time>${shortDate(entry.created_at)}</time></div></div>`).join('') : '<div class="empty-state"><strong>No activity recorded</strong><p>Workflow actions will appear here.</p></div>';

    pageContent.innerHTML = `<button class="back-link" id="back-to-applications">← Back to applications</button>
      <div class="page-heading"><div><span class="eyebrow">APPLICATION #${app.id}</span><h1>${escapeHtml(app.scholarship_name)}</h1><p>${escapeHtml(app.academic_year)} · Created ${shortDate(app.created_at)}</p></div>${statusPill(app.status)}</div>
      <div class="detail-layout"><div class="detail-main">
        <section class="panel"><div class="panel-header"><div><h3>Application overview</h3><p>Core academic and financial details.</p></div></div><div class="panel-body"><div class="detail-kv-grid">
          ${applicantInfo}
          <div class="detail-kv"><label>Institution</label><strong>${escapeHtml(app.institution)}</strong></div>
          <div class="detail-kv"><label>Course / programme</label><strong>${escapeHtml(app.course)}</strong></div>
          <div class="detail-kv"><label>Year of study</label><strong>${escapeHtml(app.year_of_study)}</strong></div>
          <div class="detail-kv"><label>Family annual income</label><strong>${money(app.annual_income)}</strong></div>
          <div class="detail-kv"><label>Amount requested</label><strong>${money(app.requested_amount)}</strong></div>
          <div class="detail-kv"><label>Submitted on</label><strong>${shortDate(app.submitted_at)}</strong></div>
        </div><div class="divider-spacer"></div><div class="detail-kv"><label>Personal statement</label><div class="statement-copy">${escapeHtml(app.personal_statement)}</div></div></div></section>
        <section class="panel"><div class="panel-header"><div><h3>Supporting documents</h3><p>${data.documents.length} file${data.documents.length === 1 ? '' : 's'} attached to this application.</p></div></div><div class="panel-body"><div class="document-list">${docsHtml}</div>${uploadHtml}${canUpload && missingDocs.length ? `<p class="field-hint">Still required: ${escapeHtml(missingDocs.map(humanize).join(', '))}.</p>` : ''}</div></section>
        <section class="panel"><div class="panel-header"><div><h3>Activity history</h3><p>Every workflow decision is recorded.</p></div></div><div class="panel-body"><div class="timeline">${timeline}</div></div></section>
      </div><aside class="detail-side">
        ${actions}
        <section class="panel"><div class="panel-header"><div><h3>Record information</h3><p>Application tracking details.</p></div></div><div class="panel-body"><div class="detail-kv-grid"><div class="detail-kv"><label>Application ID</label><strong>#${app.id}</strong></div><div class="detail-kv"><label>Last updated</label><strong>${shortDate(app.updated_at)}</strong></div><div class="detail-kv"><label>Current stage</label><strong>${escapeHtml(humanize(app.status))}</strong></div><div class="detail-kv"><label>Academic year</label><strong>${escapeHtml(app.academic_year)}</strong></div></div></div></section>
      </aside></div>`;

    $('#back-to-applications').addEventListener('click', () => navigate('applications'));
    $('#document-upload-form')?.addEventListener('submit', uploadDocument);
    document.querySelectorAll('[data-download-id]').forEach((button) => button.addEventListener('click', () => window.open(`/api/applications/documents/${button.dataset.downloadId}/download`, '_blank', 'noopener')));
    bindWorkflowActions();
  } catch (error) {
    pageContent.innerHTML = `<div class="empty-state"><strong>Could not open this application</strong><p>${escapeHtml(error.message)}</p><button class="button button-secondary" id="detail-back">Back to applications</button></div>`;
    $('#detail-back')?.addEventListener('click', () => navigate('applications'));
  }
}

function workflowActions(app, user, missingDocs) {
  const role = user.role;
  const status = app.status;
  let buttons = [];
  let title = 'Workflow actions';
  let intro = 'Your available actions depend on your role and the current stage.';
  if (role === 'student' && status === 'draft') {
    title = 'Ready to submit?';
    intro = missingDocs.length ? `Upload the required files first: ${missingDocs.map(humanize).join(', ')}.` : 'All required documents are attached. Submit your application for verification.';
    buttons = [{ action: 'submit', label: 'Submit application', primary: true, disabled: missingDocs.length > 0 }];
  } else if (role === 'student' && status === 'documents_required') {
    title = 'Update required';
    intro = 'The verification team requested additional information. Upload the requested files and resubmit.';
    buttons = [{ action: 'resubmit', label: 'Resubmit application', primary: true, disabled: missingDocs.length > 0 }];
  } else if (role === 'verifier' && ['submitted', 'verification_in_progress'].includes(status)) {
    title = 'Verification decision';
    intro = 'Check the documents and confirm whether the application meets the requirements.';
    if (status === 'submitted') buttons.push({ action: 'start_verification', label: 'Start verification', soft: true });
    buttons.push({ action: 'verify', label: 'Mark as verified', primary: true });
    buttons.push({ action: 'request_documents', label: 'Request documents', soft: true });
    buttons.push({ action: 'reject', label: 'Reject', danger: true });
  } else if (role === 'approver' && status === 'verified') {
    title = 'Approval decision';
    intro = 'The verification stage is complete. Record the final scholarship decision.';
    buttons = [{ action: 'approve', label: 'Approve scholarship', primary: true }, { action: 'reject', label: 'Reject', danger: true }];
  } else if (role === 'finance' && ['approved', 'payment_processing'].includes(status)) {
    title = 'Payment processing';
    intro = 'Record the award transfer and its transaction reference.';
    if (status === 'approved') buttons.push({ action: 'mark_payment_processing', label: 'Start payment processing', soft: true });
    buttons.push({ action: 'disburse', label: 'Record disbursement', primary: true });
  } else if (role === 'admin') {
    title = 'Read-only administration';
    intro = 'The administrator can monitor records. Workflow decisions remain with the designated officers.';
  } else {
    title = 'No action required';
    intro = `This application is currently ${humanize(status).toLowerCase()}. The next step belongs to another role.`;
  }

  const needsComment = buttons.some((button) => ['request_documents', 'reject'].includes(button.action));
  const financeFields = buttons.some((button) => button.action === 'disburse') ? `<div class="field" style="margin-bottom:9px"><label for="disbursement-amount">Disbursement amount (₹)</label><input id="disbursement-amount" type="number" min="1" max="${Number(app.requested_amount)}" value="${Number(app.requested_amount)}" /></div><div class="field" style="margin-bottom:9px"><label for="transaction-reference">Transaction reference</label><input id="transaction-reference" maxlength="120" placeholder="Bank / UTR reference" /></div><div class="field" style="margin-bottom:12px"><label for="disbursed-at">Payment date</label><input id="disbursed-at" type="date" value="${new Date().toISOString().slice(0, 10)}" /></div>` : '';
  return `<section class="action-box"><h4>${escapeHtml(title)}</h4><p>${escapeHtml(intro)}</p>${needsComment ? '<textarea class="action-comment" id="workflow-comment" placeholder="Add a note or reason (required for requests and rejections)…"></textarea>' : ''}${financeFields}<div class="action-buttons">${buttons.map((button) => `<button class="button button-small ${button.primary ? 'button-primary' : button.danger ? 'button-danger' : 'button-soft'}" data-workflow-action="${button.action}" ${button.disabled ? 'disabled title="Upload required documents first"' : ''}>${escapeHtml(button.label)}</button>`).join('')}</div></section>`;
}

function bindWorkflowActions() {
  document.querySelectorAll('[data-workflow-action]').forEach((button) => {
    button.addEventListener('click', () => performWorkflowAction(button.dataset.workflowAction, button));
  });
}

async function performWorkflowAction(action, button) {
  const payload = { action, comment: $('#workflow-comment')?.value.trim() || '' };
  if (['request_documents', 'reject'].includes(action) && !payload.comment) {
    showToast('Please add a note or reason before continuing.', 'error');
    return;
  }
  if (action === 'disburse') {
    payload.amount = Number($('#disbursement-amount')?.value);
    payload.transactionReference = $('#transaction-reference')?.value.trim();
    payload.disbursedAt = $('#disbursed-at')?.value;
    if (!payload.amount || !payload.transactionReference || !payload.disbursedAt) {
      showToast('Complete the disbursement amount, reference and date.', 'error');
      return;
    }
  }
  button.disabled = true;
  try {
    const data = await api(`/api/applications/${state.detailId}/actions`, { method: 'POST', body: JSON.stringify(payload) });
    showToast(data.message || 'Workflow updated.');
    await renderDetail(state.detailId);
  } catch (error) {
    showToast(error.message, 'error');
    button.disabled = false;
  }
}

async function uploadDocument(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = form.querySelector('[type="submit"]');
  const formData = new FormData(form);
  submit.disabled = true;
  try {
    await api(`/api/applications/${state.detailId}/documents`, { method: 'POST', body: formData });
    showToast('Document uploaded successfully.');
    await renderDetail(state.detailId);
  } catch (error) {
    showToast(error.message, 'error');
    submit.disabled = false;
  }
}

$('#auth-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const form = event.currentTarget;
  const submit = $('#auth-submit');
  submit.disabled = true;
  const payload = Object.fromEntries(new FormData(form).entries());
  const endpoint = state.authMode === 'signup' ? '/api/auth/register' : '/api/auth/login';
  try {
    const data = await api(endpoint, { method: 'POST', body: JSON.stringify(payload) });
    state.csrfToken = data.csrfToken;
    form.reset();
    openApp(data.user);
  } catch (error) {
    showToast(error.message, 'error');
  } finally {
    submit.disabled = false;
  }
});

$('#logout-button').addEventListener('click', async () => {
  try {
    await api('/api/auth/logout', { method: 'POST', body: '{}' });
  } catch (error) {
    showToast(error.message, 'error');
  }
  showAuth();
  fetchCsrf().catch(() => {});
});

$('#side-nav').addEventListener('click', (event) => {
  const item = event.target.closest('[data-page]');
  if (item) navigate(item.dataset.page);
});
$('#mobile-menu').addEventListener('click', () => $('#sidebar').classList.add('open'));
$('#sidebar-close').addEventListener('click', () => $('#sidebar').classList.remove('open'));

(async function bootstrap() {
  setAuthMode('login');
  try {
    await fetchCsrf();
  } catch (error) {
    showAuth();
    showToast(error.message, 'error');
    return;
  }

  try {
    const data = await api('/api/auth/me');
    openApp(data.user);
  } catch (error) {
    showAuth();
  }
})();
