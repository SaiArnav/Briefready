const { uid } = require('./util');

const ROLES = [
  {id:'general', label:'General'},
  {id:'freelancer', label:'Freelancer'},
  {id:'developer', label:'Developer'},
  {id:'agency', label:'Agency'},
  {id:'small_team', label:'Small Team'},
  {id:'client_owner', label:'Client / Business Owner'}
];
const DOMAINS = [
  {id:'general', label:'General'},
  {id:'restaurant', label:'Restaurant / Cafe / Bakery'},
  {id:'clinic', label:'Clinic / Healthcare'},
  {id:'ecommerce', label:'E-commerce / Shop'},
  {id:'portfolio', label:'Portfolio'},
  {id:'education', label:'Education'},
  {id:'real_estate', label:'Real Estate'},
  {id:'salon', label:'Salon / Spa'},
  {id:'gym', label:'Gym / Fitness'},
  {id:'other', label:'Other'}
];

function norm(s){ return String(s||'').toLowerCase(); }
function has(source, pats){ const t=norm(source); return pats.some(p=>p.test ? p.test(t) : t.includes(p)); }

function universalQuestions(){
  return [
    {text:'What is your budget for this project? (a range is fine)', because:'Budget decides what can be built now vs later.', key:'budget'},
    {text:'When do you need this ready? Please share a date.', because:'A clear deadline helps plan the work.', key:'deadline'},
    {text:'Who will approve the work and give final feedback?', because:'One clear approver avoids delays.', key:'approver'},
    {text:'How will we know the work is finished and okay to hand over?', because:'Clear done criteria prevent misunderstandings.', key:'done'},
    {text:'Who will give the photos and text/content for the website ? you or us?', because:'Content ownership affects timeline.', key:'content_owner'}
  ];
}

function domainQuestions(domain){
  const d = norm(domain);
  const map = {
    restaurant: [
      {text:'Are your menu items and prices ready to share?', because:'Menu content is needed to build the menu page.', key:'menu_ready'},
      {text:'Do you want online ordering, table booking, or both?', because:'Ordering and booking are different features.', key:'ordering_booking'},
      {text:'Which area do you deliver to (if delivery is needed)?', because:'Delivery area affects how ordering works.', key:'delivery_area'}
    ],
    clinic: [
      {text:'Do you want patients to book appointments online?', because:'Online booking needs extra setup.', key:'appt'},
      {text:'Should we show doctor names and timings on the website?', because:'Timings and doctor info need to be provided.', key:'timings'},
      {text:'Do patients need to upload reports or forms online?', because:'Uploads need secure handling.', key:'reports'}
    ],
    ecommerce: [
      {text:'How many products do you want to sell at launch?', because:'Product count affects setup and pages.', key:'product_count'},
      {text:'How will customers pay (online payment, cash on delivery, or both)?', because:'Payment method changes what needs to be built.', key:'payment_gateway'},
      {text:'What is your delivery and return policy?', because:'Customers need clear delivery/return info.', key:'returns'}
    ],
    portfolio: [
      {text:'Do you have your work samples/photos ready to show?', because:'Portfolio needs real samples.', key:'samples'},
      {text:'How should people contact you ? contact form, WhatsApp, or email?', because:'Contact method decides what to build.', key:'contact_method'}
    ],
    education: [
      {text:'Do you have the list of courses/classes ready?', because:'Course list is core content.', key:'courses'},
      {text:'Do you want an online admission/enquiry form?', because:'Forms need to be planned.', key:'admission'},
      {text:'Should we show fees on the website?', because:'Fee display needs confirmed numbers.', key:'fees'}
    ],
    real_estate: [
      {text:'How many properties do you want to list at launch?', because:'Listing count affects the design.', key:'listings'},
      {text:'Do you want visitors to book a site visit online?', because:'Visit booking is an extra feature.', key:'site_visit'}
    ],
    salon: [
      {text:'Do you have your services and prices ready?', because:'Service list and prices are needed on the site.', key:'services_prices'},
      {text:'Do you want customers to book appointments online?', because:'Appointment booking needs extra setup.', key:'booking'}
    ],
    gym: [
      {text:'Do you have your membership plans and prices ready?', because:'Plans/prices need to be shown clearly.', key:'plans'},
      {text:'Do you want people to book a trial or class online?', because:'Trial booking is an extra feature.', key:'trial'}
    ],
    other: [],
    general: []
  };
  return map[d] || [];
}

function roleQuestions(role){
  const r = norm(role);
  const map = {
    freelancer: [
      {text:'How will payment be made (advance, milestone, or after delivery)?', because:'Payment terms protect both sides.', key:'pay_terms'},
      {text:'How many rounds of changes/revisions are included?', because:'Revision limit avoids extra unpaid work.', key:'revisions'}
    ],
    agency: [
      {text:'Who gives final approval on the client side, and who do we contact day-to-day?', because:'Clear approval chain avoids mixed feedback.', key:'approval_chain'},
      {text:'Do you have brand guidelines (logo, colors, fonts) to follow?', because:'Brand rules keep design consistent.', key:'brand'}
    ],
    developer: [
      {text:'Do you already have a domain and hosting? If yes, where?', because:'Hosting/domain access is needed to go live.', key:'hosting'},
      {text:'Is there any existing website/code we should work with?', because:'Existing code changes the approach.', key:'existing_code'}
    ],
    small_team: [
      {text:'Who from your side will approve the work and answer questions?', because:'One contact person keeps things moving.', key:'client_approver'}
    ],
    client_owner: [
      {text:'What is the main goal ? get more calls, bookings, sales, or show information?', because:'Goal helps pick the right features.', key:'goal'},
      {text:'Do you have photos, logo, and text ready, or do you need help creating them?', because:'This affects cost and timeline.', key:'assets_ready'}
    ],
    general: []
  };
  return map[r] || [];
}

function hasMenuReadyEvidence(source){
  const t = norm(source);
  if(!t) return false;
  if(/\b(menu\s+items?|items?\s+and\s+prices?|price\s+list|rate\s+card|prices?\s+ready|menu\s+with\s+prices?|dishes?\s+with\s+(?:prices?|amounts?))\b/i.test(t)) return true;
  const currencyRe = /(\brs\.?\s*\d[\d,]*|\b\d[\d,]*\s*rs\b|₹\s*\d[\d,]*|\$\s*\d[\d,]*|\b\d[\d,]*\s*(?:usd|inr|eur|gbp)\b)/ig;
  let m;
  while((m = currencyRe.exec(source))){
    const before = source.slice(Math.max(0,m.index-40), m.index).toLowerCase();
    const after = source.slice(m.index + m[0].length, m.index + m[0].length + 40).toLowerCase();
    const win = (before + ' ' + after);
    if(/\b(budget|cost|project|total|fee)\b/.test(win) && !/\b(burger|pizza|coffee|tea|meal|cake|sandwich|drink|dish|biryani|pasta|noodles|thali)\b/.test(win)) continue;
    if(/\b(burger|pizza|coffee|tea|meal|cake|sandwich|drink|dish|dishes|biryani|pasta|noodles|thali|menu item|item)\b/.test(win)) return true;
  }
  return false;
}

function hasDeliveryIntent(source){
  const t = norm(source);
  return /\b(deliver|delivery|home delivery|online ordering|order online|online order)\b/i.test(t);
}

function hasDeliveryAreaEvidence(source){
  const t = norm(source);
  if(!t) return false;
  if(/\b(delivery\s+area|deliver\s+to|delivery\s+within|deliver\s+within|delivery\s+radius|within\s+\d+\s*(?:km|kilometers?|kilometres?|miles?|mi))\b/i.test(t)) return true;
  if(/\b(deliver(y|ies)?\s+(across|in|around|to)\s+[a-z][a-z\s]{1,30})\b/i.test(t)) return true;
  return false;
}

function domainChecklist(domain){
  const d = norm(domain);
  const map = {
    restaurant: [
      {label:'Menu items and prices', key:'menu_items', test:s=>hasMenuReadyEvidence(s)},
      {label:'Ordering or table booking needed', key:'order_booking', test:s=>has(s,[/order/,/booking/,/reservation/])},
      {label:'Delivery area (if delivery)', key:'delivery_area', when:s=>hasDeliveryIntent(s), test:s=>hasDeliveryAreaEvidence(s)}
    ],
    clinic: [
      {label:'Appointment booking needed', key:'appt', test:s=>has(s,[/appoint/,/booking/])},
      {label:'Doctor names and timings', key:'timings', test:s=>has(s,[/doctor/,/timing/,/hours/])},
      {label:'Patient report/form upload', key:'reports', test:s=>has(s,[/report/,/upload/,/form/])}
    ],
    ecommerce: [
      {label:'Product list/count', key:'products', test:s=>has(s,[/product/,/catalog/])},
      {label:'Payment method (online/COD)', key:'payment', test:s=>has(s,[/payment/,/cod/,/cash on delivery/,/gateway/])},
      {label:'Delivery and return policy', key:'returns', test:s=>has(s,[/deliver/,/return/,/shipping/])}
    ],
    portfolio: [
      {label:'Work samples ready', key:'samples', test:s=>has(s,[/sample/,/portfolio/,/work/,/project/])},
      {label:'Contact method (form/WhatsApp/email)', key:'contact', test:s=>has(s,[/contact/,/whatsapp/,/email/,/phone/])}
    ],
    education: [
      {label:'Courses/classes list', key:'courses', test:s=>has(s,[/course/,/class/,/program/])},
      {label:'Admission/enquiry form', key:'admission', test:s=>has(s,[/admission/,/enquiry/,/enroll/])},
      {label:'Fees to show', key:'fees', test:s=>has(s,[/fee/,/fees/,/price/])}
    ],
    real_estate: [
      {label:'Property listings count', key:'listings', test:s=>has(s,[/listing/,/propert/,/units?/])},
      {label:'Site visit booking', key:'visit', test:s=>has(s,[/site visit/,/visit/,/booking/])}
    ],
    salon: [
      {label:'Services and prices', key:'services', test:s=>has(s,[/service/,/price/,/pricing/])},
      {label:'Appointment booking', key:'booking', test:s=>has(s,[/appoint/,/booking/])}
    ],
    gym: [
      {label:'Membership plans and prices', key:'plans', test:s=>has(s,[/membership/,/plan/,/price/])},
      {label:'Trial/class booking', key:'trial', test:s=>has(s,[/trial/,/class/,/booking/])}
    ],
    other: [],
    general: []
  };
  return map[d] || [];
}

function universalChecklist(){
  return [
    {label:'Number of pages', key:'pages', test:s=>has(s,[/\b\d+\s*pages?\b/])},
    {label:'Budget', key:'budget', test:s=>has(s,[/budget/,/rs\.?/,/\$/,/\b\d+\s*k\b/])},
    {label:'Deadline / launch date', key:'deadline', test:s=>has(s,[/deadline/,/launch/,/by\s+\d/,/\b\d{1,2}\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/,/diwali|eid|christmas/])},
    {label:'Who gives photos/text', key:'content', test:s=>has(s,[/content/,/photo/,/text/,/copy/,/images?/])},
    {label:'Approval contact / who decides', key:'approval', test:s=>has(s,[/approve/,/approval/,/contact person/,/decision/])}
  ];
}

function giveUsGuide(domain){
  const common = [
    {label:'Number of pages', key:'pages', insert:'Number of pages: ', test:s=>has(s,[/\b\d+\s*pages?\b/])},
    {label:'Domain name (website address)', key:'domain', insert:'Domain name: ', test:s=>has(s,[/domain/,/\.com|\.in|\.org|\.net/])},
    {label:'Business address', key:'address', insert:'Business address: ', test:s=>has(s,[/address/,/location/])},
    {label:'Phone number', key:'phone', insert:'Phone: ', test:s=>has(s,[/phone/,/mobile/,/\+?\d[\d\s-]{8,}/])},
    {label:'Social media links', key:'social', insert:'Social links: ', test:s=>has(s,[/instagram/,/facebook/,/youtube/,/twitter|x\.com/,/linkedin/,/social/])},
    {label:'Logo ready?', key:'logo', insert:'Logo: (ready / need help)\n', test:s=>has(s,[/logo/])},
    {label:'Photos ready?', key:'photos', insert:'Photos: (ready / need help)\n', test:s=>has(s,[/photo/,/images?/])}
  ];
  const byDomain = {
    restaurant: [{label:'Reservation/booking needed?', key:'booking', insert:'Booking needed: (yes/no)\n', test:s=>has(s,[/booking/,/reservation/])}, {label:'Menu items and prices', key:'menu', insert:'Menu and prices: ', test:s=>hasMenuReadyEvidence(s)}],
    clinic: [{label:'Appointment booking needed?', key:'booking', insert:'Appointment booking: (yes/no)\n', test:s=>has(s,[/appoint/,/booking/])}],
    ecommerce: [{label:'Number of products', key:'products', insert:'Number of products: ', test:s=>has(s,[/product/])}, {label:'Payment method', key:'payment', insert:'Payment method: ', test:s=>has(s,[/payment/,/cod/,/gateway/])}],
    salon: [{label:'Services and prices', key:'services', insert:'Services and prices: ', test:s=>has(s,[/service/,/price/])}],
    gym: [{label:'Membership plans', key:'plans', insert:'Membership plans: ', test:s=>has(s,[/plan/,/membership/])}],
    real_estate: [{label:'Property listings count', key:'listings', insert:'Number of properties: ', test:s=>has(s,[/property/,/listing/])}],
    education: [{label:'Courses list', key:'courses', insert:'Courses: ', test:s=>has(s,[/course/,/class/])}],
    portfolio: [{label:'Work samples ready?', key:'samples', insert:'Work samples: (ready / need help)\n', test:s=>has(s,[/sample/,/portfolio/])}],
  };
  return [...common, ...(byDomain[norm(domain)]||[])];
}

function buildChecklist(source, domain){
  const items = [];
  for (const c of universalChecklist()) items.push({ ...c, present: !!c.test(source), scope:'universal' });
  for (const c of domainChecklist(domain)) {
    if (c.when && !c.when(source)) continue;
    items.push({ ...c, present: !!c.test(source), scope:'domain' });
  }
  return items;
}

function buildGiveUs(source, domain){
  return giveUsGuide(domain).map(g => ({ label:g.label, key:g.key, insert:g.insert, present: !!g.test(source) }));
}

function buildBenefits(items, source, role){
  const confirmed = (items||[]).filter(i=>i.status==='Confirmed');
  const t = norm(source);
  const benefits = [];
  const add = (b)=>{ if(!benefits.includes(b)) benefits.push(b); };
  for(const it of confirmed){
    const v = norm(it.label + ' ' + it.value);
    if(/appointment\s*booking|book\s*appointments?|\bappointments?\b/.test(v)) add('Patients can book appointments online without calling.');
    else if(/booking|reservation|appoint/.test(v)) add('Customers can book or enquire online.');
    if(/doctor\s*timings?|clinic\s*hours?|opening\s*hours?|\btimings?\b|\bhours?\b/.test(v)) add('Patients can see doctor timings before visiting.');
    if(/menu/.test(v)) add('Your menu can be seen clearly online.');
    if(/order/.test(v)) add('Customers can place orders more easily.');
    if(/payment|pay/.test(v)) add('You can take payments in a clear, agreed way.');
    if(/contact|whatsapp|phone/.test(v)) add('Customers can contact you easily.');
    if(/gallery|photo/.test(v)) add('People can see your work/place before visiting.');
    if(/website|page|deliverable/.test(v)) add('Your business information is available online in one place.');
  }
  // generic if nothing confirmed
  if(benefits.length === 0){
    return [
      'Get faster and clearer price quotes.',
      'Avoid misunderstandings about what is included.',
      'Reduce surprise costs by confirming details early.'
    ];
  }
  // keep it short
  return benefits.slice(0,5);
}

function buildProfileQuestions(profile, items, contradictions, vagueFlags, source){
  const role = (profile && profile.role) || 'general';
  const domain = (profile && profile.domain) || 'general';
  const qs = [];
  const seen = new Set();
  const add = (q, sourceType, priority) => {
    const key = norm(q.text).replace(/[^a-z0-9]+/g,' ').trim();
    if(!key || seen.has(key)) return;
    // skip if already clearly asked by existing item text match? dedupe by key is enough
    seen.add(key);
    qs.push({ id: uid('q'), priority, priorityLabel: sourceType, text:q.text, because:q.because, reason:q.because, sourceIds:[], sourceItemId:null, sourceType, profileKey:q.key||null });
  };

  // Universal first, but never ask what the brief already confirms
  const confirmedCat = c => (items||[]).some(i=>i.status==='Confirmed' && (i.category===c));
  const confirmedLabel = re => (items||[]).some(i=>i.status==='Confirmed' && re.test(i.label||''));
  const sourceText = String(source || (items||[]).map(i=> (i.evidence && i.evidence.quote) || '').join(' '));
  const suppress = {
    budget: confirmedCat('budget'),
    deadline: confirmedCat('date'),
    approver: confirmedLabel(/approval|primary contact/i),
    done: confirmedCat('done_criteria'),
    content_owner: confirmedLabel(/content responsibility/i)
  };
  for(const q of universalQuestions()){ if(!suppress[q.key]) add(q, 'universal', 1); }
  // Domain next
  const menuReady = hasMenuReadyEvidence(sourceText);
  const deliveryIntent = hasDeliveryIntent(sourceText);
  const deliveryAreaKnown = hasDeliveryAreaEvidence(sourceText);
  for(const q of domainQuestions(domain)){
    if(q.key === 'menu_ready' && menuReady) continue;
    if(q.key === 'delivery_area' && (!deliveryIntent || deliveryAreaKnown)) continue;
    add(q, 'domain', 2);
  }
  // Role next
  for(const q of roleQuestions(role)) add(q, 'role', 3);

  // But we must also keep existing defect-based questions (missing/unclear/contradiction/vague) de-duped and useful.
  // We'll merge: universal/domain/role are the profile layer; existing defect questions appended after, de-duped.
  return { role, domain, profileLayer: qs };
}

function mergeProfileQuestions(existingQuestions, profileLayer){
  const seen = new Set();
  const out = [];
  const normKey = (t)=>String(t||'').toLowerCase().replace(/[^a-z0-9]+/g,' ').trim();
  for(const q of profileLayer){ const k=normKey(q.text); if(k && !seen.has(k)){ seen.add(k); out.push(q);} }
  for(const q of (existingQuestions||[])){ const k=normKey(q.text); if(k && !seen.has(k)){ seen.add(k); out.push({...q, sourceType:q.sourceType||'detail'});} }
  return out.map((q,i)=>({ ...q, index:i+1 }));
}

module.exports = { ROLES, DOMAINS, buildProfileQuestions, mergeProfileQuestions, buildChecklist, buildGiveUs, buildBenefits };
