'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { registerTenantDomain } = require('../api/_vercel-domain');
const { create: createTenant } = require('../api/_sa_tenants');

const ENV_KEYS = [
  'POS_ROOT_DOMAIN', 'POS_WILDCARD_DOMAIN', 'POS_VERCEL_API_TOKEN',
  'POS_VERCEL_PROJECT_ID', 'POS_VERCEL_TEAM_ID', 'VERCEL_API_TOKEN',
  'VERCEL_PROJECT_ID', 'VERCEL_TEAM_ID'
];

function setEnv(values) {
  const previous = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]));
  for (const key of ENV_KEYS) delete process.env[key];
  Object.assign(process.env, values);
  return () => {
    for (const key of ENV_KEYS) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  };
}

function fakeResponse(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}

function memoryDatabase({ failUsers = false } = {}) {
  const rows = { tenants: [], users: [], pos_state: [], audit_logs: [] };
  const inserted = [];
  return {
    rows,
    inserted,
    collection(name) {
      return {
        findOne: async query => rows[name].find(row => query.slug && row.slug === query.slug) || null,
        insertOne: async document => {
          inserted.push(name);
          if (name === 'users' && failUsers) throw Object.assign(new Error('duplicate user'), { code: 11000 });
          rows[name].push(structuredClone(document));
          return { acknowledged: true };
        },
        deleteOne: async query => {
          const index = rows[name].findIndex(row =>
            (query._id && row._id === query._id) ||
            (query.id && row.id === query.id) ||
            (query.tenantId && row.tenantId === query.tenantId));
          if (index >= 0) rows[name].splice(index, 1);
          return { deletedCount: index >= 0 ? 1 : 0 };
        }
      };
    }
  };
}

async function invokePublicRegistration(t, vercelStatus, vercelBody) {
  const dbPath = require.resolve('../api/_db');
  const tenantPath = require.resolve('../api/_tenant');
  const authPath = require.resolve('../api/auth');
  const priorDb = require.cache[dbPath], priorTenant = require.cache[tenantPath], priorAuth = require.cache[authPath];
  const rows = { tenants: [], users: [], pos_state: [], login_handoffs: [], superadmin_settings: [] };
  const events = [];
  const database = {
    collection(name) {
      return {
        findOne: async query => (rows[name] || []).find(row =>
          (query.slug && row.slug === query.slug) ||
          (query.email && row.email === query.email)) || null,
        insertOne: async document => {
          events.push(`${name}:insert`);
          rows[name].push(structuredClone(document));
          return { acknowledged: true };
        },
        deleteOne: async query => {
          const index = rows[name].findIndex(row => row._id === query._id || row.id === query.id || row.tenantId === query.tenantId);
          if (index >= 0) rows[name].splice(index, 1);
          return { deletedCount: index >= 0 ? 1 : 0 };
        }
      };
    }
  };
  require.cache[dbPath] = { id: dbPath, filename: dbPath, loaded: true, exports: { db: async () => database, describeDbError: () => null } };
  require.cache[tenantPath] = { id: tenantPath, filename: tenantPath, loaded: true, exports: {
    ensureMain: async () => {}, tenantId: () => 'main', license: async () => ({}), announcements: async () => [],
    rootDomain: () => 'pos.example.test', tenantForRequest: async () => null, hostSlug: () => null
  } };
  delete require.cache[authPath];
  const handler = require('../api/auth');
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    const parsed = new URL(url), path = decodeURIComponent(parsed.pathname);
    if (options.method === 'GET') {
      events.push('vercel:wildcard');
      assert.equal(path, '/v9/projects/project-test/domains/*.pos.example.test');
      return fakeResponse(200, { name: '*.pos.example.test', verified: true });
    }
    if (path === '/v10/projects/project-test/domains') {
      events.push('vercel:domain');
      assert.equal(JSON.parse(options.body).name, 'new-shop.pos.example.test');
      return fakeResponse(vercelStatus, vercelBody);
    }
    if (path.endsWith('/verify')) return fakeResponse(200, { verified: false, verification: [{ type: 'TXT', domain: '_vercel.pos.example.test', value: 'verification-value' }] });
    throw new Error(`Unexpected Vercel request: ${options.method} ${path}`);
  };
  t.after(() => {
    global.fetch = originalFetch;
    delete require.cache[authPath];
    if (priorAuth) require.cache[authPath] = priorAuth;
    if (priorTenant) require.cache[tenantPath] = priorTenant;
    else delete require.cache[tenantPath];
    if (priorDb) require.cache[dbPath] = priorDb;
    else delete require.cache[dbPath];
  });

  const res = {
    headers: {},
    setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.body = body; }
  };
  await handler({
    method: 'POST',
    url: '/api/auth?mode=register',
    headers: { host: 'pos.example.test', origin: 'https://pos.example.test' },
    body: {
      name: 'Shop Owner', business: 'New Shop', slug: 'new-shop',
      email: 'owner@example.test', password: 'Long-password-123', phone: '+94771234567'
    }
  }, res);
  return { res, rows, events };
}

test('a verified wildcard covers an exact host that Vercel leaves pending TXT verification', async t => {
  const restore = setEnv({ POS_ROOT_DOMAIN: 'pos.example.test', VERCEL_API_TOKEN: 'test-token', VERCEL_PROJECT_ID: 'project-test' });
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    const parsed = new URL(url), path = decodeURIComponent(parsed.pathname);
    requests.push({ path, method: options.method });
    if (options.method === 'GET') return fakeResponse(200, { name: '*.pos.example.test', verified: true });
    if (path === '/v10/projects/project-test/domains') return fakeResponse(200, { name: 'new-shop.pos.example.test', verified: false, verification: [{ type: 'TXT', domain: '_vercel.pos.example.test', value: 'txt-proof' }] });
    return fakeResponse(200, { verified: false, verification: [{ type: 'TXT', domain: '_vercel.pos.example.test', value: 'txt-proof' }] });
  };
  t.after(() => { restore(); global.fetch = originalFetch; });
  const result = await registerTenantDomain('new-shop');
  assert.equal(result.domain, 'new-shop.pos.example.test');
  assert.equal(result.verified, true);
  assert.equal(result.wildcard, true);
  assert.equal(result.wildcardDomain, '*.pos.example.test');
  assert.equal(result.explicitVerified, false);
  assert.deepEqual(requests.map(r => r.method), ['GET', 'POST', 'POST']);
});

test('domain registration still requires credentials when no Vercel API is configured', async t => {
  const restore = setEnv({ POS_ROOT_DOMAIN: 'pos.example.test', POS_WILDCARD_DOMAIN: 'true' });
  t.after(restore);
  await assert.rejects(registerTenantDomain('new-shop'), error => error.code === 'VERCEL_DOMAIN_CONFIG');
});

test('tenant creation stores the confirmed hostname in the tenant record', async t => {
  const restore = setEnv({
    POS_ROOT_DOMAIN: 'pos.example.test',
    POS_WILDCARD_DOMAIN: 'true',
    VERCEL_API_TOKEN: 'test-token',
    VERCEL_PROJECT_ID: 'project-test',
    VERCEL_TEAM_ID: 'team-test'
  });
  const originalFetch = global.fetch;
  const requests = [];
  global.fetch = async (url, options) => {
    const parsed = new URL(url), path = decodeURIComponent(parsed.pathname);
    requests.push({ url: parsed, options });
    if (options.method === 'GET') return fakeResponse(404, { error: { code: 'not_found', message: 'Domain not found' } });
    if (path === '/v10/projects/project-test/domains') return fakeResponse(200, { name: 'new-shop.pos.example.test', verified: true });
    throw new Error(`Unexpected Vercel request: ${options.method} ${path}`);
  };
  t.after(() => { restore(); global.fetch = originalFetch; });

  const database = memoryDatabase();
  const result = await createTenant(database, { id: 'root-id', email: 'root@example.test', role: 'root' }, { headers: {} }, {
    name: 'New Shop', slug: 'new-shop', username: 'owner1', ownerName: 'Shop Owner', email: 'owner@example.test'
  });

  assert.equal(requests.length, 2);
  assert.equal(requests[0].options.method, 'GET');
  assert.equal(decodeURIComponent(requests[0].url.pathname), '/v9/projects/project-test/domains/*.pos.example.test');
  assert.equal(requests[1].options.method, 'POST');
  assert.equal(requests[1].url.pathname, '/v10/projects/project-test/domains');
  assert.deepEqual(JSON.parse(requests[1].options.body), { name: 'new-shop.pos.example.test' });
  assert.equal(database.rows.tenants[0].domainStatus.domain, 'new-shop.pos.example.test');
  assert.equal(database.rows.tenants[0].domainStatus.verified, true);
  assert.equal(database.rows.tenants[0].domainStatus.wildcard, false);
  assert.equal(result.domainRegistration.domain, database.rows.tenants[0].domainStatus.domain);
});

test('tenant creation leaves MongoDB untouched when Vercel rejects the token', async t => {
  const restore = setEnv({
    POS_ROOT_DOMAIN: 'pos.example.test',
    VERCEL_API_TOKEN: 'test-token',
    VERCEL_PROJECT_ID: 'project-test',
    VERCEL_TEAM_ID: 'team-test'
  });
  const originalFetch = global.fetch;
  global.fetch = async () => fakeResponse(403, { error: { code: 'forbidden', message: 'Not authorized' } });
  t.after(() => { restore(); global.fetch = originalFetch; });

  const database = memoryDatabase();
  await assert.rejects(createTenant(database, { id: 'root-id' }, { headers: {} }, {
    name: 'New Shop', slug: 'new-shop', username: 'owner1', ownerName: 'Shop Owner', email: 'owner@example.test'
  }), /VERCEL_API_TOKEN can manage project domains/);
  assert.deepEqual(database.inserted, []);
  assert.deepEqual(database.rows.tenants, []);
});

test('public POS signup returns a tenant URL when its verified wildcard covers the hostname', async t => {
  const restore = setEnv({ POS_ROOT_DOMAIN: 'pos.example.test', VERCEL_API_TOKEN: 'test-token', VERCEL_PROJECT_ID: 'project-test' });
  t.after(restore);
  const { res, rows, events } = await invokePublicRegistration(t, 200, { name: 'new-shop.pos.example.test', verified: false, verification: [{ type: 'TXT', domain: '_vercel.pos.example.test', value: 'verification-value' }] });
  const result = JSON.parse(res.body);
  assert.equal(res.statusCode, 201);
  assert.equal(result.tenantUrl, 'https://new-shop.pos.example.test');
  assert.deepEqual(events.slice(0, 3), ['vercel:wildcard', 'vercel:domain', 'tenants:insert']);
  assert.equal(rows.tenants[0].domainStatus.domain, result.tenantUrl.slice('https://'.length));
  assert.equal(rows.tenants[0].domainStatus.verified, true);
  assert.equal(rows.tenants[0].domainStatus.wildcard, true);
  assert.equal(rows.tenants[0].domainStatus.explicitDomainVerified, false);
});

test('public POS signup does not create a tenant when Vercel rejects domain registration', async t => {
  const restore = setEnv({ POS_ROOT_DOMAIN: 'pos.example.test', VERCEL_API_TOKEN: 'test-token', VERCEL_PROJECT_ID: 'project-test' });
  t.after(restore);
  const { res, rows } = await invokePublicRegistration(t, 403, { error: { code: 'forbidden', message: 'Not authorized' } });
  assert.equal(res.statusCode, 503);
  assert.equal(JSON.parse(res.body).ok, undefined);
  assert.deepEqual(rows.tenants, []);
  assert.deepEqual(rows.users, []);
});

test('already-attached domains are confirmed from the project before succeeding', async t => {
  const restore = setEnv({ POS_ROOT_DOMAIN: 'pos.example.test', VERCEL_API_TOKEN: 'test-token', VERCEL_PROJECT_ID: 'project-test' });
  const originalFetch = global.fetch;
  const methods = [];
  global.fetch = async (url, options) => {
    const parsed = new URL(url), path = decodeURIComponent(parsed.pathname);
    methods.push({ url: parsed, method: options.method, path });
    if (options.method === 'GET' && path.endsWith('/*.pos.example.test')) return fakeResponse(404, { error: { message: 'Domain not found' } });
    if (options.method === 'POST') return fakeResponse(400, { error: { message: 'The domain already exists' } });
    return fakeResponse(200, { name: 'new-shop.pos.example.test', verified: true });
  };
  t.after(() => { restore(); global.fetch = originalFetch; });

  const result = await registerTenantDomain('new-shop');
  assert.equal(result.verified, true);
  assert.equal(result.created, false);
  assert.deepEqual(methods.map(item => item.method), ['GET', 'POST', 'GET']);
  assert.equal(methods[2].path, '/v9/projects/project-test/domains/new-shop.pos.example.test');
});

test('an unverified Vercel hostname blocks tenant creation', async t => {
  const restore = setEnv({ POS_ROOT_DOMAIN: 'pos.example.test', VERCEL_API_TOKEN: 'test-token', VERCEL_PROJECT_ID: 'project-test' });
  const originalFetch = global.fetch;
  global.fetch = async (url, options) => {
    const path = decodeURIComponent(new URL(url).pathname);
    if (options.method === 'GET' && path.endsWith('/*.pos.example.test')) return fakeResponse(404, { error: { message: 'Domain not found' } });
    if (path === '/v10/projects/project-test/domains') return fakeResponse(200, { name: 'new-shop.pos.example.test', verified: false, verification: [{ type: 'TXT', domain: '_vercel.pos.example.test', value: 'verification-value' }] });
    return fakeResponse(200, { verified: false, verification: [{ type: 'TXT', domain: '_vercel.pos.example.test', value: 'verification-value' }] });
  };
  t.after(() => { restore(); global.fetch = originalFetch; });

  await assert.rejects(registerTenantDomain('new-shop'), error => error.code === 'VERCEL_DOMAIN_UNVERIFIED' && /TXT/.test(error.message));
});
