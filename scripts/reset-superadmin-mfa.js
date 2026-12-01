'use strict';

const crypto = require('node:crypto');
const readline = require('node:readline/promises');
const { stdin, stdout } = require('node:process');
const { MongoClient } = require('mongodb');
const auth = require('../api/_sa_auth');
const { resolveDbName } = require('../api/_db');

async function main() {
  const uri = String(process.env.MONGODB_URI || '').trim();
  const email = String(process.env.SA_EMAIL || process.env.SUPERADMIN_EMAIL || '').trim().toLowerCase();
  const sessionSecret = String(process.env.SUPERADMIN_SESSION_SECRET || '');
  if (!/^mongodb(?:\+srv)?:\/\//i.test(uri) || /\[SENSITIVE\]/i.test(uri)) throw new Error('Set a valid MONGODB_URI for the database used by the deployed app.');
  if (!email.includes('@') || email.length > 254) throw new Error('Set SA_EMAIL (or SUPERADMIN_EMAIL) to the active superadmin account.');
  if (Buffer.byteLength(sessionSecret) < 48 || /\[SENSITIVE\]/i.test(sessionSecret)) throw new Error('Set the deployed SUPERADMIN_SESSION_SECRET (at least 48 characters).');

  const rl = readline.createInterface({ input: stdin, output: stdout });
  try {
    const answer = await rl.question(`Set up or rotate MFA for ${email}? This revokes its active sessions. Type RESET-MFA: `);
    if (answer !== 'RESET-MFA') throw new Error('Confirmation did not match. No database changes were made.');
  } finally {
    rl.close();
  }

  const client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 });
  try {
    await client.connect();
    const database = client.db(resolveDbName());
    const admins = database.collection('superadmins');
    const admin = await admins.findOne({ email, active: true }, { projection: { _id: 0, id: 1, email: 1, role: 1 } });
    if (!admin) throw new Error('Active superadmin was not found in this database.');

    const totpSecret = auth.b32(crypto.randomBytes(20));
    const recoveryCodes = Array.from({ length: 8 }, () => crypto.randomBytes(8).toString('hex'));
    const result = await admins.updateOne({ id: admin.id, active: true }, {
      $set: {
        totp: auth.encryptTotp(totpSecret),
        pendingTotp: null,
        mfaEnabled: true,
        recoveryHashes: recoveryCodes.map(auth.sha),
        failedLogins: 0,
        lockedUntil: null,
        updatedAt: new Date()
      }
    });
    if (!result.matchedCount) throw new Error('Active superadmin was not found.');

    await database.collection('superadmin_sessions').deleteMany({ adminId: admin.id });
    await auth.rateClear(database, `account:${email}`);
    const label = 'Smart POS Superadmin';
    const otpUri = `otpauth://totp/${encodeURIComponent(label)}:${encodeURIComponent(email)}?secret=${totpSecret}&issuer=${encodeURIComponent(label)}&algorithm=SHA1&digits=6&period=30`;
    stdout.write(`MFA is ready for ${email}. Add this key to an authenticator app now:\n${totpSecret}\n\nAuthenticator link:\n${otpUri}\n\nOne-time recovery codes (store securely):\n${recoveryCodes.join('\n')}\n`);
  } finally {
    await client.close();
  }
}

main().catch(error => {
  process.stderr.write(`${error.message}\n`);
  process.exitCode = 1;
});
