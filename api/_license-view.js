'use strict';
const Billing = require('./_billing');
const { announcements } = require('./_tenant');

// Licence summary shared by auth and data responses. Public callers omit
// private billing terms; authenticated tenant sessions receive the same view
// previously returned by the session endpoint.
async function licenseView(database, tid, entitlement, opts = {}) {
  const [rows, notices] = await Promise.all([
    database.collection('superadmin_settings').find({ _id: { $in: ['global', Billing.SETTINGS_ID] } }, { projection: { siteLogo: 0, siteFavicon: 0, smsApiToken: 0 } }).toArray(),
    announcements(database, tid)
  ]);
  const settings = rows.find(x => x._id === 'global');
  const { _id: _skip, ...billingSettings } = rows.find(x => x._id === Billing.SETTINGS_ID) || {};
  const view = {
    state: entitlement.state,
    expiresAt: entitlement.tenant?.expiresAt || entitlement.tenant?.trialEndsAt || null,
    daysLeft: entitlement.daysLeft,
    plan: entitlement.tenant?.planSnapshot?.name || 'Standard',
    message: entitlement.state === 'expired'
      ? 'Subscription payment is due. Pay the outstanding amount below; access remains available while super admin confirms payment.'
      : entitlement.state === 'grace' ? `Your subscription is in its grace period (${entitlement.daysLeft} days remaining).` : '',
    announcements: notices
  };
  if (!opts.publicView && entitlement.tenant) {
    view.billing = Billing.view(entitlement.tenant, { monthlyFee: Billing.DEFAULT_FEE, currency: 'LKR', ...billingSettings }, entitlement.state);
  }
  return view;
}

module.exports = { licenseView };
