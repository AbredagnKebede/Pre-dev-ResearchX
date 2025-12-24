#!/usr/bin/env node

/**
 * Generate secure random JWT secrets
 * Usage: node scripts/generate-jwt-secret.js
 */

const crypto = require('crypto');

function generateSecret(length = 64) {
  return crypto.randomBytes(length).toString('hex');
}

console.log('Generated JWT Secrets:');
console.log('====================');
console.log(`JWT_SECRET=${generateSecret()}`);
console.log(`JWT_REFRESH_SECRET=${generateSecret()}`);
console.log('');
console.log('Copy these values to your .env file');
console.log('Make sure to keep them secure and never commit them to version control!');

