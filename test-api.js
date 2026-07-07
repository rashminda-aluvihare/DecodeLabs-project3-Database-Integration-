const { spawn } = require('child_process');
const path = require('path');

const PORT = 3050;
const BASE_URL = `http://localhost:${PORT}`;

// Helper for assertions
function assert(condition, message) {
  if (!condition) {
    console.error(`\x1b[31m  [FAIL] ${message}\x1b[0m`);
    throw new Error(`Assertion failed: ${message}`);
  } else {
    console.log(`\x1b[32m  [PASS] ${message}\x1b[0m`);
  }
}

// Clean up DB before running tests if necessary (server creates it if not exists)
// We'll let the server boot up and use the vault.db
let serverProcess;

function startServer() {
  return new Promise((resolve, reject) => {
    console.log(`\x1b[36m[Test Runner] Booting backend server on port ${PORT}...\x1b[0m`);
    
    // Spawn server process
    serverProcess = spawn('node', ['server.js'], {
      cwd: __dirname,
      env: { ...process.env, PORT: PORT.toString() }
    });

    serverProcess.stdout.on('data', (data) => {
      const output = data.toString();
      if (output.includes('SECURE DIGITAL VAULT SERVER RUNNING')) {
        resolve();
      }
    });

    serverProcess.stderr.on('data', (data) => {
      console.error(`\x1b[31m[Server Error Output] ${data.toString().trim()}\x1b[0m`);
    });

    serverProcess.on('error', (err) => {
      reject(err);
    });

    // Timeout safety
    setTimeout(() => {
      reject(new Error('Server boot timed out after 5 seconds.'));
    }, 5000);
  });
}

async function runTests() {
  console.log(`\x1b[35m[Test Suite] Starting tests...\x1b[0m\n`);
  
  const testUser = {
    username: `test_agent_${Math.floor(Math.random() * 1000)}`,
    email: `agent_${Math.floor(Math.random() * 1000)}@decodelabs.io`,
    password: 'SuperSecretMasterPassword123!'
  };

  let token = '';
  let vaultItemId = null;

  // ----------------------------------------------------
  // TEST 1: Database Constraints Verification (The Blueprint)
  // ----------------------------------------------------
  console.log(`\x1b[33m--- TEST GROUP 1: Database Constraints ---\x1b[0m`);
  
  // A. Verify Short Username Constraint (CHECK length(username) >= 3)
  try {
    const res = await fetch(`${BASE_URL}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'ab', // < 3 chars
        email: 'short_user@decodelabs.io',
        password: 'password'
      })
    });
    const data = await res.json();
    assert(res.status === 400 && data.error.includes('Username must be at least'), 'CHECK constraint: Blocked username < 3 chars');
  } catch (err) {
    assert(false, `Username length constraint failed: ${err.message}`);
  }

  // B. Verify Email Regex Constraint (CHECK email LIKE '%@%')
  try {
    const res = await fetch(`${BASE_URL}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'valid_user',
        email: 'invalid_email_format', // no @
        password: 'password'
      })
    });
    const data = await res.json();
    assert(res.status === 400 && data.error.includes('Email must be a valid format'), 'CHECK constraint: Blocked email missing "@"');
  } catch (err) {
    assert(false, `Email validation constraint failed: ${err.message}`);
  }

  // C. Register Valid User
  try {
    const res = await fetch(`${BASE_URL}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(testUser)
    });
    assert(res.status === 201, 'Successfully registered valid identity');
  } catch (err) {
    assert(false, `Failed to register valid user: ${err.message}`);
  }

  // D. Verify Unique Constraint (UNIQUE email)
  try {
    const res = await fetch(`${BASE_URL}/api/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        username: 'another_name',
        email: testUser.email, // duplicate email
        password: 'password'
      })
    });
    const data = await res.json();
    assert(res.status === 409 && data.error.includes('already exists'), 'UNIQUE constraint: Blocked duplicate email registration');
  } catch (err) {
    assert(false, `Duplicate email check failed: ${err.message}`);
  }

  // ----------------------------------------------------
  // TEST 2: SQL Injection Shield Verification (The Shield)
  // ----------------------------------------------------
  console.log(`\n\x1b[33m--- TEST GROUP 2: SQL Injection Protection ---\x1b[0m`);

  // A. Attempt authentication bypass injection (' OR '1'='1)
  try {
    const res = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: "' OR '1'='1",
        password: 'wrong_password'
      })
    });
    assert(res.status === 401, "SQL Injection payload in login email parameter was blocked safely (Unauthorized)");
  } catch (err) {
    assert(false, `SQL Injection test failed: ${err.message}`);
  }

  // B. Attempt Comment-based injection (admin' --)
  try {
    const res = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: "admin' --",
        password: 'arbitrary_pass'
      })
    });
    assert(res.status === 401, "Comment SQL Injection payload in login email was blocked safely (Unauthorized)");
  } catch (err) {
    assert(false, `SQL Injection test failed: ${err.message}`);
  }

  // C. Execute Legitimate Login
  try {
    const res = await fetch(`${BASE_URL}/api/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        email: testUser.email,
        password: testUser.password
      })
    });
    const data = await res.json();
    assert(res.status === 200 && data.token, 'Legitimate credentials authenticated and JWT returned');
    token = data.token;
  } catch (err) {
    assert(false, `Valid login failed: ${err.message}`);
  }

  // ----------------------------------------------------
  // TEST 3: CRUD Integration & AES Verification (The Action)
  // ----------------------------------------------------
  console.log(`\n\x1b[33m--- TEST GROUP 3: CRUD & Cryptography Operations ---\x1b[0m`);

  // A. CREATE Vault Item
  const newItem = {
    title: 'DecodeLabs Training Portal',
    username_or_login: 'junior_engineer',
    password: 'PlaintextSuperSecretPassword!456',
    url: 'https://portal.decodelabs.io',
    note: 'Shared dev environment credential.',
    tags: ['training', 'database', 'project3']
  };

  try {
    const res = await fetch(`${BASE_URL}/api/vault`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(newItem)
    });
    const data = await res.json();
    assert(res.status === 201 && data.id, 'CREATE: Successfully inserted vault item and mapped tags');
    vaultItemId = data.id;
  } catch (err) {
    assert(false, `CREATE vault item failed: ${err.message}`);
  }

  // B. READ Vault Items & Verify AES Decryption
  try {
    const res = await fetch(`${BASE_URL}/api/vault`, {
      method: 'GET',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const data = await res.json();
    
    assert(res.status === 200 && Array.isArray(data), 'READ: Successfully retrieved vault list');
    
    const retrievedItem = data.find(i => i.id === vaultItemId);
    assert(retrievedItem !== undefined, 'READ: Found the newly created item in list');
    
    // Crucial: check that the password was decrypted back into plaintext correctly by the API
    assert(retrievedItem.password === newItem.password, 'CRYPTOGRAPHY: Password decrypted correctly to original plaintext');
    
    // Check constraints and relational joins
    assert(retrievedItem.tags && retrievedItem.tags.length === 3, 'RELATIONAL JOIN: Many-to-Many join verified tag names');
    assert(retrievedItem.tags.some(t => t.name === 'project3'), 'RELATIONAL JOIN: Found correct tag linked to item');
  } catch (err) {
    assert(false, `READ vault items failed: ${err.message}`);
  }

  // C. UPDATE Vault Item
  const updatedItem = {
    ...newItem,
    title: 'DecodeLabs Main Portal (Updated)',
    password: 'NewPlaintextPassword789',
    tags: ['production', 'project3'] // Removed 'training' and 'database', added 'production'
  };

  try {
    const res = await fetch(`${BASE_URL}/api/vault/${vaultItemId}`, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify(updatedItem)
    });
    const data = await res.json();
    assert(res.status === 200, 'UPDATE: Successfully modified vault item properties and tags');
    
    // Fetch again to verify update
    const getRes = await fetch(`${BASE_URL}/api/vault`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const items = await getRes.json();
    const checkedItem = items.find(i => i.id === vaultItemId);
    
    assert(checkedItem.title === updatedItem.title, 'UPDATE: Verified modified title is saved');
    assert(checkedItem.password === updatedItem.password, 'UPDATE/CRYPTOGRAPHY: Verified updated password decrypted correctly');
    assert(checkedItem.tags.length === 2 && checkedItem.tags.some(t => t.name === 'production'), 'UPDATE/RELATIONAL: Verified updated tag relations in join table');
  } catch (err) {
    assert(false, `UPDATE vault item failed: ${err.message}`);
  }

  // D. DELETE Vault Item
  try {
    const res = await fetch(`${BASE_URL}/api/vault/${vaultItemId}`, {
      method: 'DELETE',
      headers: { 'Authorization': `Bearer ${token}` }
    });
    assert(res.status === 200, 'DELETE: Successfully removed vault item');

    // Fetch list again, check if item is gone
    const getRes = await fetch(`${BASE_URL}/api/vault`, {
      headers: { 'Authorization': `Bearer ${token}` }
    });
    const items = await getRes.json();
    const checkedItem = items.find(i => i.id === vaultItemId);
    assert(checkedItem === undefined, 'DELETE: Verified item no longer exists in database');
  } catch (err) {
    assert(false, `DELETE vault item failed: ${err.message}`);
  }

  console.log(`\n\x1b[32;1m🎉 [TEST RUNNER] ALL INTEGRATION TESTS PASSED SUCCESSFULLY! 🎉\x1b[0m\n`);
}

// Clean up and shutdown helper
function shutdown() {
  if (serverProcess) {
    console.log('\x1b[36m[Test Runner] Shutting down backend server...\x1b[0m');
    serverProcess.kill();
  }
}

// Run the lifecycle
startServer()
  .then(runTests)
  .catch((err) => {
    console.error('\n\x1b[31;1m🔴 [TEST RUNNER] TEST SUITE FAILED ENCOUNTERING ERROR: 🔴\x1b[0m');
    console.error(err);
    process.exitCode = 1;
  })
  .finally(shutdown);
