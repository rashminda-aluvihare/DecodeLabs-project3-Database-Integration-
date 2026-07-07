const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const jwt = require('jsonwebtoken');
const crypto = require('crypto');
const { getDatabase, getSqlLogs, clearSqlLogs } = require('./db');
const { deriveKey, encrypt, decrypt, hashPassword, comparePassword } = require('./cryptoUtils');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'glowing-neon-cyberpunk-secret-token';

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

// Server-wide master key for data encryption (persisted locally)
let serverSecret;
const secretPath = path.join(__dirname, 'server_secret.key');
if (fs.existsSync(secretPath)) {
  serverSecret = fs.readFileSync(secretPath, 'utf8').trim();
} else {
  serverSecret = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretPath, serverSecret, 'utf8');
}

// Helper to derive cryptographic key per user based on email (uses scrypt)
function getUserEncryptionKey(email) {
  return deriveKey(serverSecret, email);
}

// JWT Authentication Middleware
function authenticateToken(req, res, next) {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access token missing. Please log in.' });
  }

  jwt.verify(token, JWT_SECRET, (err, user) => {
    if (err) {
      return res.status(403).json({ error: 'Access token expired or invalid.' });
    }
    req.user = user;
    next();
  });
}

// Error handling helper for SQLite constraint violations
function handleSqlError(err, res) {
  console.error('\x1b[31m[Database Error]\x1b[0m', err.message);
  
  if (err.message.includes('UNIQUE constraint failed')) {
    if (err.message.includes('users.email')) {
      return res.status(409).json({ error: 'A user with this email address already exists.' });
    }
    if (err.message.includes('users.username')) {
      return res.status(409).json({ error: 'This username is already taken.' });
    }
    if (err.message.includes('tags.name')) {
      return res.status(409).json({ error: 'You already have a tag with this name.' });
    }
    return res.status(409).json({ error: 'Unique constraint failed in the database.' });
  }

  if (err.message.includes('CHECK constraint failed')) {
    if (err.message.includes('length(username)')) {
      return res.status(400).json({ error: 'Username must be at least 3 characters long.' });
    }
    if (err.message.includes('email LIKE')) {
      return res.status(400).json({ error: 'Email must be a valid format containing @' });
    }
    return res.status(400).json({ error: 'Data integrity CHECK constraint failed.' });
  }

  if (err.message.includes('FOREIGN KEY constraint failed')) {
    return res.status(400).json({ error: 'Referential integrity error: referencing non-existent entity.' });
  }

  return res.status(500).json({ error: 'Internal Server Error: ' + err.message });
}

// ==========================================
// 1. AUTHENTICATION ROUTES
// ==========================================

// Register a new user
app.post('/api/register', async (req, res) => {
  const { username, email, password } = req.body;
  
  if (!username || !email || !password) {
    return res.status(400).json({ error: 'Username, email, and password are required.' });
  }

  try {
    const db = await getDatabase();
    
    // Hash password securely via bcrypt
    const passwordHash = await hashPassword(password);
    
    // Parameterized Insert to prevent SQL injection & validate database checks
    await db.run(
      'INSERT INTO users (username, email, master_password_hash) VALUES (?, ?, ?)',
      [username, email, passwordHash]
    );

    res.status(201).json({ message: 'User registered successfully. You can now log in.' });
  } catch (err) {
    handleSqlError(err, res);
  }
});

// Login
app.post('/api/login', async (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required.' });
  }

  try {
    const db = await getDatabase();
    
    // Parameterized Select to fetch user record safely
    const user = await db.get('SELECT * FROM users WHERE email = ?', [email]);

    if (!user) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Verify hashed password
    const isPasswordValid = await comparePassword(password, user.master_password_hash);
    if (!isPasswordValid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    // Generate JWT
    const token = jwt.sign(
      { id: user.id, username: user.username, email: user.email },
      JWT_SECRET,
      { expiresIn: '2h' }
    );

    res.json({
      message: 'Login successful',
      token,
      user: { id: user.id, username: user.username, email: user.email }
    });
  } catch (err) {
    handleSqlError(err, res);
  }
});

// ==========================================
// 2. VAULT CRUD ROUTES (THE ACTION)
// ==========================================

// READ ALL VAULT ITEMS (with tags Many-to-Many Join)
app.get('/api/vault', authenticateToken, async (req, res) => {
  try {
    const db = await getDatabase();
    const userId = req.user.id;
    const userKey = getUserEncryptionKey(req.user.email);

    // JOIN query to aggregate tags in a Many-to-Many relationship
    // SQLite's GROUP_CONCAT returns a comma-separated list of tag names
    const items = await db.all(`
      SELECT v.*, GROUP_CONCAT(t.name) AS tag_names, GROUP_CONCAT(t.id) AS tag_ids
      FROM vault_items v
      LEFT JOIN vault_item_tags vit ON v.id = vit.vault_item_id
      LEFT JOIN tags t ON vit.tag_id = t.id
      WHERE v.user_id = ?
      GROUP BY v.id
      ORDER BY v.created_at DESC
    `, [userId]);

    // Decrypt passwords for the items before returning
    const decryptedItems = items.map(item => {
      const decrypted = { ...item };
      
      try {
        decrypted.password = decrypt(item.encrypted_password, userKey);
      } catch (err) {
        decrypted.password = '🔑 Decryption Error';
      }
      
      // Clean up tag strings into clean JSON arrays
      decrypted.tags = item.tag_names ? item.tag_names.split(',').map((name, index) => ({
        id: parseInt(item.tag_ids.split(',')[index]),
        name
      })) : [];

      delete decrypted.encrypted_password;
      delete decrypted.tag_names;
      delete decrypted.tag_ids;

      return decrypted;
    });

    res.json(decryptedItems);
  } catch (err) {
    handleSqlError(err, res);
  }
});

// CREATE VAULT ITEM (with optional tags association)
app.post('/api/vault', authenticateToken, async (req, res) => {
  const { title, username_or_login, password, url, note, tags } = req.body;
  const userId = req.user.id;
  const userKey = getUserEncryptionKey(req.user.email);

  if (!title || !password) {
    return res.status(400).json({ error: 'Title and Password are required.' });
  }

  try {
    const db = await getDatabase();
    
    // Encrypt password using AES-256-GCM
    const encryptedPassword = encrypt(password, userKey);

    // Parameterized Insert
    const result = await db.run(`
      INSERT INTO vault_items (user_id, title, login_username, encrypted_password, url, note)
      VALUES (?, ?, ?, ?, ?, ?)
    `, [userId, title, username_or_login || null, encryptedPassword, url || null, note || null]);

    const vaultItemId = result.lastID;

    // Handle tag associations if provided (Many-to-Many)
    if (tags && Array.isArray(tags) && tags.length > 0) {
      for (const tagName of tags) {
        const cleanedTagName = tagName.trim().toLowerCase();
        if (!cleanedTagName) continue;

        // Insert tag if it doesn't exist for this user (parameterized)
        await db.run(`
          INSERT OR IGNORE INTO tags (name, user_id) VALUES (?, ?)
        `, [cleanedTagName, userId]);

        // Get tag ID
        const tag = await db.get(`
          SELECT id FROM tags WHERE name = ? AND user_id = ?
        `, [cleanedTagName, userId]);

        // Link in join table (parameterized)
        if (tag) {
          await db.run(`
            INSERT OR IGNORE INTO vault_item_tags (vault_item_id, tag_id)
            VALUES (?, ?)
          `, [vaultItemId, tag.id]);
        }
      }
    }

    res.status(201).json({ message: 'Vault item created successfully', id: vaultItemId });
  } catch (err) {
    handleSqlError(err, res);
  }
});

// UPDATE VAULT ITEM
app.put('/api/vault/:id', authenticateToken, async (req, res) => {
  const { title, username_or_login, password, url, note, tags } = req.body;
  const vaultItemId = req.params.id;
  const userId = req.user.id;
  const userKey = getUserEncryptionKey(req.user.email);

  if (!title || !password) {
    return res.status(400).json({ error: 'Title and Password are required.' });
  }

  try {
    const db = await getDatabase();

    // Verify ownership before updating
    const existing = await db.get(
      'SELECT id FROM vault_items WHERE id = ? AND user_id = ?',
      [vaultItemId, userId]
    );

    if (!existing) {
      return res.status(404).json({ error: 'Vault item not found or unauthorized.' });
    }

    // Encrypt updated password
    const encryptedPassword = encrypt(password, userKey);

    // Parameterized Update
    await db.run(`
      UPDATE vault_items
      SET title = ?, login_username = ?, encrypted_password = ?, url = ?, note = ?, updated_at = CURRENT_TIMESTAMP
      WHERE id = ? AND user_id = ?
    `, [title, username_or_login || null, encryptedPassword, url || null, note || null, vaultItemId, userId]);

    // Handle tags update: First remove all old associations
    await db.run('DELETE FROM vault_item_tags WHERE vault_item_id = ?', [vaultItemId]);

    // Insert new associations
    if (tags && Array.isArray(tags) && tags.length > 0) {
      for (const tagName of tags) {
        const cleanedTagName = tagName.trim().toLowerCase();
        if (!cleanedTagName) continue;

        await db.run(`
          INSERT OR IGNORE INTO tags (name, user_id) VALUES (?, ?)
        `, [cleanedTagName, userId]);

        const tag = await db.get(`
          SELECT id FROM tags WHERE name = ? AND user_id = ?
        `, [cleanedTagName, userId]);

        if (tag) {
          await db.run(`
            INSERT OR IGNORE INTO vault_item_tags (vault_item_id, tag_id)
            VALUES (?, ?)
          `, [vaultItemId, tag.id]);
        }
      }
    }

    res.json({ message: 'Vault item updated successfully' });
  } catch (err) {
    handleSqlError(err, res);
  }
});

// DELETE VAULT ITEM
app.delete('/api/vault/:id', authenticateToken, async (req, res) => {
  const vaultItemId = req.params.id;
  const userId = req.user.id;

  try {
    const db = await getDatabase();

    // Verify ownership first
    const existing = await db.get(
      'SELECT id FROM vault_items WHERE id = ? AND user_id = ?',
      [vaultItemId, userId]
    );

    if (!existing) {
      return res.status(404).json({ error: 'Vault item not found or unauthorized.' });
    }

    // Parameterized Delete
    // Note: Due to FOREIGN KEY ... ON DELETE CASCADE in db.js,
    // deleting the vault_item automatically deletes related rows in vault_item_tags.
    await db.run('DELETE FROM vault_items WHERE id = ? AND user_id = ?', [vaultItemId, userId]);

    res.json({ message: 'Vault item deleted successfully. CASCADE constraint removed linked tag relationships.' });
  } catch (err) {
    handleSqlError(err, res);
  }
});

// ==========================================
// 3. TAGS SPECIFIC ENDPOINTS
// ==========================================

// Get all tags created by this user
app.get('/api/tags', authenticateToken, async (req, res) => {
  try {
    const db = await getDatabase();
    const userId = req.user.id;
    const tags = await db.all('SELECT * FROM tags WHERE user_id = ? ORDER BY name ASC', [userId]);
    res.json(tags);
  } catch (err) {
    handleSqlError(err, res);
  }
});

// ==========================================
// 4. SQL LOGS MONITOR ENDPOINTS (VISUALIZER)
// ==========================================

// Get executed queries logs for display in the client
app.get('/api/sql-logs', (req, res) => {
  res.json(getSqlLogs());
});

// Clear SQL logs console
app.delete('/api/sql-logs', (req, res) => {
  clearSqlLogs();
  res.json({ message: 'SQL log console cleared' });
});

// Start database and server
async function startServer() {
  try {
    // Force database to open and run schema code on launch
    await getDatabase();
    app.listen(PORT, () => {
      console.log(`\n\x1b[32;1m====================================================\x1b[0m`);
      console.log(`\x1b[32;1m🛡️ SECURE DIGITAL VAULT SERVER RUNNING ON PORT ${PORT} 🛡️\x1b[0m`);
      console.log(`\x1b[32;1m====================================================\x1b[0m\n`);
      console.log(`Access the visual dashboard at: \x1b[36mhttp://localhost:${PORT}\x1b[0m\n`);
    });
  } catch (error) {
    console.error('Failed to initialize database and server:', error);
    process.exit(1);
  }
}

startServer();
