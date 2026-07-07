const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12; // 12 bytes is standard for GCM
const SALT_ROUNDS = 10;

// Derive a secure 256-bit key from a server secret and a user-specific salt
function deriveKey(secret, salt) {
  // scrypt is a password-based key derivation function (KDF)
  return crypto.scryptSync(secret, salt, 32);
}

/**
 * Encrypt cleartext using AES-256-GCM
 * @param {string} text - Cleartext to encrypt
 * @param {Buffer} key - 32-byte (256-bit) encryption key
 * @returns {string} - colon-separated string: iv:authTag:ciphertext
 */
function encrypt(text, key) {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  
  let encrypted = cipher.update(text, 'utf8', 'hex');
  encrypted += cipher.final('hex');
  
  const authTag = cipher.getAuthTag().toString('hex');
  
  return `${iv.toString('hex')}:${authTag}:${encrypted}`;
}

/**
 * Decrypt ciphertext using AES-256-GCM
 * @param {string} encryptedText - Encrypted string (iv:authTag:ciphertext)
 * @param {Buffer} key - 32-byte (256-bit) encryption key
 * @returns {string} - Original cleartext
 */
function decrypt(encryptedText, key) {
  const parts = encryptedText.split(':');
  if (parts.length !== 3) {
    throw new Error('Malformed cipher text. Encryption payload format must be iv:authTag:encrypted');
  }

  const iv = Buffer.from(parts[0], 'hex');
  const authTag = Buffer.from(parts[1], 'hex');
  const encrypted = parts[2];

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);

  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

/**
 * Hash password using bcryptjs
 * @param {string} password 
 * @returns {Promise<string>}
 */
async function hashPassword(password) {
  return await bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Compare plain password against bcrypt hash
 * @param {string} password 
 * @param {string} hash 
 * @returns {Promise<boolean>}
 */
async function comparePassword(password, hash) {
  return await bcrypt.compare(password, hash);
}

module.exports = {
  deriveKey,
  encrypt,
  decrypt,
  hashPassword,
  comparePassword
};
