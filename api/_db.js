'use strict';

const URI_ENV_NAMES = ['MONGODB_URI', 'MONGO_URI', 'MONGODB_URL'];
const DEFAULT_DB_NAME = 'the_smart_pos';

let clientPromise = null;
let indexesPromise = null;
let indexesDatabaseName = '';

function publicError(message, publicMessage, cause) {
  const error = new Error(message);
  error.publicMessage = publicMessage;
  if (cause) error.cause = cause;
  return error;
}

function readUri() {
  for (const name of URI_ENV_NAMES) {
    const raw = process.env[name];
    if (!raw) continue;
    const uri = raw.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
    if (uri) return uri;
  }
  return '';
}

// Turns a raw MongoDB failure into a message that is safe to show on the sign-in screens
// (no credentials, host names or database names). Returns '' when the cause is not recognised.
function describeDbError(cause) {
  if (!cause) return '';
  if (cause.publicMessage) return cause.publicMessage;
  const text = `${cause.name || ''} ${cause.codeName || ''} ${cause.code || ''} ${cause.message || ''}`;
  if (/not authorized|Unauthorized|not allowed to do action|\bcode 13\b|^\S*\s*\S*\s*13\b/i.test(text) && /Mongo/i.test(text)) {
    return 'The MongoDB user in MONGODB_URI has no permission on the configured database. In Atlas open Database Access and give that user readWrite on this database (or Atlas admin), then redeploy.';
  }
  if (/Invalid namespace|Invalid database name|database names cannot|MongoInvalidArgumentError/i.test(text)) {
    return 'MONGODB_DB is not a valid MongoDB database name. Set it to the exact database name and redeploy.';
  }
  if (/Authentication failed|AuthenticationFailed|bad auth/i.test(text)) return classifyConnectError(cause);
  if (/MongoServerSelectionError|MongoNetworkError|MongoNetworkTimeoutError|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|ReplicaSetNoPrimary/i.test(text)) return classifyConnectError(cause);
  if (/IndexOptionsConflict|IndexKeySpecsConflict|DuplicateKey|E11000|Index build failed/i.test(text)) {
    return 'MongoDB index setup failed because existing data conflicts with a required unique index (duplicate users or shop slugs). Check the Vercel function logs for the collection name.';
  }
  return '';
}

// A database name pasted from a redacted source ("[SENSITIVE]") or containing characters MongoDB rejects
// would otherwise surface as a generic 500 on every request.
function assertUsable(uri, name) {
  if (/\[SENSITIVE\]/i.test(uri)) {
    throw publicError('MONGODB_URI is a redacted placeholder', 'MONGODB_URI contains the placeholder "[SENSITIVE]" instead of the real connection string. Paste the real mongodb+srv:// URI into Vercel (Production) and redeploy.');
  }
  if (/\[SENSITIVE\]/i.test(name) || !/^[^\/\\. "$*<>:|?\x00]{1,63}$/.test(name)) {
    throw publicError(`MONGODB_DB is not a valid database name: ${JSON.stringify(name)}`, 'MONGODB_DB is not a valid database name (no spaces or / \\ . " $ * < > : | ?, max 63 characters, not "[SENSITIVE]"). Fix it in Vercel (Production) and redeploy.');
  }
}

// Single source of truth for the database name. The API and every CLI script in
// scripts/ must use this so a super admin created by a script is always stored in
// the same database the deployed API reads. Surrounding quotes/whitespace pasted
// into the Vercel variable are ignored, like they are for the URI.
function resolveDbName() {
  const raw = String(process.env.MONGODB_DB || '').trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  return raw || DEFAULT_DB_NAME;
}

function loadDriver() {
  try {
    return require('mongodb');
  } catch (cause) {
    throw publicError(
      `MongoDB driver failed to load: ${cause.message}`,
      'MongoDB driver is not installed on the server. Remove "installCommand" from vercel.json (or set it to "npm install --omit=dev") and redeploy.',
      cause
    );
  }
}

function classifyConnectError(cause) {
  const text = `${cause?.name || ''} ${cause?.code || ''} ${cause?.message || ''}`;
  if (/MongoParseError|Invalid scheme|Invalid connection string|must be of the form|URI malformed/i.test(text)) {
    return 'MONGODB_URI is invalid. Copy the full mongodb+srv:// string from Atlas and URL-encode special characters in the password.';
  }
  if (/Authentication failed|AuthenticationFailed|bad auth|MongoServerError.*\b(18|8000)\b/i.test(text)) {
    return 'MongoDB rejected the username or password in MONGODB_URI.';
  }
  if (/ENOTFOUND|querySrv|EAI_AGAIN/i.test(text)) {
    return 'MongoDB cluster host in MONGODB_URI could not be resolved. Check the cluster address.';
  }
  if (/MongoServerSelectionError|ECONNREFUSED|ETIMEDOUT|timed out|SSL|TLS|ReplicaSetNoPrimary/i.test(text)) {
    return 'Cannot reach MongoDB. In Atlas open Network Access and allow 0.0.0.0/0 (Vercel uses dynamic IPs), and confirm the cluster is running.';
  }
  return 'MongoDB connection failed. Check the Vercel function logs for the exact error.';
}

function connect(uri) {
  const { MongoClient } = loadDriver();
  let client;
  try {
    client = new MongoClient(uri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      // Vercel may run many short lived instances at once. Keep each instance's
      // pool small: serverless instances can multiply quickly, while each
      // MongoClient also opens topology-monitoring connections. Requests use
      // the primary read preference, so the pool stays bounded per instance.
      maxPoolSize: Math.max(2, Math.min(3, Number(process.env.MONGODB_MAX_POOL_SIZE) || 3)),
      minPoolSize: 0,
      maxConnecting: 1,
      maxIdleTimeMS: 30000,
      waitQueueTimeoutMS: 10000,
      socketTimeoutMS: 30000,
      appName: 'the-smart-pos-api',
      retryWrites: true
    });
  } catch (cause) {
    return Promise.reject(publicError(`MongoDB client rejected URI: ${cause.message}`, classifyConnectError(cause), cause));
  }
  return client.connect().catch(async (cause) => {
    try { await client.close(); } catch (_) { /* connection never opened */ }
    throw publicError(`MongoDB connect failed: ${cause.message}`, classifyConnectError(cause), cause);
  });
}

async function ensureIndexes(database) {
  const databaseName = database.databaseName;
  if (indexesDatabaseName !== databaseName) {
    indexesPromise = null;
    indexesDatabaseName = databaseName;
  }
  if (!indexesPromise) {
    indexesPromise = (async () => {
      const users = database.collection('users'), tenants = database.collection('tenants');
      // One cheap listing per collection instead of a drop + create on every
      // cold start. The one-off migrations below only run when still needed.
      const listOf = async (collection) => { try { return await collection.indexes(); } catch (cause) { if (cause.codeName === 'NamespaceNotFound' || cause.code === 26) return []; throw cause; } };
      const [userIndexes, tenantIndexes] = await Promise.all([listOf(users), listOf(tenants)]);
      // Usernames are unique within a shop. Remove the former global constraint
      // so separate tenant subdomains can independently choose the same username.
      if (userIndexes.some((i) => i.name === 'username_1')) {
        try { await users.dropIndex('username_1'); } catch (cause) { if (cause.codeName !== 'IndexNotFound' && cause.code !== 27) throw cause; }
      }
      if (!userIndexes.some((i) => i.name === 'tenantId_1_username_1' && i.unique)) {
        await users.createIndex({ tenantId: 1, username: 1 }, { unique: true });
      }
      // The slug index must be unique AND sparse. Rebuild only if an older,
      // non-sparse version is still present.
      const slugIndex = tenantIndexes.find((i) => i.name === 'slug_1');
      if (slugIndex && !(slugIndex.unique && slugIndex.sparse)) {
        try { await tenants.dropIndex('slug_1'); } catch (cause) { if (cause.codeName !== 'IndexNotFound' && cause.code !== 27) throw cause; }
      }
      if (!slugIndex || !(slugIndex.unique && slugIndex.sparse)) {
        await tenants.createIndex({ slug: 1 }, { unique: true, sparse: true });
      }
    })().catch((cause) => {
      indexesPromise = null;
      console.error('POS index setup failed:', cause.message);
      throw cause;
    });
    // Performance-only indexes never block a request. They are created in the
    // background once per server instance; createIndex is a no-op if present.
    // Started a couple of seconds later so these ~20 index calls never compete with the first requests for pooled connections.
    indexesPromise.then(() => { const t = setTimeout(() => ensureOptionalIndexes(database), 2500); if (t.unref) t.unref(); }).catch(() => {});
  }
  await indexesPromise;
}

let optionalIndexesStarted = '';
function ensureOptionalIndexes(database) {
  if (optionalIndexesStarted === database.databaseName) return;
  optionalIndexesStarted = database.databaseName;
  const optional = [
      ['announcements', { tenantIds: 1, active: 1, startsAt: 1, endsAt: 1 }],
      ['users', { tenantId: 1, active: 1 }], ['users', { id: 1, tenantId: 1 }],
      // Root-domain shop login searches by email or legacy username across
      // tenants. Keep both branches indexed without making email globally unique.
      ['users', { email: 1, active: 1 }], ['users', { username: 1, active: 1 }],
      ['superadmins', { email: 1 }, { unique: true }],
      ['superadmin_sessions', { tokenHash: 1 }, { unique: true }], ['superadmin_sessions', { expiresAt: 1 }, { expireAfterSeconds: 0 }],
      ['audit_logs', { ts: -1 }], ['rate_limits', { expiresAt: 1 }, { expireAfterSeconds: 0 }], ['users', { tenantId: 1, createdAt: -1 }], ['tenants', { status: 1, createdAt: -1 }], ['users', { id: 1 }], ['payments', { tenantId: 1, createdAt: -1 }], ['announcements', { active: 1, startsAt: 1, endsAt: 1 }],
      ['licenseKeys', { keyHash: 1 }, { unique: true }], ['tenant_backups', { tenantId: 1, createdAt: -1 }],
      // Short-lived cross-domain login handoffs carry their own expiry. TTL
      // prevents unused links from accumulating indefinitely.
      ['login_handoffs', { expiresAt: 1 }, { expireAfterSeconds: 0 }]
  ];
  // Keep background index work to one MongoDB operation at a time. Vercel
  // instances share a deliberately small pool with concurrent auth requests.
  return (async () => { for (const [name, keys, options] of optional) {
    try { await database.collection(name).createIndex(keys, options || {}); }
    catch (cause) { console.error(`Optional ${name} index setup failed:`, cause.message); }
  } })();
}

// db({ fast: true }) serves auth, status and data-sync paths. These paths do
// not require index migration for correctness, so keep cold-start index work
// on setup and administrative write paths instead.
async function db(opts = {}) {
  const uri = readUri();
  if (!uri) {
    throw publicError(
      'MongoDB is not configured',
      'MongoDB is not configured: MONGODB_URI is missing for this Vercel environment. Add it under Settings > Environment Variables (Production) and redeploy.'
    );
  }
  const databaseName = resolveDbName();
  assertUsable(uri, databaseName);
  if (!clientPromise) {
    const attempt = connect(uri);
    clientPromise = attempt;
    attempt.catch(() => { if (clientPromise === attempt) clientPromise = null; });
  }
  const client = await clientPromise;
  const database = client.db(databaseName);
  // Fast auth, status and sync reads must not start index discovery or builds.
  // On a cold serverless instance, those commands competed with login for the
  // same small pool and caused MongoWaitQueueTimeoutError responses.
  if (opts && opts.fast) return database;
  await ensureIndexes(database);
  return database;
}

module.exports = { db, resolveDbName, describeDbError, DEFAULT_DB_NAME };
