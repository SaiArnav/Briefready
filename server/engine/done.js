const { norm } = require('./util');

function normStr(s){ return norm(String(s||'')).toLowerCase().trim(); }
function isConfirmed(it){ return it && normStr(it.status) === 'confirmed' && normStr(it.category) !== 'existing_asset'; }
function textOf(it){ return [it.label, it.value, it.category].filter(Boolean).join(' ').toLowerCase(); }
function includesAny(t, words){ return words.some(w => t.includes(w)); }

function extractNumber(t, patterns){
  for(const p of patterns){
    const m = t.match(p);
    if (m && m[1]) return Number(m[1]);
  }
  return null;
}

function criteriaFor(it){
  const t = textOf(it);
  const label = it.label || it.value || 'Requirement';

  // booking / enquiry / contact form
  if (includesAny(t, ['booking', 'book ', 'reservation', 'reserve'])) {
    if (includesAny(t, ['form', 'enquiry', 'inquiry', 'contact'])) {
      return 'Done when a test booking/enquiry is submitted, reaches the client\'s configured email or endpoint, and a confirmation is shown to the user.';
    }
    return 'Done when a test booking can be completed end-to-end and the booking is received by the client.';
  }
  if (includesAny(t, ['contact form', 'enquiry form', 'inquiry form', 'enquiry', 'inquiry', 'contact us'])) {
    return 'Done when a test enquiry is submitted, reaches the client\'s configured email or endpoint, and a confirmation is shown to the user.';
  }
  if (t.includes('form')) {
    return 'Done when the form submits a test entry successfully, the entry reaches the configured destination, and a success/confirmation state is shown.';
  }

  // ordering / ecommerce
  if (includesAny(t, ['order online', 'ordering', 'place order', 'checkout', 'cart', 'ecommerce', 'e-commerce', 'shop'])) {
    return 'Done when a user can place a test order end-to-end and the order is received by the client.';
  }

  // payment
  if (includesAny(t, ['payment', 'pay ', 'stripe', 'paypal'])) {
    return 'Done when a test payment completes successfully in the chosen provider\'s test mode and a confirmation/receipt is shown.';
  }

  // menu
  if (includesAny(t, ['menu'])) {
    return 'Done when menu items are displayed with names and prices and can be updated by the owner through the agreed method.';
  }

  // pages / site structure
  const pageCount = extractNumber(t, [/(\d+)\s*pages?/, /pages?\s*[:\-]?\s*(\d+)/]);
  if (normStr(it.category) === 'pages' || (t.includes('page') && !t.includes('homepage only'))) {
    if (pageCount) return `Done when ${pageCount} page(s) are live, reachable from navigation, and display the agreed content.`;
    // try to detect named pages
    const names = [];
    ['home','about','services','contact','gallery','menu','faq','blog'].forEach(n=>{ if (t.includes(n)) names.push(n); });
    if (names.length) return `Done when the ${names.join(', ')} page(s) are live and reachable from navigation.`;
    return 'Done when the specified page(s) are live and reachable from navigation with the agreed content.';
  }

  // content/copy
  if (includesAny(t, ['copy', 'content writing', 'text content'])) {
    return 'Done when the agreed content is placed on the specified page(s) and approved by the client.';
  }

  // responsive / website general
  if (includesAny(t, ['responsive', 'mobile'])) {
    return 'Done when the feature/page renders correctly on mobile and desktop viewports with no blocking layout issues.';
  }
  if (includesAny(t, ['website', 'site', 'web app', 'landing'])) {
    return 'Done when the site loads on mobile and desktop and all confirmed pages/features work as specified.';
  }

  // seo / analytics
  if (t.includes('seo')) {
    return 'Done when agreed SEO basics are in place (page titles/meta, indexable pages) and verifiable in page source.';
  }
  if (includesAny(t, ['analytics', 'tracking', 'google analytics'])) {
    return 'Done when tracking is installed and a test pageview/event is visible in the analytics tool\'s debug/real-time view.';
  }

  // auth/login
  if (includesAny(t, ['login', 'sign in', 'signup', 'sign up', 'account'])) {
    return 'Done when a test user can sign up/sign in and reach the intended authenticated state.';
  }

  // email/notifications
  if (includesAny(t, ['email notification', 'notification'])) {
    return 'Done when a triggering test action sends the expected notification to the configured recipient.';
  }

  // delivery/handover
  if (includesAny(t, ['handover', 'handoff', 'deliver source', 'source files'])) {
    return 'Done when the agreed deliverables/source files are handed over and the client confirms receipt/access.';
  }

  // generic fallback (still testable)
  const subject = (it.value || it.label || 'requirement').toString().trim();
  return `Done when "${subject}" is implemented as specified and can be verified by a walkthrough/test against the agreed requirement.`;
}

function definitionOfDone(items){
  const list = Array.isArray(items) ? items : [];
  return list
    .filter(isConfirmed)
    .map(it => ({
      itemId: it.id,
      label: it.label || it.value || '',
      category: it.category || 'other',
      criteria: criteriaFor(it)
    }));
}

module.exports = { definitionOfDone };
