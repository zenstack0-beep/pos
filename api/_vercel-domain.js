'use strict';

// Adds each tenant hostname to the Vercel project. If Vercel requires a
// per-host ownership TXT challenge, a verified project wildcard still routes
// the tenant hostname and provides its TLS certificate.
const API_TIMEOUT_MS = 7000;

function clean(value) { return String(value || '').trim(); }

function rootDomainFromEnv() {
  return clean(process.env.POS_ROOT_DOMAIN).toLowerCase()
    .replace(/^https?:\/\//, '').split('/')[0].replace(/:\d+$/, '');
}

function credentials() {
  return {
    token: clean(process.env.POS_VERCEL_API_TOKEN) || clean(process.env.VERCEL_API_TOKEN),
    projectId: clean(process.env.POS_VERCEL_PROJECT_ID) || clean(process.env.VERCEL_PROJECT_ID),
    teamId: clean(process.env.POS_VERCEL_TEAM_ID) || clean(process.env.VERCEL_TEAM_ID)
  };
}

async function vercelCall(method, path, creds, body) {
  const url = new URL(`https://api.vercel.com${path}`);
  if (creds.teamId) url.searchParams.set('teamId', creds.teamId);
  const response = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${creds.token}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(API_TIMEOUT_MS)
  });
  const result = await response.json().catch(() => ({}));
  return { ok: response.ok, status: response.status, result };
}

function failure(message, code, status) {
  return Object.assign(new Error(message), { code, status });
}

function describeFailure(status, result) {
  const code = result?.error?.code || result?.code || '';
  const text = result?.error?.message || result?.message || `Vercel domain registration failed (HTTP ${status})`;
  if (status === 401) {
    return `${text} - VERCEL_API_TOKEN is invalid or expired. Set a token for the Vercel account that owns this project.`;
  }
  if (status === 403) {
    return `${text} - check that VERCEL_API_TOKEN can manage project domains and that VERCEL_PROJECT_ID and VERCEL_TEAM_ID identify the same Vercel project/team.`;
  }
  if (status === 404 && /project/i.test(text)) {
    return `${text} - VERCEL_PROJECT_ID or VERCEL_TEAM_ID does not identify the project that owns this domain.`;
  }
  if (/another|other account|not_domain_owner|domain_already_in_use|verification/i.test(`${code} ${text}`)) {
    return `${text} - verify that this root domain is assigned to the Vercel account that owns the project.`;
  }
  return text;
}

function alreadyOnProject(response) {
  const text = `${response?.result?.error?.code || ''} ${response?.result?.error?.message || response?.result?.message || ''}`;
  return response?.status === 409 || /already exists|already assigned to a project on this account|already added/i.test(text);
}

async function attachDomain(domain, creds, wildcardDomain = null) {
  const base = `/v9/projects/${encodeURIComponent(creds.projectId)}/domains`;
  const added = await vercelCall('POST', `/v10/projects/${encodeURIComponent(creds.projectId)}/domains`, creds, { name: domain });
  let record = added.ok ? added.result : null;
  let created = added.ok;

  if (!added.ok && alreadyOnProject(added)) {
    // Vercel returns 400 when the hostname is already on this project. Treat
    // that as idempotent only after confirming the project-level record exists.
    const existing = await vercelCall('GET', `${base}/${encodeURIComponent(domain)}`, creds);
    if (existing.ok) {
      record = existing.result;
      created = false;
    }
  }
  if (!record || typeof record !== 'object') {
    throw failure(describeFailure(added.status, added.result), 'VERCEL_DOMAIN_FAILED', added.status);
  }

  let verified = record.verified === true;
  let verification = Array.isArray(record.verification) ? record.verification : [];
  // The confirmed project wildcard already supplies routing and TLS. Do not
  // spend another Vercel API round trip asking it to verify the pending exact
  // hostname when the verified wildcard is sufficient for this tenant.
  if (!verified && !wildcardDomain) {
    const check = await vercelCall('POST', `${base}/${encodeURIComponent(domain)}/verify`, creds).catch(() => null);
    if (check?.ok) {
      verified = check.result?.verified === true;
      if (Array.isArray(check.result?.verification)) verification = check.result.verification;
    }
  }
  if (!verified) {
    if (wildcardDomain) {
      return { domain, verified: true, explicitVerified: false, wildcard: true, wildcardDomain, verification: [], created };
    }
    const records = verification.map(item => `${item.type} ${item.domain} ${item.value}`).join(' | ');
    throw failure(`Vercel added ${domain}, but has not verified it${records ? `. Complete the Vercel DNS challenge: ${records}` : '. Check the domain verification status in Vercel.'}`, 'VERCEL_DOMAIN_UNVERIFIED', 409);
  }
  return { domain, verified: true, explicitVerified: true, wildcard: false, wildcardDomain: null, verification: [], created };
}

async function verifiedWildcardDomain(root, creds) {
  const wildcardDomain = `*.${root}`;
  const path = `/v9/projects/${encodeURIComponent(creds.projectId)}/domains/${encodeURIComponent(wildcardDomain)}`;
  const existing = await vercelCall('GET', path, creds);
  if (existing.ok && existing.result?.verified === true) return wildcardDomain;
  if (existing.status === 404) return null;
  if (!existing.ok) {
    throw failure(describeFailure(existing.status, existing.result), 'VERCEL_DOMAIN_FAILED', existing.status);
  }
  return null;
}

async function registerTenantDomain(slug) {
  const root = rootDomainFromEnv();
  if (!root || root.endsWith('.vercel.app')) {
    throw failure('A custom POS_ROOT_DOMAIN is required for tenant subdomains. A shared .vercel.app hostname cannot provide the tenant wildcard.', 'VERCEL_DOMAIN_CONFIG', 503);
  }
  if (!/^[a-z0-9][a-z0-9-]{1,48}$/.test(String(slug || ''))) {
    throw failure('Invalid tenant slug for Vercel domain registration.', 'VERCEL_DOMAIN_CONFIG', 400);
  }

  const creds = credentials();
  if (!creds.token || !creds.projectId) {
    throw failure('Automatic domain setup is not configured. Set VERCEL_API_TOKEN and VERCEL_PROJECT_ID (and VERCEL_TEAM_ID for a team project) in the Production environment.', 'VERCEL_DOMAIN_CONFIG', 503);
  }
  const wildcardDomain = await verifiedWildcardDomain(root, creds);
  const domain = `${slug}.${root}`;
  return attachDomain(domain, creds, wildcardDomain);
}

module.exports = { registerTenantDomain };
