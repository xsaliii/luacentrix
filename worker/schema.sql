CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  password_hash TEXT,
  discord_id TEXT UNIQUE,
  avatar_hash TEXT,
  role TEXT NOT NULL,
  plan TEXT NOT NULL,
  api_key TEXT UNIQUE NOT NULL,
  plan_expires_at INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  totp_secret TEXT NOT NULL DEFAULT '',
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  billing_customer_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL,
  webhook_url TEXT NOT NULL DEFAULT '',
  hwid_cooldown INTEGER NOT NULL DEFAULT 24,
  checkpoints TEXT NOT NULL DEFAULT '[]',
  reward_hours REAL NOT NULL DEFAULT 24,
  place_ids TEXT NOT NULL DEFAULT '',
  lootlabs_tier INTEGER NOT NULL DEFAULT 1,
  lootlabs_tasks INTEGER NOT NULL DEFAULT 3,
  key_system_enabled INTEGER NOT NULL DEFAULT 1,
  key_prefix TEXT NOT NULL DEFAULT 'lc',
  key_ui_enabled INTEGER NOT NULL DEFAULT 1,
  key_ui_title TEXT NOT NULL DEFAULT '',
  key_ui_desc TEXT NOT NULL DEFAULT '',
  key_ui_placeholder TEXT NOT NULL DEFAULT '',
  key_ui_get_button TEXT NOT NULL DEFAULT '',
  key_ui_redeem_button TEXT NOT NULL DEFAULT '',
  key_ui_icon TEXT NOT NULL DEFAULT '',
  key_ui_icon_updated_at INTEGER,
  max_sessions INTEGER NOT NULL DEFAULT 1,
  entitlements TEXT NOT NULL DEFAULT '[]',
  remote_config TEXT NOT NULL DEFAULT '{}',
  remote_config_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_keyuis (
  project_id TEXT PRIMARY KEY,
  source TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS scripts (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL,
  source TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  versions TEXT NOT NULL DEFAULT '[]',
  rollout_percent INTEGER NOT NULL DEFAULT 100,
  active_version_id TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS keys (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  value TEXT UNIQUE NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  tier TEXT NOT NULL DEFAULT 'free',
  created_at INTEGER NOT NULL,
  expires_at INTEGER,
  note TEXT NOT NULL DEFAULT '',
  hwid TEXT,
  last_reset_at INTEGER,
  executions INTEGER NOT NULL DEFAULT 0,
  plan TEXT NOT NULL DEFAULT 'Starter',
  frozen_until INTEGER,
  frozen_at INTEGER,
  is_test INTEGER NOT NULL DEFAULT 0,
  origin_order_id TEXT NOT NULL DEFAULT '',
  sharing_score INTEGER NOT NULL DEFAULT 0,
  flagged_at INTEGER,
  flag_reason TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  from_user TEXT NOT NULL,
  base_url TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  read INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS reward_sessions (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  key_value TEXT NOT NULL DEFAULT '',
  hwid TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS reward_session_steps (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  step_index INTEGER NOT NULL,
  provider TEXT NOT NULL,
  label TEXT NOT NULL,
  ad_link TEXT NOT NULL DEFAULT '',
  target_link TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  ip TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  completed_at INTEGER,
  opened_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_reward_steps_session ON reward_session_steps(session_id);

CREATE TABLE IF NOT EXISTS project_integrations (
  project_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  token_encrypted TEXT NOT NULL DEFAULT '',
  secret_encrypted TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, provider)
);

CREATE TABLE IF NOT EXISTS project_webhooks (
  project_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  events TEXT NOT NULL,
  secret TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  template TEXT NOT NULL DEFAULT 'generic',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS owner_webhooks (
  user_id TEXT PRIMARY KEY,
  url TEXT NOT NULL,
  events TEXT NOT NULL,
  secret TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS webhook_deliveries (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  event TEXT NOT NULL,
  payload TEXT NOT NULL,
  status TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_webhook_deliveries_user ON webhook_deliveries(user_id);

CREATE TABLE IF NOT EXISTS creator_integrations (
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  token_encrypted TEXT NOT NULL,
  secret_encrypted TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, provider)
);

CREATE TABLE IF NOT EXISTS api_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  key TEXT UNIQUE NOT NULL,
  plan TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  key_prefix TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,
  revoked_at INTEGER,
  scopes TEXT NOT NULL DEFAULT 'workspace',
  created_by TEXT NOT NULL DEFAULT '',
  last_used_at INTEGER,
  last_used_ip TEXT NOT NULL DEFAULT '',
  use_count INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS admin_grants (
  user_id TEXT PRIMARY KEY,
  permissions TEXT NOT NULL DEFAULT '[]',
  granted_by TEXT NOT NULL DEFAULT '',
  expires_at INTEGER,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS owner_audit_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL DEFAULT '',
  target_id TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS login_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS bug_reports (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  script_id TEXT NOT NULL,
  owner_id TEXT NOT NULL,
  username TEXT NOT NULL DEFAULT '',
  place_id INTEGER NOT NULL DEFAULT 0,
  executor TEXT NOT NULL DEFAULT 'Unknown',
  title TEXT NOT NULL DEFAULT 'Bug report',
  message TEXT NOT NULL,
  traceback TEXT NOT NULL DEFAULT '',
  line_info TEXT NOT NULL DEFAULT '',
  msg_hash TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'open',
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS project_members (
  project_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  invited_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_id)
);

CREATE TABLE IF NOT EXISTS stores (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL UNIQUE,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  logo TEXT NOT NULL DEFAULT '',
  currency TEXT NOT NULL DEFAULT 'THB',
  status TEXT NOT NULL DEFAULT 'active',
  bank_info TEXT NOT NULL DEFAULT '',
  stripe_secret_enc TEXT NOT NULL DEFAULT '',
  stripe_webhook_secret_enc TEXT NOT NULL DEFAULT '',
  paypal_client_id TEXT NOT NULL DEFAULT '',
  paypal_secret_enc TEXT NOT NULL DEFAULT '',
  paypal_webhook_id TEXT NOT NULL DEFAULT '',
  slipok_key_enc TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS store_products (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  type TEXT NOT NULL DEFAULT 'license',
  title TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  price_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'THB',
  image TEXT NOT NULL DEFAULT '',
  fields_json TEXT NOT NULL DEFAULT '[]',
  tier TEXT NOT NULL DEFAULT 'free',
  duration_hours REAL,
  active INTEGER NOT NULL DEFAULT 1,
  sold_count INTEGER NOT NULL DEFAULT 0,
  low_stock_threshold INTEGER NOT NULL DEFAULT 5,
  drop_start_at INTEGER,
  drop_end_at INTEGER,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS store_stock (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  code_encrypted TEXT NOT NULL,
  code_hash TEXT NOT NULL DEFAULT '',
  disabled INTEGER NOT NULL DEFAULT 0,
  claimed_order_id TEXT,
  created_at INTEGER NOT NULL,
  claimed_at INTEGER
);

CREATE TABLE IF NOT EXISTS web_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_id TEXT NOT NULL,
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS free_claims (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL,
  claim_key TEXT NOT NULL,
  order_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS support_tickets (
  id TEXT PRIMARY KEY,
  requester_id TEXT NOT NULL,
  store_id TEXT,
  order_id TEXT,
  category TEXT NOT NULL DEFAULT 'other',
  subject TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  priority TEXT NOT NULL DEFAULT 'normal',
  assignee_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  last_message_at INTEGER NOT NULL,
  resolved_at INTEGER,
  purge_due_at INTEGER,
  closed_at INTEGER
);

CREATE TABLE IF NOT EXISTS support_messages (
  id TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  author_id TEXT NOT NULL,
  author_role TEXT NOT NULL DEFAULT 'user',
  kind TEXT NOT NULL DEFAULT 'message',
  body TEXT NOT NULL DEFAULT '',
  attachment_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS support_attachments (
  id TEXT PRIMARY KEY,
  ticket_id TEXT,
  message_id TEXT,
  uploader_id TEXT NOT NULL,
  storage_key TEXT NOT NULL DEFAULT '',
  original_name TEXT NOT NULL DEFAULT '',
  mime TEXT NOT NULL DEFAULT '',
  size INTEGER NOT NULL DEFAULT 0,
  kind TEXT NOT NULL DEFAULT 'file',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS ticket_reads (
  ticket_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  last_read_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (ticket_id, user_id)
);

CREATE TABLE IF NOT EXISTS bans (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  value TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE (kind, value)
);

CREATE TABLE IF NOT EXISTS feature_flags (
  key TEXT PRIMARY KEY,
  enabled INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS store_orders (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL DEFAULT 1,
  form_json TEXT NOT NULL DEFAULT '{}',
  amount_minor INTEGER NOT NULL,
  discount_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL,
  method TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  provider_order_id TEXT NOT NULL DEFAULT '',
  provider_txn TEXT NOT NULL DEFAULT '',
  slip_transref TEXT NOT NULL DEFAULT '',
  delivered_enc TEXT NOT NULL DEFAULT '',
  receipt_hash TEXT NOT NULL,
  refund_reason TEXT NOT NULL DEFAULT '',
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  paid_at INTEGER,
  delivered_at INTEGER
);

CREATE TABLE IF NOT EXISTS coupons (
  id TEXT PRIMARY KEY,
  store_id TEXT NOT NULL,
  code TEXT NOT NULL,
  percent_off INTEGER NOT NULL DEFAULT 0,
  fixed_off_minor INTEGER NOT NULL DEFAULT 0,
  min_spend_minor INTEGER NOT NULL DEFAULT 0,
  max_uses INTEGER NOT NULL DEFAULT 0,
  used_count INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER,
  created_at INTEGER NOT NULL,
  UNIQUE (store_id, code)
);

CREATE TABLE IF NOT EXISTS coupon_redemptions (
  id TEXT PRIMARY KEY,
  coupon_id TEXT NOT NULL,
  order_id TEXT NOT NULL UNIQUE,
  discount_minor INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS moderation_log (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS key_check_events (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL DEFAULT '',
  script_id TEXT NOT NULL DEFAULT '',
  key_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  hwid TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  place_id INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS key_sessions (
  id TEXT PRIMARY KEY,
  key_id TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  script_id TEXT NOT NULL DEFAULT '',
  hwid TEXT NOT NULL DEFAULT '',
  ip TEXT NOT NULL DEFAULT '',
  place_id INTEGER NOT NULL DEFAULT 0,
  username TEXT NOT NULL DEFAULT '',
  executor TEXT NOT NULL DEFAULT '',
  started_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  ended_at INTEGER
);

CREATE INDEX IF NOT EXISTS idx_key_sessions_key ON key_sessions(key_id);
CREATE INDEX IF NOT EXISTS idx_key_sessions_active ON key_sessions(key_id, ended_at, last_seen_at);

CREATE TABLE IF NOT EXISTS purchase_requests (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  plan TEXT NOT NULL,
  months INTEGER NOT NULL,
  payment_ref TEXT NOT NULL,
  discord_id TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending',
  created_at INTEGER NOT NULL,
  decided_at INTEGER,
  slip_status TEXT NOT NULL DEFAULT 'none',
  slip_trans_ref_hash TEXT NOT NULL DEFAULT '',
  slip_amount_minor INTEGER NOT NULL DEFAULT 0,
  slip_at INTEGER NOT NULL DEFAULT 0,
  slip_verified_at INTEGER,
  agency_id TEXT NOT NULL DEFAULT '',
  client_user_ids TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS agencies (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS agency_clients (
  id TEXT PRIMARY KEY,
  agency_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(agency_id, user_id, project_id)
);

CREATE INDEX IF NOT EXISTS idx_agency_clients_agency ON agency_clients(agency_id);
CREATE INDEX IF NOT EXISTS idx_agencies_owner ON agencies(owner_id);

CREATE TABLE IF NOT EXISTS lifecycle_journeys (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  name TEXT NOT NULL DEFAULT '',
  trigger_type TEXT NOT NULL DEFAULT 'first_login',
  message TEXT NOT NULL DEFAULT '',
  enabled INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS journey_sends (
  journey_id TEXT NOT NULL,
  key_id TEXT NOT NULL,
  sent_at INTEGER NOT NULL,
  PRIMARY KEY (journey_id, key_id)
);

CREATE INDEX IF NOT EXISTS idx_journeys_project ON lifecycle_journeys(project_id);

CREATE TABLE IF NOT EXISTS used_slips (
  trans_ref_hash TEXT PRIMARY KEY,
  status TEXT NOT NULL DEFAULT 'reserved',
  consumed_by_type TEXT NOT NULL DEFAULT '',
  consumed_by_id TEXT NOT NULL DEFAULT '',
  amount_minor INTEGER NOT NULL DEFAULT 0,
  receiver_hash TEXT NOT NULL DEFAULT '',
  slip_at INTEGER NOT NULL DEFAULT 0,
  reserved_until INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS slip_attempts (
  id TEXT PRIMARY KEY,
  trans_ref_hash TEXT NOT NULL DEFAULT '',
  user_id TEXT NOT NULL DEFAULT '',
  context_type TEXT NOT NULL DEFAULT '',
  context_id TEXT NOT NULL DEFAULT '',
  ok INTEGER NOT NULL DEFAULT 0,
  reason TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_slip_attempts_hash ON slip_attempts(trans_ref_hash);

CREATE TABLE IF NOT EXISTS wallet_keys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  key_value TEXT NOT NULL,
  label TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  UNIQUE(user_id, key_value)
);

CREATE INDEX IF NOT EXISTS idx_wallet_user ON wallet_keys(user_id);

CREATE TABLE IF NOT EXISTS hub_reviews (
  id TEXT PRIMARY KEY,
  project_id TEXT NOT NULL,
  key_id TEXT NOT NULL UNIQUE,
  reviewer_name TEXT NOT NULL DEFAULT '',
  rating INTEGER NOT NULL DEFAULT 5,
  body TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_hub_reviews_project ON hub_reviews(project_id);

CREATE TABLE IF NOT EXISTS used_link_hashes (
  hash TEXT PRIMARY KEY,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS lootlabs_clicks (
  unique_id TEXT PRIMARY KEY,
  click_id TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_projects_owner ON projects(owner_id);
CREATE INDEX IF NOT EXISTS idx_scripts_project ON scripts(project_id);
CREATE INDEX IF NOT EXISTS idx_keys_project ON keys(project_id);
CREATE INDEX IF NOT EXISTS idx_keys_value ON keys(value);
CREATE INDEX IF NOT EXISTS idx_messages_owner ON messages(owner_id);
CREATE INDEX IF NOT EXISTS idx_reward_project ON reward_sessions(project_id);
CREATE INDEX IF NOT EXISTS idx_api_keys_user ON api_keys(user_id);
CREATE INDEX IF NOT EXISTS idx_purchase_user ON purchase_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_purchase_status ON purchase_requests(status);
CREATE INDEX IF NOT EXISTS idx_bug_owner ON bug_reports(owner_id);
CREATE INDEX IF NOT EXISTS idx_bug_hash ON bug_reports(msg_hash);
CREATE INDEX IF NOT EXISTS idx_check_events_project ON key_check_events(project_id);
CREATE INDEX IF NOT EXISTS idx_check_events_time ON key_check_events(created_at);
CREATE INDEX IF NOT EXISTS idx_store_products_store ON store_products(store_id);
CREATE INDEX IF NOT EXISTS idx_store_stock_product ON store_stock(product_id);
CREATE INDEX IF NOT EXISTS idx_store_stock_available ON store_stock(product_id, claimed_order_id, disabled, created_at);
CREATE INDEX IF NOT EXISTS idx_support_tickets_requester ON support_tickets(requester_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_support_messages_ticket ON support_messages(ticket_id, created_at);
CREATE INDEX IF NOT EXISTS idx_web_sessions_user ON web_sessions(user_id, expires_at);
CREATE INDEX IF NOT EXISTS idx_store_orders_store ON store_orders(store_id);
CREATE INDEX IF NOT EXISTS idx_store_orders_slip ON store_orders(slip_transref);
CREATE INDEX IF NOT EXISTS idx_project_members_user ON project_members(user_id);
CREATE INDEX IF NOT EXISTS idx_integrations_user ON creator_integrations(user_id);

CREATE TABLE IF NOT EXISTS qr_login_sessions (
  id TEXT PRIMARY KEY,
  poll_secret_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending',
  ip TEXT NOT NULL DEFAULT '',
  user_agent TEXT NOT NULL DEFAULT '',
  approved_user_id TEXT,
  result_api_key_encrypted TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_qr_sessions_expiry ON qr_login_sessions(expires_at);

CREATE TABLE IF NOT EXISTS discord_login_codes (
  code_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_discord_login_codes_expiry ON discord_login_codes(expires_at);

CREATE TABLE IF NOT EXISTS obfuscation_usage (
  user_id TEXT NOT NULL,
  period TEXT NOT NULL,
  used INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, period)
);

CREATE TABLE IF NOT EXISTS obfuscation_events (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  project_id TEXT NOT NULL DEFAULT '',
  idem TEXT NOT NULL UNIQUE,
  source_bytes INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_obfuscation_events_user ON obfuscation_events(user_id, created_at);

CREATE TABLE IF NOT EXISTS passkeys (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  credential_id TEXT NOT NULL UNIQUE,
  cose_key TEXT NOT NULL,
  alg INTEGER NOT NULL DEFAULT -7,
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT NOT NULL DEFAULT '',
  name TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX IF NOT EXISTS idx_passkeys_user ON passkeys(user_id);

CREATE TABLE IF NOT EXISTS billing_subscriptions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'stripe',
  provider_subscription_id TEXT NOT NULL UNIQUE,
  provider_customer_id TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL,
  status TEXT NOT NULL,
  current_period_end INTEGER,
  cancel_at_period_end INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_billing_subscriptions_user ON billing_subscriptions(user_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS billing_invoices (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  provider_invoice_id TEXT NOT NULL UNIQUE,
  subscription_id TEXT NOT NULL DEFAULT '',
  plan TEXT NOT NULL DEFAULT '',
  amount_minor INTEGER NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  status TEXT NOT NULL,
  period_start INTEGER,
  period_end INTEGER,
  hosted_invoice_url TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_billing_invoices_user ON billing_invoices(user_id, created_at DESC);
