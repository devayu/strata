-- =============================================================================
-- strata Local PostgreSQL Seed Dataset (commerce_demo)
-- Rich SaaS + E-commerce fixture across `public` and `analytics` schemas
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS analytics;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
CREATE TYPE public.order_status AS ENUM (
  'pending',
  'paid',
  'shipped',
  'delivered',
  'refunded'
);

-- -----------------------------------------------------------------------------
-- Tables (public schema)
-- -----------------------------------------------------------------------------
CREATE TABLE public.organizations (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  plan TEXT NOT NULL CHECK (plan IN ('free', 'starter', 'growth', 'enterprise')),
  billing_email TEXT NOT NULL,
  seat_limit INTEGER NOT NULL DEFAULT 5 CHECK (seat_limit > 0),
  settings JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.users (
  id SERIAL PRIMARY KEY,
  organization_id INTEGER REFERENCES public.organizations(id) ON DELETE SET NULL,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'analyst', 'member', 'viewer')),
  job_title TEXT,
  metadata JSONB,
  last_login_at TIMESTAMPTZ,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.products (
  id SERIAL PRIMARY KEY,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  price_cents INTEGER NOT NULL CHECK (price_cents >= 0),
  stock INTEGER NOT NULL DEFAULT 0 CHECK (stock >= 0),
  tags TEXT[] NOT NULL DEFAULT '{}',
  specs JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_published BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.orders (
  id SERIAL PRIMARY KEY,
  order_number TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  status public.order_status NOT NULL DEFAULT 'pending',
  total_cents INTEGER NOT NULL DEFAULT 0 CHECK (total_cents >= 0),
  currency CHAR(3) NOT NULL DEFAULT 'USD',
  shipping_address JSONB,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE public.order_items (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL REFERENCES public.orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES public.products(id) ON DELETE RESTRICT,
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  discount_cents INTEGER NOT NULL DEFAULT 0 CHECK (discount_cents >= 0)
);

-- -----------------------------------------------------------------------------
-- Tables & Views (analytics schema)
-- -----------------------------------------------------------------------------
CREATE TABLE analytics.audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id INTEGER REFERENCES public.organizations(id) ON DELETE SET NULL,
  actor_user_id INTEGER REFERENCES public.users(id) ON DELETE SET NULL,
  event_type TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT,
  ip_address INET,
  user_agent TEXT,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE VIEW analytics.daily_revenue AS
SELECT
  (o.created_at AT TIME ZONE 'UTC')::date AS revenue_date,
  COUNT(*)::integer AS order_count,
  COUNT(*) FILTER (WHERE o.status IN ('paid', 'shipped', 'delivered'))::integer AS completed_orders,
  COUNT(*) FILTER (WHERE o.status = 'refunded')::integer AS refunded_orders,
  COUNT(*) FILTER (WHERE o.status = 'pending')::integer AS pending_orders,
  COALESCE(SUM(o.total_cents) FILTER (WHERE o.status <> 'pending'), 0)::bigint AS gross_revenue_cents,
  COALESCE(SUM(o.total_cents) FILTER (WHERE o.status = 'refunded'), 0)::bigint AS refunded_cents,
  COALESCE(SUM(o.total_cents) FILTER (WHERE o.status IN ('paid', 'shipped', 'delivered')), 0)::bigint AS net_revenue_cents,
  COALESCE(ROUND(AVG(o.total_cents) FILTER (WHERE o.status IN ('paid', 'shipped', 'delivered'))), 0)::bigint AS avg_order_value_cents,
  COUNT(DISTINCT o.user_id)::integer AS unique_customers
FROM public.orders o
GROUP BY (o.created_at AT TIME ZONE 'UTC')::date
ORDER BY revenue_date DESC;

-- -----------------------------------------------------------------------------
-- Seed: public.organizations (8 rows)
-- -----------------------------------------------------------------------------
INSERT INTO public.organizations (slug, name, plan, billing_email, seat_limit, settings, created_at, updated_at) VALUES
  (
    'northstar-commerce',
    'Northstar Commerce Inc.',
    'enterprise',
    'billing@northstar.io',
    100,
    '{"sso": true, "region": "us-east-1", "webhookRetries": 5, "features": ["audit_export", "custom_roles", "dedicated_pool"], "currency": "USD"}'::jsonb,
    NOW() - INTERVAL '320 days',
    NOW() - INTERVAL '2 days'
  ),
  (
    'veridian-labs',
    'Veridian Labs',
    'growth',
    'finance@veridianlabs.dev',
    25,
    '{"sso": true, "region": "eu-west-1", "webhookRetries": 3, "features": ["audit_export", "slack_alerts"], "currency": "EUR"}'::jsonb,
    NOW() - INTERVAL '260 days',
    NOW() - INTERVAL '5 days'
  ),
  (
    'copperline-supply',
    'Copperline Supply Co.',
    'enterprise',
    'ap@copperlinesupply.com',
    75,
    '{"sso": true, "region": "us-west-2", "webhookRetries": 5, "features": ["audit_export", "custom_roles", "erp_sync"], "currency": "USD"}'::jsonb,
    NOW() - INTERVAL '210 days',
    NOW() - INTERVAL '1 day'
  ),
  (
    'solis-hardware',
    'Solis Hardware Studio',
    'growth',
    'ops@solishardware.co',
    20,
    '{"sso": false, "region": "us-east-1", "webhookRetries": 3, "features": ["slack_alerts", "inventory_webhooks"], "currency": "USD"}'::jsonb,
    NOW() - INTERVAL '185 days',
    NOW() - INTERVAL '9 days'
  ),
  (
    'harbor-digital',
    'Harbor Digital Retail',
    'starter',
    'accounts@harbordigital.uk',
    10,
    '{"sso": false, "region": "eu-west-2", "webhookRetries": 2, "features": ["slack_alerts"], "currency": "GBP"}'::jsonb,
    NOW() - INTERVAL '140 days',
    NOW() - INTERVAL '14 days'
  ),
  (
    'kestrel-studio',
    'Kestrel Design Studio',
    'starter',
    'hello@kestrel.studio',
    10,
    '{"sso": false, "region": "ap-southeast-1", "webhookRetries": 2, "features": ["email_digests"], "currency": "USD"}'::jsonb,
    NOW() - INTERVAL '110 days',
    NOW() - INTERVAL '18 days'
  ),
  (
    'meridian-retail',
    'Meridian Retail Group',
    'growth',
    'billing@meridianretail.com',
    30,
    '{"sso": true, "region": "us-central-1", "webhookRetries": 4, "features": ["audit_export", "multi_warehouse"], "currency": "USD"}'::jsonb,
    NOW() - INTERVAL '88 days',
    NOW() - INTERVAL '3 days'
  ),
  (
    'pinecrest-goods',
    'Pinecrest Outdoor Goods',
    'free',
    'founder@pinecrestgoods.com',
    5,
    '{"sso": false, "region": "us-west-2", "webhookRetries": 1, "features": [], "currency": "USD"}'::jsonb,
    NOW() - INTERVAL '42 days',
    NOW() - INTERVAL '6 days'
  );

-- -----------------------------------------------------------------------------
-- Seed: public.users (25 rows — includes NULLs for testing nullable fields)
-- -----------------------------------------------------------------------------
INSERT INTO public.users (organization_id, email, full_name, role, job_title, metadata, last_login_at, is_active, created_at) VALUES
  (1, 'elena.rostova@northstar.io', 'Elena Rostova', 'owner', 'VP of Engineering', '{"timezone": "America/New_York", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '2 hours', TRUE, NOW() - INTERVAL '319 days'),
  (1, 'marcus.chen@northstar.io', 'Marcus Chen', 'admin', 'Staff Data Engineer', '{"timezone": "America/Los_Angeles", "theme": "dark", "mfa": true, "shortcuts": "vim"}'::jsonb, NOW() - INTERVAL '5 hours', TRUE, NOW() - INTERVAL '300 days'),
  (1, 'priya.nair@northstar.io', 'Priya Nair', 'analyst', 'Senior BI Analyst', '{"timezone": "America/New_York", "theme": "light", "mfa": true}'::jsonb, NOW() - INTERVAL '1 day', TRUE, NOW() - INTERVAL '280 days'),
  (1, 'david.okonkwo@northstar.io', 'David Okonkwo', 'member', 'Backend Engineer', '{"timezone": "Europe/London", "theme": "dark", "mfa": false}'::jsonb, NOW() - INTERVAL '3 days', TRUE, NOW() - INTERVAL '240 days'),
  (1, 'hannah.alvarez@northstar.io', 'Hannah Alvarez', 'viewer', NULL, NULL, NULL, FALSE, NOW() - INTERVAL '200 days'),

  (2, 'lukas.meyer@veridianlabs.dev', 'Lukas Meyer', 'owner', 'CTO', '{"timezone": "Europe/Berlin", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '4 hours', TRUE, NOW() - INTERVAL '259 days'),
  (2, 'sofia.lindqvist@veridianlabs.dev', 'Sofia Lindqvist', 'admin', 'Product Lead', '{"timezone": "Europe/Stockholm", "theme": "system", "mfa": true}'::jsonb, NOW() - INTERVAL '9 hours', TRUE, NOW() - INTERVAL '245 days'),
  (2, 'tomas.novak@veridianlabs.dev', 'Tomas Novak', 'analyst', 'Analytics Engineer', '{"timezone": "Europe/Prague", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '2 days', TRUE, NOW() - INTERVAL '210 days'),
  (2, 'claire.dubois@veridianlabs.dev', 'Claire Dubois', 'member', 'Frontend Developer', NULL, NOW() - INTERVAL '12 days', TRUE, NOW() - INTERVAL '175 days'),

  (3, 'rachel.kim@copperlinesupply.com', 'Rachel Kim', 'owner', 'Chief Operating Officer', '{"timezone": "America/Chicago", "theme": "light", "mfa": true}'::jsonb, NOW() - INTERVAL '6 hours', TRUE, NOW() - INTERVAL '209 days'),
  (3, 'omar.farooq@copperlinesupply.com', 'Omar Farooq', 'admin', 'Supply Chain Director', '{"timezone": "America/Chicago", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '1 day', TRUE, NOW() - INTERVAL '195 days'),
  (3, 'jennifer.walsh@copperlinesupply.com', 'Jennifer Walsh', 'analyst', 'Demand Planner', '{"timezone": "America/Denver", "theme": "light", "mfa": false}'::jsonb, NOW() - INTERVAL '4 days', TRUE, NOW() - INTERVAL '160 days'),
  (3, 'carlos.mendez@copperlinesupply.com', 'Carlos Mendez', 'member', 'Warehouse Ops Lead', '{"timezone": "America/Phoenix", "theme": "dark", "mfa": true}'::jsonb, NULL, FALSE, NOW() - INTERVAL '150 days'),

  (4, 'mei.tanaka@solishardware.co', 'Mei Tanaka', 'owner', 'Founder & CEO', '{"timezone": "America/Los_Angeles", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '3 hours', TRUE, NOW() - INTERVAL '184 days'),
  (4, 'liam.gallagher@solishardware.co', 'Liam Gallagher', 'admin', 'Hardware PM', '{"timezone": "America/Los_Angeles", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '20 hours', TRUE, NOW() - INTERVAL '165 days'),
  (4, 'ananya.sharma@solishardware.co', 'Ananya Sharma', 'member', 'Industrial Designer', '{"timezone": "Asia/Kolkata", "theme": "light", "mfa": false}'::jsonb, NOW() - INTERVAL '6 days', TRUE, NOW() - INTERVAL '120 days'),

  (5, 'oliver.wright@harbordigital.uk', 'Oliver Wright', 'owner', 'Managing Director', '{"timezone": "Europe/London", "theme": "light", "mfa": true}'::jsonb, NOW() - INTERVAL '8 hours', TRUE, NOW() - INTERVAL '139 days'),
  (5, 'amara.osei@harbordigital.uk', 'Amara Osei', 'analyst', 'Ecommerce Manager', '{"timezone": "Europe/London", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '2 days', TRUE, NOW() - INTERVAL '118 days'),
  (5, 'noah.patel@harbordigital.uk', 'Noah Patel', 'viewer', NULL, NULL, NULL, TRUE, NOW() - INTERVAL '95 days'),

  (6, 'sara.park@kestrel.studio', 'Sara Park', 'owner', 'Creative Director', '{"timezone": "Asia/Singapore", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '14 hours', TRUE, NOW() - INTERVAL '109 days'),
  (6, 'ethan.brooks@kestrel.studio', 'Ethan Brooks', 'member', 'Design Technologist', '{"timezone": "Australia/Sydney", "theme": "system", "mfa": false}'::jsonb, NOW() - INTERVAL '5 days', TRUE, NOW() - INTERVAL '90 days'),

  (7, 'victoria.rossi@meridianretail.com', 'Victoria Rossi', 'owner', 'VP of Commerce', '{"timezone": "America/New_York", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '1 hour', TRUE, NOW() - INTERVAL '87 days'),
  (7, 'benjamin.cho@meridianretail.com', 'Benjamin Cho', 'admin', 'Platform Architect', '{"timezone": "America/New_York", "theme": "dark", "mfa": true}'::jsonb, NOW() - INTERVAL '7 hours', TRUE, NOW() - INTERVAL '75 days'),

  (8, 'maya.thompson@pinecrestgoods.com', 'Maya Thompson', 'owner', 'Co-Founder', '{"timezone": "America/Vancouver", "theme": "light", "mfa": false}'::jsonb, NOW() - INTERVAL '3 days', TRUE, NOW() - INTERVAL '41 days'),
  (NULL, 'contractor.alex@independent.dev', 'Alex Rivera', 'viewer', NULL, NULL, NULL, FALSE, NOW() - INTERVAL '25 days');

-- -----------------------------------------------------------------------------
-- Seed: public.products (20 rows)
-- -----------------------------------------------------------------------------
INSERT INTO public.products (sku, name, category, price_cents, stock, tags, specs, is_published, created_at) VALUES
  ('KEY-001', 'Kestrel 75% Mechanical Keyboard', 'keyboards', 18900, 48, ARRAY['mechanical', 'wireless', 'hot-swap', 'aluminum'], '{"layout": "75%", "switches": "Tactile 62g", "connectivity": ["USB-C", "Bluetooth 5.3", "2.4GHz"], "weightGrams": 1240, "batteryMah": 4000}'::jsonb, TRUE, NOW() - INTERVAL '180 days'),
  ('KEY-002', 'Solis Low-Profile Split Keyboard', 'keyboards', 24900, 22, ARRAY['ergonomic', 'split', 'qmk', 'low-profile'], '{"layout": "Split 60%", "switches": "Choc Sunset", "connectivity": ["USB-C", "Bluetooth 5.3"], "weightGrams": 680, "programmable": true}'::jsonb, TRUE, NOW() - INTERVAL '150 days'),
  ('KEY-003', 'PBT Dye-Sub Studio Keycap Set', 'keyboards', 6900, 115, ARRAY['keycaps', 'pbt', 'accessories'], '{"profile": "Cherry", "material": "1.6mm PBT", "keyCount": 142, "compatibility": ["ANSI", "ISO"]}'::jsonb, TRUE, NOW() - INTERVAL '140 days'),
  ('AUD-001', 'Meridian ANC Studio Headphones', 'audio', 32900, 34, ARRAY['anc', 'wireless', 'lossless', 'over-ear'], '{"driverMm": 45, "batteryHours": 42, "codecs": ["LDAC", "aptX Adaptive", "AAC"], "weightGrams": 275}'::jsonb, TRUE, NOW() - INTERVAL '170 days'),
  ('AUD-002', 'Veridian USB-C Condenser Microphone', 'audio', 14900, 61, ARRAY['podcast', 'usb-c', 'cardioid'], '{"capsule": "16mm Electret", "sampleRateKhz": 96, "bitDepth": 24, "polarPattern": "Cardioid"}'::jsonb, TRUE, NOW() - INTERVAL '135 days'),
  ('AUD-003', 'Compact Desktop DAC & Amp', 'audio', 19900, 19, ARRAY['dac', 'hi-fi', 'balanced'], '{"chipset": "ESS ES9039Q2M", "outputs": ["4.4mm Balanced", "6.35mm SE"], "maxOutputMw": 1400}'::jsonb, TRUE, NOW() - INTERVAL '110 days'),
  ('DSP-001', 'Northstar 27" 5K Creator Monitor', 'displays', 119900, 12, ARRAY['5k', 'thunderbolt', 'ips', 'color-accurate'], '{"resolution": "5120x2880", "refreshHz": 60, "gamut": "99% DCI-P3", "powerDeliveryW": 96, "brightnessNits": 600}'::jsonb, TRUE, NOW() - INTERVAL '160 days'),
  ('DSP-002', 'Northstar 34" Ultrawide OLED Monitor', 'displays', 94900, 8, ARRAY['oled', 'ultrawide', '175hz', 'hdr'], '{"resolution": "3440x1440", "refreshHz": 175, "panel": "QD-OLED", "curvature": "1800R", "powerDeliveryW": 90}'::jsonb, TRUE, NOW() - INTERVAL '95 days'),
  ('DSP-003', 'Portable 16" USB-C Travel Display', 'displays', 27900, 41, ARRAY['portable', 'usb-c', 'travel'], '{"resolution": "2560x1600", "refreshHz": 120, "weightGrams": 710, "coverIncluded": true}'::jsonb, TRUE, NOW() - INTERVAL '85 days'),
  ('WRK-001', 'Walnut Dual-Monitor Desk Shelf', 'workspace', 16500, 53, ARRAY['walnut', 'ergonomic', 'desk-setup'], '{"material": "Solid American Walnut", "widthMm": 1150, "depthMm": 235, "maxLoadKg": 25}'::jsonb, TRUE, NOW() - INTERVAL '190 days'),
  ('WRK-002', 'Pneumatic Articulating Monitor Arm', 'workspace', 12900, 74, ARRAY['vesa', 'ergonomic', 'aluminum'], '{"vesa": ["75x75", "100x100"], "maxWeightKg": 12, "cableManagement": true, "clampThicknessMm": 80}'::jsonb, TRUE, NOW() - INTERVAL '175 days'),
  ('WRK-003', 'Precision LED Task Light Bar', 'workspace', 8900, 88, ARRAY['lighting', 'cri-95', 'wireless-dial'], '{"cri": 96, "kelvinRange": [2700, 6500], "asymmetricOptics": true, "dimmer": "Wireless Puck"}'::jsonb, TRUE, NOW() - INTERVAL '125 days'),
  ('WRK-004', 'Merino Wool Felt Desk Mat (Large)', 'workspace', 5400, 140, ARRAY['felt', 'desk-mat', 'minimal'], '{"material": "100% Merino Wool", "dimensionsMm": "900x400", "thicknessMm": 3}'::jsonb, TRUE, NOW() - INTERVAL '165 days'),
  ('ACC-001', 'Thunderbolt 4 Pro Dock (16-Port)', 'accessories', 29900, 29, ARRAY['thunderbolt-4', 'dock', '2.5gbe'], '{"ports": 16, "hostChargingW": 98, "ethernet": "2.5GbE", "sdReader": "UHS-II", "displaySupport": "Dual 4K 60Hz"}'::jsonb, TRUE, NOW() - INTERVAL '145 days'),
  ('ACC-002', 'GaN 140W 4-Port Travel Charger', 'accessories', 9900, 96, ARRAY['gan', 'pd-3.1', 'travel'], '{"maxWatts": 140, "ports": {"usbC": 3, "usbA": 1}, "foldableProngs": true, "weightGrams": 265}'::jsonb, TRUE, NOW() - INTERVAL '105 days'),
  ('ACC-003', 'Braided USB4 240W Cable (2m)', 'accessories', 3400, 210, ARRAY['usb4', '240w', 'cable'], '{"lengthMeters": 2, "bandwidthGbps": 40, "powerWatts": 240, "jacket": "Nylon Braided"}'::jsonb, TRUE, NOW() - INTERVAL '100 days'),
  ('ACC-004', 'NVMe Rugged Enclosure (40Gbps)', 'accessories', 11900, 44, ARRAY['nvme', 'usb4', 'storage'], '{"interface": "USB4 / TB3", "formFactors": ["2280", "2260", "2242"], "cooling": "CNC Aluminum Heatsink"}'::jsonb, TRUE, NOW() - INTERVAL '70 days'),
  ('SW-001', 'strata Team Sync Annual License', 'software', 14400, 999, ARRAY['saas', 'license', 'team'], '{"billing": "annual", "seatsIncluded": 5, "cloudBackup": true, "sso": false}'::jsonb, TRUE, NOW() - INTERVAL '90 days'),
  ('SW-002', 'strata Enterprise Audit Add-on', 'software', 48000, 999, ARRAY['saas', 'enterprise', 'compliance'], '{"billing": "annual", "soc2Exports": true, "retentionDays": 365, "sso": true}'::jsonb, TRUE, NOW() - INTERVAL '60 days'),
  ('ACC-005', 'Prototype Magnetic Cable Organizer', 'accessories', 2900, 0, ARRAY['prototype', 'magnetic', 'desk-setup'], '{"slots": 5, "base": "Micro-Suction", "status": "discontinued"}'::jsonb, FALSE, NOW() - INTERVAL '50 days');

-- -----------------------------------------------------------------------------
-- Seed: public.orders (40 rows across 28 days)
-- -----------------------------------------------------------------------------
INSERT INTO public.orders (order_number, user_id, status, total_cents, currency, shipping_address, notes, created_at, updated_at) VALUES
  ('ORD-2025-1001', 1,  'delivered', 0, 'USD', '{"city": "New York", "state": "NY", "postalCode": "10013", "country": "US"}'::jsonb, 'Leave with building concierge', NOW() - INTERVAL '28 days', NOW() - INTERVAL '24 days'),
  ('ORD-2025-1002', 2,  'delivered', 0, 'USD', '{"city": "San Francisco", "state": "CA", "postalCode": "94107", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '27 days', NOW() - INTERVAL '23 days'),
  ('ORD-2025-1003', 6,  'delivered', 0, 'EUR', '{"city": "Berlin", "state": "BE", "postalCode": "10115", "country": "DE"}'::jsonb, 'VAT invoice requested', NOW() - INTERVAL '27 days', NOW() - INTERVAL '22 days'),
  ('ORD-2025-1004', 10, 'delivered', 0, 'USD', '{"city": "Chicago", "state": "IL", "postalCode": "60607", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '26 days', NOW() - INTERVAL '21 days'),
  ('ORD-2025-1005', 14, 'refunded',  0, 'USD', '{"city": "Los Angeles", "state": "CA", "postalCode": "90012", "country": "US"}'::jsonb, 'Returned unopened — ordered wrong layout', NOW() - INTERVAL '25 days', NOW() - INTERVAL '19 days'),
  ('ORD-2025-1006', 17, 'delivered', 0, 'GBP', '{"city": "London", "state": "LND", "postalCode": "EC2A 4BX", "country": "GB"}'::jsonb, NULL, NOW() - INTERVAL '24 days', NOW() - INTERVAL '20 days'),
  ('ORD-2025-1007', 22, 'delivered', 0, 'USD', '{"city": "Brooklyn", "state": "NY", "postalCode": "11201", "country": "US"}'::jsonb, 'Priority courier', NOW() - INTERVAL '24 days', NOW() - INTERVAL '21 days'),
  ('ORD-2025-1008', 3,  'delivered', 0, 'USD', NULL, 'Digital license delivery', NOW() - INTERVAL '23 days', NOW() - INTERVAL '23 days'),
  ('ORD-2025-1009', 7,  'delivered', 0, 'EUR', '{"city": "Stockholm", "state": "AB", "postalCode": "111 22", "country": "SE"}'::jsonb, NULL, NOW() - INTERVAL '22 days', NOW() - INTERVAL '17 days'),
  ('ORD-2025-1010', 11, 'delivered', 0, 'USD', '{"city": "Chicago", "state": "IL", "postalCode": "60611", "country": "US"}'::jsonb, 'Dock delivery before 5pm', NOW() - INTERVAL '21 days', NOW() - INTERVAL '17 days'),

  ('ORD-2025-1011', 15, 'delivered', 0, 'USD', '{"city": "Pasadena", "state": "CA", "postalCode": "91101", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '20 days', NOW() - INTERVAL '16 days'),
  ('ORD-2025-1012', 20, 'delivered', 0, 'USD', '{"city": "Singapore", "state": "SG", "postalCode": "048619", "country": "SG"}'::jsonb, 'Signature required', NOW() - INTERVAL '19 days', NOW() - INTERVAL '14 days'),
  ('ORD-2025-1013', 23, 'delivered', 0, 'USD', '{"city": "Jersey City", "state": "NJ", "postalCode": "07302", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '19 days', NOW() - INTERVAL '15 days'),
  ('ORD-2025-1014', 4,  'refunded',  0, 'GBP', '{"city": "London", "state": "LND", "postalCode": "SW1A 1AA", "country": "GB"}'::jsonb, 'Damaged in transit — full refund', NOW() - INTERVAL '18 days', NOW() - INTERVAL '13 days'),
  ('ORD-2025-1015', 8,  'delivered', 0, 'EUR', '{"city": "Prague", "state": "PR", "postalCode": "110 00", "country": "CZ"}'::jsonb, NULL, NOW() - INTERVAL '17 days', NOW() - INTERVAL '12 days'),
  ('ORD-2025-1016', 12, 'delivered', 0, 'USD', '{"city": "Denver", "state": "CO", "postalCode": "80202", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '16 days', NOW() - INTERVAL '12 days'),
  ('ORD-2025-1017', 18, 'delivered', 0, 'GBP', '{"city": "Manchester", "state": "MAN", "postalCode": "M1 1AE", "country": "GB"}'::jsonb, 'Gift receipt included', NOW() - INTERVAL '15 days', NOW() - INTERVAL '11 days'),
  ('ORD-2025-1018', 24, 'delivered', 0, 'USD', '{"city": "Vancouver", "state": "BC", "postalCode": "V6B 1A1", "country": "CA"}'::jsonb, NULL, NOW() - INTERVAL '15 days', NOW() - INTERVAL '10 days'),
  ('ORD-2025-1019', 1,  'delivered', 0, 'USD', NULL, 'Enterprise audit renewal', NOW() - INTERVAL '14 days', NOW() - INTERVAL '14 days'),
  ('ORD-2025-1020', 9,  'delivered', 0, 'EUR', '{"city": "Paris", "state": "IDF", "postalCode": "75002", "country": "FR"}'::jsonb, NULL, NOW() - INTERVAL '13 days', NOW() - INTERVAL '9 days'),

  ('ORD-2025-1021', 14, 'delivered', 0, 'USD', '{"city": "Los Angeles", "state": "CA", "postalCode": "90012", "country": "US"}'::jsonb, 'Replacement order for ORD-2025-1005', NOW() - INTERVAL '12 days', NOW() - INTERVAL '8 days'),
  ('ORD-2025-1022', 21, 'delivered', 0, 'USD', '{"city": "Sydney", "state": "NSW", "postalCode": "2000", "country": "AU"}'::jsonb, NULL, NOW() - INTERVAL '11 days', NOW() - INTERVAL '6 days'),
  ('ORD-2025-1023', 2,  'delivered', 0, 'USD', '{"city": "San Francisco", "state": "CA", "postalCode": "94107", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '10 days', NOW() - INTERVAL '7 days'),
  ('ORD-2025-1024', 10, 'delivered', 0, 'USD', '{"city": "Chicago", "state": "IL", "postalCode": "60607", "country": "US"}'::jsonb, 'PO #CU-99421', NOW() - INTERVAL '10 days', NOW() - INTERVAL '6 days'),
  ('ORD-2025-1025', 16, 'delivered', 0, 'USD', '{"city": "Bengaluru", "state": "KA", "postalCode": "560001", "country": "IN"}'::jsonb, NULL, NOW() - INTERVAL '9 days', NOW() - INTERVAL '4 days'),
  ('ORD-2025-1026', 22, 'shipped',   0, 'USD', '{"city": "Brooklyn", "state": "NY", "postalCode": "11201", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '8 days', NOW() - INTERVAL '5 days'),
  ('ORD-2025-1027', 6,  'delivered', 0, 'EUR', NULL, 'Team seats expansion', NOW() - INTERVAL '7 days', NOW() - INTERVAL '7 days'),
  ('ORD-2025-1028', 11, 'shipped',   0, 'USD', '{"city": "Chicago", "state": "IL", "postalCode": "60611", "country": "US"}'::jsonb, 'Fragile — monitor shipment', NOW() - INTERVAL '7 days', NOW() - INTERVAL '4 days'),
  ('ORD-2025-1029', 17, 'shipped',   0, 'GBP', '{"city": "London", "state": "LND", "postalCode": "EC2A 4BX", "country": "GB"}'::jsonb, NULL, NOW() - INTERVAL '6 days', NOW() - INTERVAL '3 days'),
  ('ORD-2025-1030', 3,  'refunded',  0, 'USD', '{"city": "New York", "state": "NY", "postalCode": "10013", "country": "US"}'::jsonb, 'Duplicate order cancelled', NOW() - INTERVAL '6 days', NOW() - INTERVAL '5 days'),

  ('ORD-2025-1031', 7,  'shipped',   0, 'EUR', '{"city": "Stockholm", "state": "AB", "postalCode": "111 22", "country": "SE"}'::jsonb, NULL, NOW() - INTERVAL '5 days', NOW() - INTERVAL '2 days'),
  ('ORD-2025-1032', 15, 'shipped',   0, 'USD', '{"city": "Pasadena", "state": "CA", "postalCode": "91101", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '5 days', NOW() - INTERVAL '2 days'),
  ('ORD-2025-1033', 20, 'paid',      0, 'USD', '{"city": "Singapore", "state": "SG", "postalCode": "048619", "country": "SG"}'::jsonb, 'Expedite air freight', NOW() - INTERVAL '4 days', NOW() - INTERVAL '3 days'),
  ('ORD-2025-1034', 23, 'paid',      0, 'USD', '{"city": "Jersey City", "state": "NJ", "postalCode": "07302", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '3 days', NOW() - INTERVAL '2 days'),
  ('ORD-2025-1035', 1,  'paid',      0, 'USD', '{"city": "New York", "state": "NY", "postalCode": "10013", "country": "US"}'::jsonb, 'New hire onboarding kit', NOW() - INTERVAL '3 days', NOW() - INTERVAL '2 days'),
  ('ORD-2025-1036', 12, 'paid',      0, 'USD', '{"city": "Denver", "state": "CO", "postalCode": "80202", "country": "US"}'::jsonb, NULL, NOW() - INTERVAL '2 days', NOW() - INTERVAL '1 day'),
  ('ORD-2025-1037', 18, 'paid',      0, 'GBP', '{"city": "Manchester", "state": "MAN", "postalCode": "M1 1AE", "country": "GB"}'::jsonb, NULL, NOW() - INTERVAL '2 days', NOW() - INTERVAL '1 day'),
  ('ORD-2025-1038', 24, 'pending',   0, 'USD', '{"city": "Vancouver", "state": "BC", "postalCode": "V6B 1A1", "country": "CA"}'::jsonb, 'Awaiting wire confirmation', NOW() - INTERVAL '1 day', NOW() - INTERVAL '1 day'),
  ('ORD-2025-1039', 8,  'pending',   0, 'EUR', '{"city": "Prague", "state": "PR", "postalCode": "110 00", "country": "CZ"}'::jsonb, NULL, NOW() - INTERVAL '12 hours', NOW() - INTERVAL '12 hours'),
  ('ORD-2025-1040', 22, 'pending',   0, 'USD', '{"city": "Brooklyn", "state": "NY", "postalCode": "11201", "country": "US"}'::jsonb, 'Hold until monitor restock', NOW() - INTERVAL '3 hours', NOW() - INTERVAL '3 hours');

-- -----------------------------------------------------------------------------
-- Seed: public.order_items (65 rows across orders 1..40)
-- -----------------------------------------------------------------------------
INSERT INTO public.order_items (order_id, product_id, quantity, unit_price_cents, discount_cents) VALUES
  (1,  7,  1, 119900, 5000),
  (1,  11, 1, 12900,  0),
  (2,  1,  1, 18900,  0),
  (2,  13, 1, 5400,   500),
  (3,  4,  2, 32900,  2000),
  (4,  14, 1, 29900,  0),
  (4,  16, 2, 3400,   0),
  (5,  2,  1, 24900,  0),
  (6,  10, 1, 16500,  0),
  (6,  12, 1, 8900,   0),
  (7,  8,  1, 94900,  4000),
  (7,  11, 1, 12900,  0),
  (8,  18, 2, 14400,  0),
  (9,  5,  1, 14900,  0),
  (9,  6,  1, 19900,  1000),
  (10, 14, 2, 29900,  3000),

  (11, 1,  1, 18900,  0),
  (11, 3,  1, 6900,   0),
  (12, 9,  1, 27900,  0),
  (12, 15, 1, 9900,   0),
  (13, 4,  1, 32900,  0),
  (13, 17, 1, 11900,  0),
  (14, 7,  1, 119900, 0),
  (15, 2,  1, 24900,  1500),
  (16, 10, 1, 16500,  0),
  (16, 13, 2, 5400,   0),
  (17, 12, 2, 8900,   1000),
  (18, 15, 1, 9900,   0),
  (18, 16, 3, 3400,   600),
  (19, 19, 1, 48000,  0),
  (20, 5,  1, 14900,  0),
  (20, 13, 1, 5400,   0),

  (21, 1,  1, 18900,  1000),
  (21, 3,  1, 6900,   0),
  (22, 9,  1, 27900,  0),
  (22, 16, 1, 3400,   0),
  (23, 6,  1, 19900,  0),
  (23, 17, 2, 11900,  1000),
  (24, 7,  2, 119900, 10000),
  (24, 14, 2, 29900,  2000),
  (25, 4,  1, 32900,  0),
  (26, 10, 1, 16500,  0),
  (26, 11, 2, 12900,  1500),
  (27, 18, 3, 14400,  3600),
  (28, 8,  1, 94900,  0),
  (29, 15, 2, 9900,   0),
  (29, 17, 1, 11900,  0),
  (30, 1,  1, 18900,  0),

  (31, 2,  1, 24900,  0),
  (31, 12, 1, 8900,   0),
  (32, 5,  2, 14900,  1500),
  (33, 14, 1, 29900,  0),
  (33, 9,  1, 27900,  2000),
  (34, 4,  1, 32900,  0),
  (34, 6,  1, 19900,  0),
  (35, 1,  2, 18900,  2000),
  (35, 10, 2, 16500,  1500),
  (35, 13, 2, 5400,   0),
  (36, 12, 1, 8900,   0),
  (36, 16, 2, 3400,   0),
  (37, 3,  2, 6900,   500),
  (38, 15, 1, 9900,   0),
  (38, 17, 1, 11900,  0),
  (39, 18, 1, 14400,  0),
  (40, 8,  1, 94900,  0);

-- Recompute each order's total_cents from its line items for strict consistency
UPDATE public.orders o
SET total_cents = sub.line_total
FROM (
  SELECT
    order_id,
    SUM(quantity * unit_price_cents - discount_cents)::integer AS line_total
  FROM public.order_items
  GROUP BY order_id
) sub
WHERE o.id = sub.order_id;

-- -----------------------------------------------------------------------------
-- Seed: analytics.audit_events (30 rows with UUID PKs)
-- -----------------------------------------------------------------------------
INSERT INTO analytics.audit_events (id, organization_id, actor_user_id, event_type, resource_type, resource_id, ip_address, user_agent, payload, occurred_at) VALUES
  ('11111111-1111-4111-8111-000000000001', 1, 1,    'org.settings.updated',    'organization', '1',            '203.0.113.14',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"changed": ["webhookRetries"], "from": 3, "to": 5}'::jsonb, NOW() - INTERVAL '27 days'),
  ('11111111-1111-4111-8111-000000000002', 1, 2,    'user.role.changed',       'user',         '3',            '203.0.113.28',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"previousRole": "member", "newRole": "analyst"}'::jsonb, NOW() - INTERVAL '26 days'),
  ('11111111-1111-4111-8111-000000000003', 2, 6,    'api_key.created',         'api_key',      'key_live_9f2a','198.51.100.42', 'strata-cli/0.1.0',                          '{"scopes": ["read:orders", "read:analytics"]}'::jsonb, NOW() - INTERVAL '25 days'),
  ('11111111-1111-4111-8111-000000000004', 4, 14,   'order.refunded',          'order',        'ORD-2025-1005','192.0.2.88',    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"amountCents": 24900, "reason": "wrong_layout"}'::jsonb, NOW() - INTERVAL '19 days'),
  ('11111111-1111-4111-8111-000000000005', 3, 10,   'warehouse.sync.completed','integration',  'erp_netsuite', NULL,            'worker/cron-2.4',                              '{"recordsSynced": 418, "durationMs": 3240}'::jsonb, NOW() - INTERVAL '18 days'),
  ('11111111-1111-4111-8111-000000000006', 1, 4,    'order.refunded',          'order',        'ORD-2025-1014','198.51.100.91', 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',    '{"amountCents": 119900, "reason": "transit_damage"}'::jsonb, NOW() - INTERVAL '13 days'),
  ('11111111-1111-4111-8111-000000000007', 5, 17,   'product.price.updated',   'product',      'WRK-003',      '198.51.100.12', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"oldPriceCents": 9500, "newPriceCents": 8900}'::jsonb, NOW() - INTERVAL '12 days'),
  ('11111111-1111-4111-8111-000000000008', 7, 22,   'billing.plan.upgraded',   'organization', '7',            '203.0.113.77',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"from": "starter", "to": "growth", "seatLimit": 30}'::jsonb, NOW() - INTERVAL '11 days'),
  ('11111111-1111-4111-8111-000000000009', 1, 1,    'sso.certificate.rotated', 'organization', '1',            '203.0.113.14',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"provider": "Okta", "expiresAt": "2027-06-01"}'::jsonb, NOW() - INTERVAL '10 days'),
  ('11111111-1111-4111-8111-000000000010', 2, 7,    'export.csv.downloaded',   'report',       'monthly_rev',  '198.51.100.43', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"rowCount": 1420, "bytes": 189440}'::jsonb, NOW() - INTERVAL '9 days'),

  ('11111111-1111-4111-8111-000000000011', 3, 11,   'inventory.restocked',     'product',      'ACC-001',      '203.0.113.55',  'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',    '{"delta": 25, "warehouse": "US-MW-1"}'::jsonb, NOW() - INTERVAL '8 days'),
  ('11111111-1111-4111-8111-000000000012', 6, 20,   'user.invited',            'user',         '21',           '203.0.113.101', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"email": "ethan.brooks@kestrel.studio", "role": "member"}'::jsonb, NOW() - INTERVAL '8 days'),
  ('11111111-1111-4111-8111-000000000013', 1, NULL, 'billing.invoice.paid',    'invoice',      'inv_008912',   NULL,            'stripe-webhook/1.0',                           '{"amountCents": 48000, "currency": "USD"}'::jsonb, NOW() - INTERVAL '7 days'),
  ('11111111-1111-4111-8111-000000000014', 2, 8,    'query.saved',             'saved_query',  'sq_cohort_01', '198.51.100.44', 'Mozilla/5.0 (X11; Linux x86_64)',              '{"name": "30-Day Net Revenue", "engine": "postgres"}'::jsonb, NOW() - INTERVAL '7 days'),
  ('11111111-1111-4111-8111-000000000015', 4, 15,   'product.unpublished',     'product',      'ACC-005',      '192.0.2.90',    'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"reason": "out_of_stock_eol"}'::jsonb, NOW() - INTERVAL '6 days'),
  ('11111111-1111-4111-8111-000000000016', 1, 3,    'order.refunded',          'order',        'ORD-2025-1030','203.0.113.19',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"amountCents": 18900, "reason": "duplicate"}'::jsonb, NOW() - INTERVAL '5 days'),
  ('11111111-1111-4111-8111-000000000017', 7, 23,   'webhook.endpoint.added',  'webhook',      'wh_8831a',     '203.0.113.78',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"url": "https://hooks.meridianretail.com/orders", "events": ["order.paid", "order.shipped"]}'::jsonb, NOW() - INTERVAL '5 days'),
  ('11111111-1111-4111-8111-000000000018', 3, 12,   'user.deactivated',        'user',         '13',           '203.0.113.56',  'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',    '{"targetEmail": "carlos.mendez@copperlinesupply.com"}'::jsonb, NOW() - INTERVAL '4 days'),
  ('11111111-1111-4111-8111-000000000019', 5, 18,   'order.shipped',           'order',        'ORD-2025-1029','198.51.100.14', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"carrier": "DHL", "tracking": "DHL-77412908"}'::jsonb, NOW() - INTERVAL '3 days'),
  ('11111111-1111-4111-8111-000000000020', 1, 2,    'schema.migration.applied','database',     'commerce_demo',NULL,            'ci-runner/github-actions',                     '{"migration": "2025_03_add_gin_indexes", "durationMs": 412}'::jsonb, NOW() - INTERVAL '3 days'),

  ('11111111-1111-4111-8111-000000000021', 8, 24,   'org.created',             'organization', '8',            '192.0.2.201',   'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"plan": "free", "source": "self_serve"}'::jsonb, NOW() - INTERVAL '2 days'),
  ('11111111-1111-4111-8111-000000000022', 1, 1,    'order.created',           'order',        'ORD-2025-1035','203.0.113.14',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"itemCount": 6, "totalCents": 78100}'::jsonb, NOW() - INTERVAL '2 days'),
  ('11111111-1111-4111-8111-000000000023', 2, 6,    'auth.mfa.enforced',       'organization', '2',            '198.51.100.42', 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"gracePeriodDays": 7}'::jsonb, NOW() - INTERVAL '2 days'),
  ('11111111-1111-4111-8111-000000000024', 3, 10,   'export.json.downloaded',  'report',       'audit_q1',     '203.0.113.55',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"recordCount": 320}'::jsonb, NOW() - INTERVAL '36 hours'),
  ('11111111-1111-4111-8111-000000000025', 4, NULL, 'inventory.low_stock',     'product',      'DSP-002',      NULL,            'worker/inventory-monitor',                     '{"currentStock": 8, "threshold": 10}'::jsonb, NOW() - INTERVAL '28 hours'),
  ('11111111-1111-4111-8111-000000000026', 7, 22,   'order.paid',              'order',        'ORD-2025-1034','203.0.113.77',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"gateway": "stripe", "amountCents": 52800}'::jsonb, NOW() - INTERVAL '20 hours'),
  ('11111111-1111-4111-8111-000000000027', 5, 17,   'auth.login.failed',       'user',         '19',           '198.51.100.200','Mozilla/5.0 (iPhone; CPU iPhone OS 18_2)',     '{"reason": "invalid_password", "attempt": 2}'::jsonb, NOW() - INTERVAL '14 hours'),
  ('11111111-1111-4111-8111-000000000028', 2, 8,    'order.created',           'order',        'ORD-2025-1039','198.51.100.44', 'Mozilla/5.0 (X11; Linux x86_64)',              '{"itemCount": 1, "totalCents": 14400}'::jsonb, NOW() - INTERVAL '12 hours'),
  ('11111111-1111-4111-8111-000000000029', 1, 2,    'api_key.revoked',         'api_key',      'key_test_1a4c','203.0.113.28',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"reason": "routine_rotation"}'::jsonb, NOW() - INTERVAL '5 hours'),
  ('11111111-1111-4111-8111-000000000030', 7, 22,   'order.created',           'order',        'ORD-2025-1040','203.0.113.77',  'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7)', '{"itemCount": 1, "totalCents": 94900}'::jsonb, NOW() - INTERVAL '3 hours');

-- -----------------------------------------------------------------------------
-- Indexes (B-tree, composite, partial, and GIN on JSONB / text[])
-- -----------------------------------------------------------------------------
-- Organizations
CREATE INDEX idx_organizations_plan ON public.organizations (plan);
CREATE INDEX idx_organizations_settings_gin ON public.organizations USING GIN (settings);

-- Users
CREATE INDEX idx_users_org_role_active ON public.users (organization_id, role, is_active);
CREATE INDEX idx_users_last_login_at ON public.users (last_login_at DESC NULLS LAST);
CREATE INDEX idx_users_metadata_gin ON public.users USING GIN (metadata);
CREATE INDEX idx_users_active_email ON public.users (email) WHERE is_active = TRUE;

-- Products
CREATE INDEX idx_products_category_price ON public.products (category, price_cents);
CREATE INDEX idx_products_tags_gin ON public.products USING GIN (tags);
CREATE INDEX idx_products_specs_gin ON public.products USING GIN (specs);

-- Orders
CREATE INDEX idx_orders_user_created ON public.orders (user_id, created_at DESC);
CREATE INDEX idx_orders_status_created ON public.orders (status, created_at DESC);
CREATE INDEX idx_orders_shipping_address_gin ON public.orders USING GIN (shipping_address);

-- Order Items
CREATE INDEX idx_order_items_order_product ON public.order_items (order_id, product_id);
CREATE INDEX idx_order_items_product_id ON public.order_items (product_id);

-- Analytics Audit Events
CREATE INDEX idx_audit_events_org_type_time ON analytics.audit_events (organization_id, event_type, occurred_at DESC);
CREATE INDEX idx_audit_events_actor_time ON analytics.audit_events (actor_user_id, occurred_at DESC);
CREATE INDEX idx_audit_events_payload_gin ON analytics.audit_events USING GIN (payload);
