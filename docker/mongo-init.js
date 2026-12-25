// =============================================================================
// strata Local MongoDB Seed Dataset
// Seeds `analytics_demo` and `storefront_demo` with rich BSON types
// (ObjectId, Date, NumberDecimal, nested subdocuments, arrays, sparse fields)
// =============================================================================

const now = Date.now();
const daysAgo = (days, extraHours = 0) =>
  new Date(now - (days * 24 + extraHours) * 60 * 60 * 1000);

// -----------------------------------------------------------------------------
// Database 1: analytics_demo
// -----------------------------------------------------------------------------
const analyticsDb = db.getSiblingDB("analytics_demo");

// 1. customers (25 docs)
const customerProfiles = [
  { name: "Elena Rostova", email: "elena@northstar.io", tier: "enterprise", ltv: "18450.50", company: "Northstar Commerce", phone: "+1-212-555-0141", city: "New York", state: "NY", country: "US", currency: "USD", theme: "dark", locale: "en-US", active: true, referral: "PARTNER-NS", risk: 0.08 },
  { name: "Marcus Chen", email: "marcus@northstar.io", tier: "enterprise", ltv: "12390.00", company: "Northstar Commerce", phone: "+1-415-555-0192", city: "San Francisco", state: "CA", country: "US", currency: "USD", theme: "dark", locale: "en-US", active: true },
  { name: "Lukas Meyer", email: "lukas@veridianlabs.dev", tier: "pro", ltv: "6420.75", company: "Veridian Labs", phone: "+49-30-5550199", city: "Berlin", state: "BE", country: "DE", currency: "EUR", theme: "dark", locale: "de-DE", active: true, risk: 0.14 },
  { name: "Sofia Lindqvist", email: "sofia@veridianlabs.dev", tier: "pro", ltv: "4890.25", company: "Veridian Labs", city: "Stockholm", state: "AB", country: "SE", currency: "EUR", theme: "system", locale: "sv-SE", active: true },
  { name: "Rachel Kim", email: "rachel@copperlinesupply.com", tier: "enterprise", ltv: "24110.90", company: "Copperline Supply", phone: "+1-312-555-0174", city: "Chicago", state: "IL", country: "US", currency: "USD", theme: "light", locale: "en-US", active: true, referral: "DIRECT-ENT", risk: 0.05 },
  { name: "Omar Farooq", email: "omar@copperlinesupply.com", tier: "pro", ltv: "7315.40", company: "Copperline Supply", phone: "+1-312-555-0188", city: "Chicago", state: "IL", country: "US", currency: "USD", theme: "dark", locale: "en-US", active: true },
  { name: "Mei Tanaka", email: "mei@solishardware.co", tier: "pro", ltv: "9150.00", company: "Solis Hardware", phone: "+1-213-555-0115", city: "Los Angeles", state: "CA", country: "US", currency: "USD", theme: "dark", locale: "en-US", active: true, referral: "MAKER-2025" },
  { name: "Oliver Wright", email: "oliver@harbordigital.uk", tier: "pro", ltv: "5280.60", company: "Harbor Digital", phone: "+44-20-7946-0112", city: "London", state: "LND", country: "GB", currency: "GBP", theme: "light", locale: "en-GB", active: true, risk: 0.22 },
  { name: "Amara Osei", email: "amara@harbordigital.uk", tier: "free", ltv: "640.00", company: "Harbor Digital", city: "Manchester", state: "MAN", country: "GB", currency: "GBP", theme: "dark", locale: "en-GB", active: true },
  { name: "Sara Park", email: "sara@kestrel.studio", tier: "pro", ltv: "4125.80", company: "Kestrel Studio", phone: "+65-6555-0148", city: "Singapore", state: "SG", country: "SG", currency: "USD", theme: "dark", locale: "en-SG", active: true, referral: "APAC-LAUNCH" },

  { name: "Ethan Brooks", email: "ethan@kestrel.studio", tier: "free", ltv: "312.50", city: "Sydney", state: "NSW", country: "AU", currency: "USD", theme: "system", locale: "en-AU", active: true, risk: 0.45 },
  { name: "Victoria Rossi", email: "victoria@meridianretail.com", tier: "enterprise", ltv: "19870.00", company: "Meridian Retail", phone: "+1-718-555-0133", city: "Brooklyn", state: "NY", country: "US", currency: "USD", theme: "dark", locale: "en-US", active: true, risk: 0.07 },
  { name: "Benjamin Cho", email: "benjamin@meridianretail.com", tier: "pro", ltv: "5510.15", company: "Meridian Retail", phone: "+1-201-555-0164", city: "Jersey City", state: "NJ", country: "US", currency: "USD", theme: "dark", locale: "en-US", active: true },
  { name: "Maya Thompson", email: "maya@pinecrestgoods.com", tier: "free", ltv: "890.00", company: "Pinecrest Goods", city: "Vancouver", state: "BC", country: "CA", currency: "USD", theme: "light", locale: "en-CA", active: true },
  { name: "Mateo Silva", email: "mateo.silva@andestech.cl", tier: "pro", ltv: "3760.45", company: "Andes Tech", phone: "+56-2-5550-129", city: "Santiago", state: "RM", country: "CL", currency: "USD", theme: "dark", locale: "es-CL", active: true, referral: "LATAM-DEV" },
  { name: "Camila Ferreira", email: "camila@riocommerce.br", tier: "pro", ltv: "4410.00", company: "Rio Commerce", city: "Sao Paulo", state: "SP", country: "BR", currency: "USD", theme: "light", locale: "pt-BR", active: true, risk: 0.31 },
  { name: "Kenji Watanabe", email: "kenji@shibuya-works.jp", tier: "enterprise", ltv: "15240.30", company: "Shibuya Works", phone: "+81-3-5555-0190", city: "Tokyo", state: "13", country: "JP", currency: "USD", theme: "dark", locale: "ja-JP", active: true },
  { name: "Ananya Sharma", email: "ananya@solishardware.co", tier: "pro", ltv: "3290.00", company: "Solis Hardware", phone: "+91-80-5550-144", city: "Bengaluru", state: "KA", country: "IN", currency: "USD", theme: "light", locale: "en-IN", active: true },
  { name: "Claire Dubois", email: "claire@atelier-dubois.fr", tier: "free", ltv: "420.00", city: "Paris", state: "IDF", country: "FR", currency: "EUR", theme: "light", locale: "fr-FR", active: false, risk: 0.82 },
  { name: "Tomas Novak", email: "tomas@veridianlabs.dev", tier: "pro", ltv: "2940.90", company: "Veridian Labs", city: "Prague", state: "PR", country: "CZ", currency: "EUR", theme: "dark", locale: "cs-CZ", active: true },

  { name: "Priya Nair", email: "priya@northstar.io", tier: "pro", ltv: "6120.00", company: "Northstar Commerce", phone: "+1-646-555-0122", city: "New York", state: "NY", country: "US", currency: "USD", theme: "light", locale: "en-US", active: true },
  { name: "David Okonkwo", email: "david.okonkwo@freelance.io", tier: "free", ltv: "189.00", city: "London", state: "LND", country: "GB", currency: "GBP", theme: "dark", locale: "en-GB", active: true, risk: 0.58 },
  { name: "Jennifer Walsh", email: "jennifer@copperlinesupply.com", tier: "pro", ltv: "3880.20", company: "Copperline Supply", phone: "+1-303-555-0155", city: "Denver", state: "CO", country: "US", currency: "USD", theme: "light", locale: "en-US", active: true },
  { name: "Noah Patel", email: "noah.patel@indiecraft.co", tier: "free", ltv: "0.00", city: "Bristol", state: "BST", country: "GB", currency: "GBP", theme: "system", locale: "en-GB", active: false, risk: 0.91 },
  { name: "Alex Rivera", email: "alex.rivera@independent.dev", tier: "free", ltv: "249.00", city: "Austin", state: "TX", country: "US", currency: "USD", theme: "dark", locale: "en-US", active: true, referral: "OSS-COMMUNITY" }
];

const customerIds = customerProfiles.map(() => new ObjectId());

const customerDocs = customerProfiles.map((p, idx) => {
  const doc = {
    _id: customerIds[idx],
    email: p.email,
    fullName: p.name,
    tier: p.tier,
    isActive: p.active,
    lifetimeValue: NumberDecimal(p.ltv),
    preferences: {
      theme: p.theme,
      currency: p.currency,
      locale: p.locale,
      notifications: {
        email: true,
        sms: Boolean(p.phone) && idx % 2 === 0,
        productUpdates: idx % 3 !== 0
      }
    },
    addresses: [
      {
        label: "Primary",
        line1: `${120 + idx * 17} Market Street`,
        city: p.city,
        state: p.state,
        postalCode: `${10001 + idx * 111}`,
        country: p.country,
        isDefault: true
      }
    ],
    tags: [p.tier, p.country.toLowerCase(), p.active ? "active" : "churned"],
    createdAt: daysAgo(240 - idx * 8, idx % 12)
  };

  // Add second address for ~40% of customers
  if (idx % 5 === 0 || idx % 5 === 2) {
    doc.addresses.push({
      label: "Billing",
      line1: `${500 + idx * 10} Commerce Blvd, Suite ${idx + 10}`,
      city: p.city,
      state: p.state,
      postalCode: `${10001 + idx * 111}`,
      country: p.country,
      isDefault: false
    });
  }

  // Sparse / optional fields to exercise the Schema Analyzer
  if (p.company) doc.company = p.company;
  if (p.phone) doc.phone = p.phone;
  if (p.referral) doc.referralCode = p.referral;
  if (p.risk !== undefined) doc.churnRiskScore = p.risk;
  if (idx % 6 === 0) doc.notes = null;
  if (idx % 7 !== 0) {
    doc.lastSeenAt = daysAgo(idx % 14, (idx * 3) % 24);
  }

  return doc;
});

analyticsDb.customers.insertMany(customerDocs);

// 2. events (60 docs across 7 event types)
const eventTypes = [
  "page_view",
  "search_performed",
  "add_to_cart",
  "checkout_started",
  "purchase_completed",
  "feature_used",
  "api_error"
];
const devices = [
  { os: "macOS 15", browser: "Chrome 132", isMobile: false, viewport: { width: 1728, height: 1117 } },
  { os: "Windows 11", browser: "Edge 132", isMobile: false, viewport: { width: 1920, height: 1080 } },
  { os: "iOS 18", browser: "Safari 18", isMobile: true, viewport: { width: 393, height: 852 } },
  { os: "Ubuntu 24.04", browser: "Firefox 134", isMobile: false, viewport: { width: 2560, height: 1440 } },
  { os: "Android 15", browser: "Chrome 132", isMobile: true, viewport: { width: 412, height: 915 } }
];
const geos = [
  { country: "US", city: "New York", timezone: "America/New_York" },
  { country: "US", city: "San Francisco", timezone: "America/Los_Angeles" },
  { country: "DE", city: "Berlin", timezone: "Europe/Berlin" },
  { country: "GB", city: "London", timezone: "Europe/London" },
  { country: "SG", city: "Singapore", timezone: "Asia/Singapore" },
  { country: "JP", city: "Tokyo", timezone: "Asia/Tokyo" },
  { country: "BR", city: "Sao Paulo", timezone: "America/Sao_Paulo" },
  { country: "IN", city: "Bengaluru", timezone: "Asia/Kolkata" }
];
const searchQueries = ["5k monitor", "mechanical keyboard", "thunderbolt dock", "usb-c mic", "oled ultrawide", "felt desk mat"];
const featureNames = ["sql_autocomplete", "schema_analyzer", "aggregation_builder", "csv_export", "explain_plan", "saved_queries"];
const pagePaths = ["/catalog", "/products/kestrel-75", "/products/northstar-5k", "/checkout", "/dashboard", "/pricing"];

const eventDocs = [];
for (let i = 0; i < 60; i++) {
  const eventType = eventTypes[i % eventTypes.length];
  const device = devices[i % devices.length];
  const isAnonymous = i % 5 === 4;

  let properties;
  switch (eventType) {
    case "page_view":
      properties = {
        path: pagePaths[i % pagePaths.length],
        referrer: i % 2 === 0 ? "https://github.com" : "direct",
        loadTimeMs: 140 + (i * 19) % 420
      };
      break;
    case "search_performed":
      properties = {
        query: searchQueries[i % searchQueries.length],
        resultsCount: 3 + (i % 14),
        filters: { inStockOnly: i % 2 === 0, maxPrice: 500 + (i % 4) * 250 }
      };
      break;
    case "add_to_cart":
      properties = {
        sku: `KEY-00${(i % 3) + 1}`,
        quantity: (i % 2) + 1,
        unitPrice: NumberDecimal((69 + (i % 5) * 45).toFixed(2))
      };
      break;
    case "checkout_started":
      properties = {
        cartItemCount: 1 + (i % 4),
        cartTotal: NumberDecimal((129 + (i % 6) * 85.5).toFixed(2)),
        couponApplied: i % 3 === 0 ? "STUDIO10" : null
      };
      break;
    case "purchase_completed":
      properties = {
        orderRef: `MORD-${202501 + i}`,
        revenue: NumberDecimal((189 + (i % 7) * 140.25).toFixed(2)),
        currency: i % 4 === 0 ? "EUR" : "USD",
        paymentMethod: i % 2 === 0 ? "card" : "apple_pay"
      };
      break;
    case "feature_used":
      properties = {
        feature: featureNames[i % featureNames.length],
        durationMs: 320 + (i * 47) % 4500,
        engine: i % 2 === 0 ? "postgres" : "mongodb"
      };
      break;
    case "api_error":
      properties = {
        endpoint: i % 2 === 0 ? "/api/db/mongo/query" : "/api/db/postgres/browse",
        statusCode: i % 3 === 0 ? 504 : 400,
        errorCode: i % 3 === 0 ? "QUERY_TIMEOUT" : "VALIDATION_ERROR",
        latencyMs: 850 + (i * 130) % 3200
      };
      break;
  }

  const doc = {
    _id: new ObjectId(),
    eventType,
    sessionId: `sess_${String(1000 + Math.floor(i / 2))}`,
    timestamp: daysAgo(Math.floor(i / 2), (i * 5) % 24),
    device,
    properties,
    tags: [eventType, device.isMobile ? "mobile" : "desktop"]
  };

  if (!isAnonymous) {
    doc.userId = customerIds[i % customerIds.length];
  }
  if (i % 7 !== 0) {
    doc.geo = geos[i % geos.length];
  }

  eventDocs.push(doc);
}

analyticsDb.events.insertMany(eventDocs);

// 3. orders (30 docs — ideal for $match / $group / $unwind aggregations)
const orderCatalogItems = [
  { sku: "KEY-001", name: "Kestrel 75% Mechanical Keyboard", category: "workspace", price: 189.00 },
  { sku: "KEY-002", name: "Solis Low-Profile Split Keyboard", category: "workspace", price: 249.00 },
  { sku: "AUD-001", name: "Meridian ANC Studio Headphones", category: "audio", price: 329.00 },
  { sku: "AUD-002", name: "Veridian USB-C Condenser Mic", category: "audio", price: 149.00 },
  { sku: "DSP-001", name: "Northstar 27\" 5K Creator Monitor", category: "electronics", price: 1199.00 },
  { sku: "DSP-002", name: "Northstar 34\" Ultrawide OLED", category: "electronics", price: 949.00 },
  { sku: "WRK-001", name: "Walnut Dual-Monitor Desk Shelf", category: "workspace", price: 165.00 },
  { sku: "ACC-001", name: "Thunderbolt 4 Pro Dock", category: "accessories", price: 299.00 },
  { sku: "ACC-002", name: "GaN 140W Travel Charger", category: "accessories", price: 99.00 },
  { sku: "SW-001", name: "strata Team Sync Annual", category: "software", price: 144.00 }
];
const regions = ["NA", "EU", "APAC", "LATAM"];
const statuses = ["delivered", "delivered", "delivered", "shipped", "paid", "pending", "refunded"];
const carriers = ["UPS", "FedEx", "DHL Express", "Royal Mail"];

const orderDocs = [];
for (let i = 0; i < 30; i++) {
  const itemCount = (i % 3) + 1;
  const items = [];
  let sum = 0;

  for (let j = 0; j < itemCount; j++) {
    const base = orderCatalogItems[(i * 2 + j) % orderCatalogItems.length];
    const quantity = j === 0 && i % 4 === 0 ? 2 : 1;
    const discountPct = i % 5 === 0 ? 10 : 0;
    const lineTotal = base.price * quantity * (1 - discountPct / 100);
    sum += lineTotal;

    items.push({
      sku: base.sku,
      name: base.name,
      category: base.category,
      quantity,
      unitPrice: NumberDecimal(base.price.toFixed(2)),
      discountPct
    });
  }

  const primaryCategory = items[0].category;
  const region = regions[i % regions.length];
  const status = statuses[i % statuses.length];
  const currency = region === "EU" ? "EUR" : "USD";
  const createdAt = daysAgo(29 - i, (i * 3) % 20);

  const doc = {
    _id: new ObjectId(),
    orderNumber: `MORD-2025-${String(2001 + i)}`,
    customerId: customerIds[i % customerIds.length],
    status,
    category: primaryCategory,
    region,
    currency,
    amount: NumberDecimal(sum.toFixed(2)),
    amountNumber: Number(sum.toFixed(2)),
    itemCount: items.reduce((acc, it) => acc + it.quantity, 0),
    items,
    createdAt
  };

  if (status !== "pending" && primaryCategory !== "software") {
    doc.shipping = {
      carrier: carriers[i % carriers.length],
      trackingNumber: `TRK-${region}-${880000 + i * 137}`,
      estimatedDelivery: new Date(createdAt.getTime() + 4 * 24 * 60 * 60 * 1000)
    };
  }
  if (i % 5 === 0) {
    doc.couponCode = "STUDIO10";
  }

  orderDocs.push(doc);
}

analyticsDb.orders.insertMany(orderDocs);

// Indexes on analytics_demo
analyticsDb.events.createIndex({ eventType: 1, timestamp: -1 });
analyticsDb.events.createIndex({ userId: 1, timestamp: -1 });
analyticsDb.events.createIndex({ "geo.country": 1, eventType: 1 });
analyticsDb.events.createIndex({ "properties.errorCode": 1 }, { sparse: true });

analyticsDb.customers.createIndex({ email: 1 }, { unique: true });
analyticsDb.customers.createIndex({ tier: 1, lifetimeValue: -1 });
analyticsDb.customers.createIndex(
  { fullName: "text", company: "text", email: "text" },
  { name: "customers_text_idx" }
);

analyticsDb.orders.createIndex({ region: 1, category: 1, createdAt: -1 });
analyticsDb.orders.createIndex({ customerId: 1, createdAt: -1 });
analyticsDb.orders.createIndex({ status: 1, createdAt: -1 });
analyticsDb.orders.createIndex({ "items.sku": 1 });

// -----------------------------------------------------------------------------
// Database 2: storefront_demo
// -----------------------------------------------------------------------------
const storefrontDb = db.getSiblingDB("storefront_demo");

const catalogRaw = [
  { sku: "KEY-001", title: "Kestrel 75% Mechanical Keyboard", category: "keyboards", brand: "Kestrel", price: "189.00", compareAt: "219.00", stock: 48, avg: 4.8, count: 142, tags: ["mechanical", "wireless", "hot-swap"], desc: "CNC aluminum 75% gasket-mounted wireless mechanical keyboard with QMK/VIA support.", dims: { weightGrams: 1240, widthMm: 324, depthMm: 138, heightMm: 31 }, warranty: 24 },
  { sku: "KEY-002", title: "Solis Low-Profile Split Keyboard", category: "keyboards", brand: "Solis", price: "249.00", stock: 22, avg: 4.7, count: 68, tags: ["ergonomic", "split", "low-profile"], desc: "Columnar staggered wireless split keyboard engineered for all-day ergonomic typing.", dims: { weightGrams: 680, widthMm: 290, depthMm: 120, heightMm: 18 }, warranty: 24 },
  { sku: "KEY-003", title: "PBT Dye-Sub Studio Keycap Set", category: "keyboards", brand: "Kestrel", price: "69.00", stock: 115, avg: 4.6, count: 210, tags: ["keycaps", "pbt", "cherry-profile"], desc: "142-key thick 1.6mm PBT keycap set with crisp dye-sublimated legends.", warranty: 12 },
  { sku: "AUD-001", title: "Meridian ANC Studio Headphones", category: "audio", brand: "Meridian", price: "329.00", compareAt: "379.00", stock: 34, avg: 4.9, count: 189, tags: ["anc", "wireless", "lossless"], desc: "Reference-grade adaptive noise cancelling headphones with 42-hour battery and USB-C lossless audio.", dims: { weightGrams: 275, widthMm: 168, depthMm: 86, heightMm: 198 }, warranty: 24 },
  { sku: "AUD-002", title: "Veridian USB-C Condenser Microphone", category: "audio", brand: "Veridian", price: "149.00", stock: 61, avg: 4.5, count: 94, tags: ["microphone", "usb-c", "podcast"], desc: "Broadcast cardioid condenser mic with hardware gain dial and zero-latency headphone monitoring.", dims: { weightGrams: 460, widthMm: 62, depthMm: 62, heightMm: 174 }, warranty: 24 },
  { sku: "AUD-003", title: "Compact Desktop DAC & Headphone Amp", category: "audio", brand: "Meridian", price: "199.00", stock: 19, avg: 4.8, count: 51, tags: ["dac", "balanced", "hi-fi"], desc: "Balanced 4.4mm desktop DAC/Amp powered by ESS Sabre silicon with stepped volume control.", dims: { weightGrams: 390, widthMm: 120, depthMm: 110, heightMm: 34 }, warranty: 24 },
  { sku: "DSP-001", title: "Northstar 27\" 5K Creator Monitor", category: "displays", brand: "Northstar", price: "1199.00", compareAt: "1299.00", stock: 12, avg: 4.9, count: 77, tags: ["5k", "thunderbolt", "creator"], desc: "218 PPI matte 5K IPS display with factory delta-E < 1 calibration and 96W Thunderbolt 4 hub.", dims: { weightGrams: 6100, widthMm: 614, depthMm: 182, heightMm: 462 }, warranty: 36 },
  { sku: "DSP-002", title: "Northstar 34\" Ultrawide OLED Monitor", category: "displays", brand: "Northstar", price: "949.00", stock: 8, avg: 4.7, count: 63, tags: ["oled", "ultrawide", "175hz"], desc: "Curved 3440x1440 QD-OLED ultrawide monitor with 0.03ms response time and built-in KVM.", dims: { weightGrams: 7400, widthMm: 812, depthMm: 240, heightMm: 510 }, warranty: 36 },
  { sku: "DSP-003", title: "Portable 16\" USB-C Travel Display", category: "displays", brand: "Northstar", price: "279.00", stock: 41, avg: 4.4, count: 85, tags: ["portable", "usb-c", "120hz"], desc: "Ultra-thin 2560x1600 120Hz portable display powered over a single USB-C cable.", dims: { weightGrams: 710, widthMm: 356, depthMm: 8, heightMm: 228 }, warranty: 12 },
  { sku: "WRK-001", title: "Walnut Dual-Monitor Desk Shelf", category: "workspace", brand: "Pinecrest", price: "165.00", stock: 53, avg: 4.8, count: 164, tags: ["walnut", "desk-setup", "ergonomic"], desc: "Hand-finished solid American walnut riser with concealed aluminum tray for audio interfaces.", dims: { weightGrams: 4200, widthMm: 1150, depthMm: 235, heightMm: 108 }, warranty: 60 },

  { sku: "WRK-002", title: "Pneumatic Articulating Monitor Arm", category: "workspace", brand: "Copperline", price: "129.00", stock: 74, avg: 4.6, count: 129, tags: ["vesa", "monitor-arm", "aluminum"], desc: "Counterbalanced gas-spring monitor arm supporting displays up to 12kg with internal cable routing.", dims: { weightGrams: 3100, widthMm: 120, depthMm: 520, heightMm: 480 }, warranty: 60 },
  { sku: "WRK-003", title: "Precision LED Task Light Bar", category: "workspace", brand: "Solis", price: "89.00", compareAt: "109.00", stock: 88, avg: 4.7, count: 204, tags: ["lighting", "cri-96", "desk-lamp"], desc: "Zero-glare asymmetric LED monitor light bar with weighted rotary wireless dimmer puck.", dims: { weightGrams: 510, widthMm: 450, depthMm: 92, heightMm: 65 }, warranty: 24 },
  { sku: "WRK-004", title: "Merino Wool Felt Desk Mat (Large)", category: "workspace", brand: "Pinecrest", price: "54.00", stock: 140, avg: 4.5, count: 312, tags: ["felt", "desk-mat", "wool"], desc: "Soft 3mm German merino wool felt desk pad with natural cork anti-slip backing." },
  { sku: "ACC-001", title: "Thunderbolt 4 Pro Dock (16-Port)", category: "accessories", brand: "Copperline", price: "299.00", stock: 29, avg: 4.8, count: 118, tags: ["thunderbolt-4", "dock", "2.5gbe"], desc: "Single-cable desktop expansion with 98W charging, 2.5GbE Ethernet, UHS-II SD, and dual 4K output.", dims: { weightGrams: 640, widthMm: 204, depthMm: 82, heightMm: 28 }, warranty: 24 },
  { sku: "ACC-002", title: "GaN 140W 4-Port Travel Charger", category: "accessories", brand: "Solis", price: "99.00", compareAt: "119.00", stock: 96, avg: 4.7, count: 267, tags: ["gan", "pd-3.1", "travel"], desc: "Compact 140W USB-C PD 3.1 GaN charger capable of fast-charging a 16-inch laptop and phone simultaneously.", dims: { weightGrams: 265, widthMm: 73, depthMm: 73, heightMm: 30 }, warranty: 24 },
  { sku: "ACC-003", title: "Braided USB4 240W Cable (2m)", category: "accessories", brand: "Copperline", price: "34.00", stock: 210, avg: 4.9, count: 405, tags: ["usb4", "240w", "cable"], desc: "40Gbps data, 8K video, and 240W EPR charging in a supple tangle-free braided jacket.", warranty: 36 },
  { sku: "ACC-004", title: "NVMe Rugged Enclosure (40Gbps)", category: "accessories", brand: "Copperline", price: "119.00", stock: 44, avg: 4.6, count: 91, tags: ["nvme", "usb4", "storage"], desc: "Tool-free finned CNC aluminum USB4 NVMe SSD enclosure delivering sustained 3,100 MB/s transfers.", dims: { weightGrams: 185, widthMm: 108, depthMm: 52, heightMm: 16 }, warranty: 24 },
  { sku: "SW-001", title: "strata Team Sync Annual License", category: "software", brand: "strata", price: "144.00", stock: 999, avg: 4.9, count: 54, tags: ["saas", "team", "database-gui"], desc: "Encrypted team connection sync, shared query libraries, and priority support for up to 5 seats." },
  { sku: "SW-002", title: "strata Enterprise Audit Add-on", category: "software", brand: "strata", price: "480.00", stock: 999, avg: 5.0, count: 19, tags: ["enterprise", "sso", "compliance"], desc: "SAML SSO, immutable query audit trails, and 365-day SOC 2 compliance exports." },
  { sku: "ACC-005", title: "Magnetic Cable Organizer Bar", category: "accessories", brand: "Pinecrest", price: "29.00", stock: 0, avg: 4.2, count: 38, tags: ["magnetic", "cable-management"], desc: "Weighted anodized aluminum cable anchor with five magnetic clips for clean desk routing." }
];

const catalogDocs = catalogRaw.map((item, idx) => {
  const slug = item.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

  const fiveStar = Math.round(item.count * 0.72);
  const fourStar = Math.round(item.count * 0.18);
  const threeStar = Math.round(item.count * 0.06);
  const twoStar = Math.round(item.count * 0.02);
  const oneStar = Math.max(0, item.count - fiveStar - fourStar - threeStar - twoStar);

  const variants =
    item.category === "software"
      ? [
          { sku: `${item.sku}-STD`, label: "Standard (5 Seats)", color: "digital", priceDelta: NumberDecimal("0.00"), stock: 999 },
          { sku: `${item.sku}-PLUS`, label: "Plus (15 Seats)", color: "digital", priceDelta: NumberDecimal("180.00"), stock: 999 }
        ]
      : [
          { sku: `${item.sku}-OBS`, label: "Obsidian Black", color: "#18181b", priceDelta: NumberDecimal("0.00"), stock: Math.ceil(item.stock * 0.6) },
          { sku: `${item.sku}-SLV`, label: "Anodized Silver", color: "#d4d4d8", priceDelta: NumberDecimal("10.00"), stock: Math.floor(item.stock * 0.4) }
        ];

  const doc = {
    _id: new ObjectId(),
    sku: item.sku,
    title: item.title,
    slug,
    category: item.category,
    brand: item.brand,
    description: item.desc,
    price: NumberDecimal(item.price),
    currency: "USD",
    inStock: item.stock > 0,
    inventoryCount: item.stock,
    variants,
    ratings: {
      average: item.avg,
      count: item.count,
      distribution: {
        "5": fiveStar,
        "4": fourStar,
        "3": threeStar,
        "2": twoStar,
        "1": oneStar
      }
    },
    tags: item.tags,
    createdAt: daysAgo(180 - idx * 6, idx % 10),
    updatedAt: daysAgo(idx % 12, idx % 6)
  };

  if (item.compareAt) doc.compareAtPrice = NumberDecimal(item.compareAt);
  if (item.dims) doc.dimensions = item.dims;
  if (item.warranty) doc.warrantyMonths = item.warranty;

  return doc;
});

storefrontDb.catalog.insertMany(catalogDocs);

// Indexes on storefront_demo
storefrontDb.catalog.createIndex({ sku: 1 }, { unique: true });
storefrontDb.catalog.createIndex({ category: 1, inStock: 1, price: 1 });
storefrontDb.catalog.createIndex(
  { title: "text", description: "text", tags: "text" },
  { name: "catalog_text_idx" }
);

print(
  `Seeded analytics_demo (customers=${analyticsDb.customers.countDocuments()}, events=${analyticsDb.events.countDocuments()}, orders=${analyticsDb.orders.countDocuments()}) and storefront_demo (catalog=${storefrontDb.catalog.countDocuments()}).`
);
