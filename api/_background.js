'use strict';

// Vercel Functions keeps promises passed to waitUntil() alive after the
// response. Local/test environments without that request context can await the
// same promise in the caller to retain the original completion behavior.
function runAfterResponse(task) {
  const promise = Promise.resolve().then(task).catch(error => {
    console.error('Background task failed:', error?.message || error);
  });
  if (process.env.VERCEL !== '1') return { deferred: false, promise };
  try {
    const { waitUntil } = require('@vercel/functions');
    if (typeof waitUntil === 'function') {
      waitUntil(promise);
      return { deferred: true, promise };
    }
  } catch (_) { /* Not running inside a Vercel function request. */ }
  return { deferred: false, promise };
}

module.exports = { runAfterResponse };
