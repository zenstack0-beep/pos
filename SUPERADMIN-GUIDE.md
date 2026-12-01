# Super admin operations

The private control panel is served from `/superadmin/` on the POS domain. It uses an identity store separate from shop accounts and does not provide tenant impersonation. The old live shop is bootstrapped lazily as tenant `main`; its existing data and desktop licenses stay in place.

## Before deployment

Take a MongoDB Atlas snapshot before deploying the first multi-tenant release. Deploy the code and static panel together. The Vercel build copies `superadmin/` to `public/superadmin/`; `scripts/build-ui-manifest.js` only hashes `renderer/`, so the panel does not alter the desktop UI bundle. Keep `npm install --omit=dev` and the existing package version.

Set these Vercel environment variables in Production and redeploy:

| Variable | Purpose | Generate / value |
|---|---|---|
| `MONGODB_URI` | Atlas connection | Copy the complete `mongodb+srv://` URI from Atlas; URL encode special characters in credentials |
| `MONGODB_DB` | Database name (optional) | `the_smart_pos` |
| `POS_SESSION_SECRET` | Shop cookie signing | `openssl rand -base64 48` (at least 32 characters) |
| `SUPERADMIN_SESSION_SECRET` | Independent super admin encryption/session key | `openssl rand -base64 64` (at least 48 characters) |
| `SUPERADMIN_ALLOWED_IPS` | Optional network allowlist enforced by the super-admin API | Comma-separated exact client IP addresses or IPv4 CIDR ranges |
| `CRON_SECRET` | Optional paid-plan housekeeping endpoint | `openssl rand -base64 48` |
| `DESKTOP_LICENSE_PRIVATE_KEY` | Ed25519 private key used to sign offline desktop licenses | Run `npm run license:setup` on a trusted release machine; store the full PEM value only in Vercel. |

Never use the same value for both session secrets. Leave `SUPERADMIN_ALLOWED_IPS` unset unless you have stable client IP addresses; when set, requests from other IPs are rejected. Do not commit any `.env` file.

## Create the first root account

Run locally from a trusted machine with network access to Atlas:

```sh
MONGODB_URI='mongodb+srv://…' SA_EMAIL='owner@example.com' node scripts/create-superadmin.js
```

The panel signs in with an authenticator code only. After creating an account, initialize its authenticator from a trusted terminal using the MFA setup command below. The command prints a TOTP key and one-time recovery codes; add the key to an authenticator app and store the recovery codes securely. No email or password is entered on the panel sign-in page. Every account must have MFA configured before it can sign in.

## Daily operations

- In **Settings**, root superadmins can upload or clear the site favicon and default POS logo. PNG, JPEG, WebP and ICO are accepted where appropriate; each file is limited to 1 MB and stored in the global MongoDB superadmin settings record. The favicon and fallback logo are served on the root POS host and shop subdomains. A shop's own configured business logo takes precedence inside its POS; the global logo fills in when the shop has no logo.

- Review the dashboard for tenant state, revenue, staff count, storage use and recent audit activity.
- Create a tenant from Tenants. The panel displays a generated owner password once; deliver it using a trusted channel.
- Tenant detail shows staff and data usage. Use license controls to adjust expiry, and suspend or reactivate with a recorded reason.
- Record manual payments under Payments. A requested extension advances the tenant expiry and reactivates it.
- Announcements can target all shops or selected tenant IDs and include start/end times.
- Export tenant data before a soft delete. Deleted tenants have a 30-day restore window. Restore requires a typed tenant name and creates a pre-restore snapshot.
- Before any restore, confirm an Atlas snapshot exists. Application snapshots are stored in `tenant_backups`; they are not a substitute for Atlas backups.

## Secret rotation and recovery

Changing `POS_SESSION_SECRET` invalidates shop sessions. Changing `SUPERADMIN_SESSION_SECRET` invalidates super admin cookie sessions and makes encrypted TOTP values unreadable, so schedule it with MFA re-enrollment. The MFA setup command provisions or rotates an authenticator key for one active account and revokes its active sessions:

When moving to a new Vercel project, first point it at the existing live MongoDB database and keep the existing `SUPERADMIN_SESSION_SECRET` if you still have it. The key must be at least 48 characters. If the old key is unavailable, set a new key of at least 48 characters and redeploy, then run the recovery script below using the new project's exact `MONGODB_URI` and `MONGODB_DB`. Do not run recovery against a local or old-project database; the account reset must target the database used by the live deployment.

```sh
MONGODB_URI='mongodb+srv://…' MONGODB_DB='the_smart_pos' SUPERADMIN_SESSION_SECRET='…' SA_EMAIL='owner@example.com' node scripts/reset-superadmin-mfa.js
```

The script accepts `SA_EMAIL` or `SUPERADMIN_EMAIL` and requires typing `RESET-MFA` interactively. It sets a new encrypted TOTP key, replaces recovery codes, clears temporary lockout, and revokes the account's sessions. It requires the same `MONGODB_URI`, `MONGODB_DB`, and `SUPERADMIN_SESSION_SECRET` as the deployed app. Run it only on a trusted machine, add the printed key to an authenticator immediately, and protect the terminal output because it includes recovery codes.

If you lose access to the authenticator, run the MFA setup command above for that account. The command replaces its authenticator key and recovery codes and revokes its active sessions. The sign-in page does not use account passwords.

## Future desktop entitlement protocol

Run `npm run license:setup` once on the trusted release computer. Copy the complete `desktop-license-private.pem` value into Vercel Production as `DESKTOP_LICENSE_PRIVATE_KEY`, then redeploy. No public key environment variable or manual `main.js` edit is needed. Installer commands synchronize the matching public key automatically before packaging. Keep the same private key for future releases; changing it requires distributing new desktop installers before issuing keys. The server stores only a key hash and displays each generated key once. Desktop activation verifies signatures locally, so offline apps can activate without contacting the server. Revocation prevents future activations; an already activated offline copy cannot receive revocation, and temporary licenses expire on the device. Legacy hard-coded licenses remain supported.

## Limitations to account for

This is not yet the complete feature set from the master prompt. The current panel/API still lacks device activation and device revocation flows, full tenant profile editing and feature-flag controls in the UI, plan edit/deactivation controls in the UI, payment void controls in the UI, audit search filters in the UI, and admin role/disable/MFA-reset controls in the UI. There is no payment gateway or email delivery. Atlas snapshots remain an operator responsibility. Complete these gaps and run tenant-isolation and staging end-to-end tests before enabling panel access for additional staff.

Desktop key generation returns `SIGNING_UNAVAILABLE` until `DESKTOP_LICENSE_PRIVATE_KEY` is configured in Vercel and Production is redeployed. If keys fail in the current app, distribute an installer built with `npm run dist:win` or `npm run dist:mac` from the same signing-key setup. A license revocation only reaches an already activated app if the client is online and polls a revocation service; this release supports offline activation and cannot remotely disable an offline permanent license.
