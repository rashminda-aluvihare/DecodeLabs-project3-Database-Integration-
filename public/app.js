// Frontend State Management
let authToken = localStorage.getItem('token') || null;
let currentUser = null;
try {
  currentUser = JSON.parse(localStorage.getItem('user')) || null;
} catch (e) {
  currentUser = null;
}
let vaultItemsCache = [];
let localLogsCount = 0;

// API Base URL
const API_URL = window.location.origin;

// DOM Elements
const authPanel = document.getElementById('auth-panel');
const workspacePanel = document.getElementById('workspace-panel');
const navUserStatus = document.getElementById('nav-user-status');
const sqlConsole = document.getElementById('sql-console');
const vaultList = document.getElementById('vault-list');
const tagFilter = document.getElementById('tag-filter');
const authError = document.getElementById('auth-error');
const authSuccess = document.getElementById('auth-success');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');

// Initialization
document.addEventListener('DOMContentLoaded', () => {
  updateUIForAuthState();
  
  // Start polling SQL logs
  pollSqlLogs();
  setInterval(pollSqlLogs, 1200);
});

// Update view depending on authentication state
function updateUIForAuthState() {
  if (authToken && currentUser) {
    authPanel.classList.add('hidden');
    workspacePanel.classList.remove('hidden');
    
    navUserStatus.innerHTML = `
      <span class="status-indicator online"></span>
      <span class="status-text">${currentUser.username.toUpperCase()}</span>
      <button onclick="handleLogout()" class="btn-clear" style="margin-left: 10px;">LOGOUT</button>
    `;
    
    fetchVaultItems();
  } else {
    authPanel.classList.remove('hidden');
    workspacePanel.classList.add('hidden');
    
    navUserStatus.innerHTML = `
      <span class="status-indicator offline"></span>
      <span class="status-text">OFFLINE</span>
    `;
    
    vaultList.innerHTML = '';
  }
}

// Switch between Login and Register tabs
function switchAuthTab(tab) {
  authError.classList.add('hidden');
  authSuccess.classList.add('hidden');
  
  const tabs = document.querySelectorAll('.tab-btn');
  tabs.forEach(t => t.classList.remove('active'));
  
  if (tab === 'login') {
    document.querySelector('.tab-btn:nth-child(1)').classList.add('active');
    loginForm.classList.add('active');
    registerForm.classList.remove('active');
  } else {
    document.querySelector('.tab-btn:nth-child(2)').classList.add('active');
    loginForm.classList.remove('active');
    registerForm.classList.add('active');
  }
}

// Authenticate user (register or login)
async function handleAuth(event, type) {
  event.preventDefault();
  authError.classList.add('hidden');
  authSuccess.classList.add('hidden');

  let payload = {};
  let endpoint = '';

  if (type === 'login') {
    payload = {
      email: document.getElementById('login-email').value,
      password: document.getElementById('login-password').value
    };
    endpoint = '/api/login';
  } else {
    payload = {
      username: document.getElementById('reg-username').value,
      email: document.getElementById('reg-email').value,
      password: document.getElementById('reg-password').value
    };
    endpoint = '/api/register';
  }

  try {
    const response = await fetch(`${API_URL}${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Authentication failed');
    }

    if (type === 'login') {
      authToken = data.token;
      currentUser = data.user;
      localStorage.setItem('token', authToken);
      localStorage.setItem('user', JSON.stringify(currentUser));
      
      loginForm.reset();
      updateUIForAuthState();
    } else {
      authSuccess.textContent = data.message;
      authSuccess.classList.remove('hidden');
      registerForm.reset();
      // Switch back to login tab after brief pause
      setTimeout(() => switchAuthTab('login'), 2000);
    }
  } catch (err) {
    authError.textContent = err.message;
    authError.classList.remove('hidden');
  }
}

// Logout
function handleLogout() {
  authToken = null;
  currentUser = null;
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  updateUIForAuthState();
}

// ==========================================
// CRUD OPERATIONS (THE ACTION)
// ==========================================

// GET (READ) VAULT ITEMS
async function fetchVaultItems() {
  if (!authToken) return;

  try {
    const response = await fetch(`${API_URL}/api/vault`, {
      headers: {
        'Authorization': `Bearer ${authToken}`
      }
    });

    if (response.status === 403) {
      handleLogout();
      return;
    }

    const data = await response.json();
    vaultItemsCache = data;
    
    // Update tag filter dropdown
    populateTagDropdown();
    
    renderVaultItems();
  } catch (err) {
    console.error('Error fetching vault items:', err);
    vaultList.innerHTML = `<div class="loading-placeholder error">Failed to load credentials. Server connection error.</div>`;
  }
}

// Generate tags list for filter dropdown
function populateTagDropdown() {
  const tagsSet = new Set();
  vaultItemsCache.forEach(item => {
    if (item.tags) {
      item.tags.forEach(t => tagsSet.add(t.name));
    }
  });

  const selectedValue = tagFilter.value;
  tagFilter.innerHTML = '<option value="">All Tags</option>';
  
  Array.from(tagsSet).sort().forEach(tag => {
    const option = document.createElement('option');
    option.value = tag;
    option.textContent = tag;
    tagFilter.appendChild(option);
  });

  // Restore previous selection if it still exists
  if (tagsSet.has(selectedValue)) {
    tagFilter.value = selectedValue;
  } else {
    tagFilter.value = "";
  }
}

// Render items on UI
function renderVaultItems() {
  const searchTerm = document.getElementById('vault-search').value.toLowerCase();
  const selectedTag = tagFilter.value;

  const filtered = vaultItemsCache.filter(item => {
    const matchesSearch = 
      item.title.toLowerCase().includes(searchTerm) ||
      (item.login_username && item.login_username.toLowerCase().includes(searchTerm)) ||
      (item.url && item.url.toLowerCase().includes(searchTerm)) ||
      (item.note && item.note.toLowerCase().includes(searchTerm));
    
    const matchesTag = !selectedTag || (item.tags && item.tags.some(t => t.name === selectedTag));
    
    return matchesSearch && matchesTag;
  });

  if (filtered.length === 0) {
    vaultList.innerHTML = `
      <div class="empty-state">
        <p>No secure credentials found matching your parameters.</p>
        <button onclick="showAddModal()" class="btn-action">CREATE FIRST ENTRY</button>
      </div>
    `;
    return;
  }

  vaultList.innerHTML = filtered.map(item => `
    <div class="vault-item" id="item-${item.id}">
      <div class="vault-item-header">
        <div class="vault-item-title-section">
          <span class="vault-item-title">${escapeHTML(item.title)}</span>
          ${item.url ? `<a href="${escapeHTML(item.url)}" target="_blank" class="vault-item-url">${escapeHTML(item.url)}</a>` : ''}
        </div>
        <div class="vault-item-actions">
          <button onclick="editVaultItem(${item.id})" class="btn-icon edit" title="Edit Credential">✏️</button>
          <button onclick="deleteVaultItem(${item.id})" class="btn-icon delete" title="Delete Credential">🗑️</button>
        </div>
      </div>
      
      <div class="vault-item-body">
        <div class="vault-item-creds">
          ${item.login_username ? `
            <div class="vault-item-login">
              <span style="color: var(--text-dark);">LOGIN:</span> ${escapeHTML(item.login_username)}
            </div>` : ''}
          <div class="vault-item-password-row">
            <span style="color: var(--text-dark);">PASS:</span> 
            <span class="hidden-password" id="pass-text-${item.id}">••••••••••••</span>
          </div>
        </div>
        <button onclick="togglePasswordDisplay(${item.id}, '${escapeJS(item.password)}')" class="btn-action" id="btn-toggle-${item.id}">SHOW</button>
      </div>

      ${item.tags && item.tags.length > 0 ? `
        <div class="vault-tags-row">
          ${item.tags.map(t => `<span class="tag-badge">#${escapeHTML(t.name)}</span>`).join('')}
        </div>` : ''}

      ${item.note ? `<div class="vault-item-note">${escapeHTML(item.note)}</div>` : ''}
    </div>
  `).join('');
}

// Show/Hide decrypted password in list cards
function togglePasswordDisplay(itemId, clearTextPassword) {
  const textSpan = document.getElementById(`pass-text-${itemId}`);
  const btn = document.getElementById(`btn-toggle-${itemId}`);

  if (textSpan.textContent === '••••••••••••') {
    textSpan.textContent = clearTextPassword;
    textSpan.style.fontFamily = 'var(--font-mono)';
    textSpan.style.color = 'var(--accent-cyan)';
    btn.textContent = 'HIDE';
  } else {
    textSpan.textContent = '••••••••••••';
    textSpan.style.fontFamily = 'inherit';
    textSpan.style.color = '#fff';
    btn.textContent = 'SHOW';
  }
}

// POST / PUT (CREATE / UPDATE) VAULT ITEM
async function handleSaveVaultItem(event) {
  event.preventDefault();
  
  const id = document.getElementById('item-id').value;
  const title = document.getElementById('item-title').value;
  const username_or_login = document.getElementById('item-username').value;
  const password = document.getElementById('item-password').value;
  const url = document.getElementById('item-url').value;
  const note = document.getElementById('item-note').value;
  
  // Parse tags string into array
  const tagsInput = document.getElementById('item-tags').value;
  const tags = tagsInput ? tagsInput.split(',').map(t => t.trim()).filter(Boolean) : [];

  const payload = { title, username_or_login, password, url, note, tags };
  const method = id ? 'PUT' : 'POST';
  const endpoint = id ? `/api/vault/${id}` : '/api/vault';
  
  const modalError = document.getElementById('modal-error');
  modalError.classList.add('hidden');

  try {
    const response = await fetch(`${API_URL}${endpoint}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${authToken}`
      },
      body: JSON.stringify(payload)
    });

    const data = await response.json();

    if (!response.ok) {
      throw new Error(data.error || 'Failed to save vault item');
    }

    closeModal();
    fetchVaultItems();
  } catch (err) {
    modalError.textContent = err.message;
    modalError.classList.remove('hidden');
  }
}

// DELETE VAULT ITEM
async function deleteVaultItem(id) {
  const item = vaultItemsCache.find(i => i.id === id);
  if (!item) return;

  if (!confirm(`Are you sure you want to permanently delete the credentials for "${item.title}"?\nThis database CASCADE operation is irreversible!`)) {
    return;
  }

  try {
    const response = await fetch(`${API_URL}/api/vault/${id}`, {
      method: 'DELETE',
      headers: {
        'Authorization': `Bearer ${authToken}`
      }
    });

    const data = await response.json();
    if (!response.ok) {
      throw new Error(data.error || 'Failed to delete vault item');
    }

    fetchVaultItems();
  } catch (err) {
    alert(err.message);
  }
}

// ==========================================
// MODAL CONTROLS
// ==========================================
const modal = document.getElementById('vault-modal');
const modalTitle = document.getElementById('modal-title');
const vaultForm = document.getElementById('vault-form');

function showAddModal() {
  vaultForm.reset();
  document.getElementById('item-id').value = '';
  document.getElementById('item-password').type = 'password';
  document.querySelector('.btn-toggle-pass').textContent = 'SHOW';
  
  modalTitle.textContent = 'ADD SECURE CREDENTIAL';
  document.getElementById('modal-error').classList.add('hidden');
  modal.classList.remove('hidden');
}

function editVaultItem(id) {
  const item = vaultItemsCache.find(i => i.id === id);
  if (!item) return;

  document.getElementById('item-id').value = item.id;
  document.getElementById('item-title').value = item.title;
  document.getElementById('item-username').value = item.login_username || '';
  document.getElementById('item-password').value = item.password;
  document.getElementById('item-password').type = 'password';
  document.querySelector('.btn-toggle-pass').textContent = 'SHOW';
  document.getElementById('item-url').value = item.url || '';
  document.getElementById('item-note').value = item.note || '';
  
  // Format tags array back to string
  const tagsStr = item.tags ? item.tags.map(t => t.name).join(', ') : '';
  document.getElementById('item-tags').value = tagsStr;

  modalTitle.textContent = 'EDIT SECURE CREDENTIAL';
  document.getElementById('modal-error').classList.add('hidden');
  modal.classList.remove('hidden');
}

function closeModal() {
  modal.classList.add('hidden');
}

function toggleModalPasswordVisibility() {
  const input = document.getElementById('item-password');
  const btn = document.querySelector('.btn-toggle-pass');
  if (input.type === 'password') {
    input.type = 'text';
    btn.textContent = 'HIDE';
  } else {
    input.type = 'password';
    btn.textContent = 'SHOW';
  }
}

// ==========================================
// SQL TERMINAL LOG ENGINE
// ==========================================

async function pollSqlLogs() {
  try {
    const response = await fetch(`${API_URL}/api/sql-logs`);
    const logs = await response.json();

    if (logs.length > localLogsCount) {
      const newLogs = logs.slice(localLogsCount);
      newLogs.forEach(log => {
        appendConsoleLine(log);
      });
      localLogsCount = logs.length;
    } else if (logs.length < localLogsCount) {
      // Console was cleared on server
      sqlConsole.innerHTML = '';
      localLogsCount = logs.length;
    }
  } catch (err) {
    // Silently handle polling errors to avoid clogging log console
  }
}

function appendConsoleLine(log) {
  const line = document.createElement('div');
  line.className = 'terminal-line';
  
  // Format variables
  const paramsText = log.params && log.params.length > 0
    ? `<div class="sql-params">&gt; Param Bindings: <span style="color: var(--color-green);">${escapeHTML(JSON.stringify(log.params))}</span></div>`
    : '';

  line.innerHTML = `
    <span class="sql-timestamp">[${log.timestamp}]</span>
    <span class="sql-statement">${escapeHTML(log.sql)}</span>
    ${paramsText}
  `;
  
  sqlConsole.appendChild(line);
  sqlConsole.scrollTop = sqlConsole.scrollHeight;
}

async function clearLogs() {
  try {
    await fetch(`${API_URL}/api/sql-logs`, { method: 'DELETE' });
    sqlConsole.innerHTML = '<div class="terminal-line system-line">[SYSTEM] Console logs cleared. Pipeline listening...</div>';
    localLogsCount = 0;
  } catch (err) {
    console.error('Failed to clear logs:', err);
  }
}

// ==========================================
// SQL INJECTION SIMULATOR (THE SHIELD)
// ==========================================

async function runSandboxTest() {
  const input = document.getElementById('sandbox-query').value.trim();
  const sandboxResult = document.getElementById('sandbox-result');
  const resultText = document.getElementById('sandbox-result-text');

  if (!input) {
    alert('Please enter an SQL injection string to simulate.');
    return;
  }

  sandboxResult.classList.remove('hidden');
  resultText.innerHTML = 'Analyzing payload propagation through driver...';

  // We hit the login route using the malicious input as the email address.
  // The server will execute the SELECT user query using parameterization.
  try {
    const response = await fetch(`${API_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: input, password: 'arbitrary_password' })
    });

    const data = await response.json();
    
    // Briefly wait to let the logger fetch the query log
    setTimeout(async () => {
      // Fetch latest logs
      const logsResponse = await fetch(`${API_URL}/api/sql-logs`);
      const logs = await logsResponse.json();
      
      // Find the SELECT query corresponding to the login check
      const queryLog = logs.reverse().find(l => l.sql.includes('SELECT * FROM users WHERE email = ?'));

      if (queryLog) {
        resultText.innerHTML = `
<strong style="color: var(--accent-cyan);">Database Safe! Parameterization Isolated User Payload:</strong>
--------------------------------------------------
<strong style="color: #38bdf8;">Executed SQL:</strong> ${escapeHTML(queryLog.sql)}
<strong style="color: var(--color-green);">Param Bound:</strong> ${escapeHTML(JSON.stringify(queryLog.params))}

<strong style="color: var(--color-green);">Result:</strong> Query safely failed with: "Invalid email or password" (HTTP 401).

<strong>Analysis:</strong> The database engine searched for a user whose email was *literally* the string <code>${escapeHTML(input)}</code>. Because the injection syntax was bound as a *data parameter value* rather than parsed as SQL commands, it was completely neutralized. No data was leaked.
        `;
      } else {
        resultText.innerHTML = `Simulation executed. The input was bound safely, returning: "${data.error || 'Access Denied'}". View the live SQL console logs at the bottom.`;
      }
    }, 300);

  } catch (err) {
    resultText.textContent = `Simulation connection error: ${err.message}`;
  }
}

// ==========================================
// HTML / JS SANITIZATION HELPERS
// ==========================================
function escapeHTML(str) {
  if (!str) return '';
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function escapeJS(str) {
  if (!str) return '';
  return str
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "\\'")
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r');
}
