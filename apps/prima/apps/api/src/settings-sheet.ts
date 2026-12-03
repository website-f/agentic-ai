/**
 * One settings sheet (Agentic Office P174, 3 Dec 2026; go-live checklist item 12, workflow W14). Every server setting and
 * switch the Prima API reads, with its value on each server and who approved it. A test keeps the sheet complete: a
 * setting the code reads but the sheet does not list fails the build (apps/api/test/settings-sheet.test.ts).
 *
 * Values: '<unset>' means the setting must be absent or empty; '<set>' means present (secrets and Microsoft or provider
 * IDs: only whether they are set is recorded, never the value). A missing column value means not recorded yet.
 * Columns: office = agent.oriondesk.space (read 3 Dec 2026); staging = Fauzan's Azure staging (to fill from the
 * container app settings); production = the go-live server.
 *
 * The start-up check (settings-check.ts) compares the server with the column named by SETTINGS_SHEET_STAGE. With
 * SETTINGS_SHEET_CHECK=enforce a differing switch or secret stops the API; with warn (the default) it is logged only.
 * Rule (W14 step 3): any change to a switch needs Fauzan's go, written in this sheet (CHANGES) before the server changes.
 */
export type SettingKind = 'switch' | 'setting' | 'secret' | 'id';
export type SheetStage = 'office' | 'staging' | 'production';

export interface SheetRow {
  name: string;
  kind: SettingKind;
  area: string;
  what: string;
  office?: string;
  staging?: string;
  production?: string;
  /** Who approved the recorded values, and when (for example: Fauzan, 3 Dec 2026). */
  approved?: string;
}

export interface SheetChange {
  name: string;
  stage: SheetStage;
  from: string;
  to: string;
  /** Fauzan's go, with its date, written before the change. */
  go: string;
}

/** Settings the check never compares: they differ by design between servers or are set by the platform. */
export const SHEET_RUNTIME_ONLY = new Set(['PORT', 'IDENTITY_ENDPOINT', 'IDENTITY_HEADER', 'SETTINGS_SHEET_CHECK', 'SETTINGS_SHEET_STAGE']);

export const SETTINGS_SHEET: SheetRow[] = [
  { name: "AI_AGENT_KINDS", kind: 'switch', area: "AI", what: "Which AI helper kinds are on", office: "<unset>" },
  { name: "AI_PRICE_USD_PER_MTOK_CACHED", kind: 'setting', area: "AI", what: "Value", office: "<unset>" },
  { name: "AI_PRICE_USD_PER_MTOK_IN", kind: 'setting', area: "AI", what: "Value", office: "<unset>" },
  { name: "AI_PRICE_USD_PER_MTOK_OUT", kind: 'setting', area: "AI", what: "Value", office: "<unset>" },
  { name: "ALERTS_APP_URL", kind: 'setting', area: "Alerts", what: "Address", office: "<unset>" },
  { name: "ALERTS_CLIENT_ID", kind: 'id', area: "Alerts", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "ALERTS_CLIENT_SECRET", kind: 'secret', area: "Alerts", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "ALERTS_ENABLED", kind: 'switch', area: "Alerts", what: "Alert emails and Teams messages", office: "<unset>" },
  { name: "ALERTS_RUN_KEY", kind: 'secret', area: "Alerts", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "ALERTS_SENDER_MAILBOX", kind: 'setting', area: "Alerts", what: "Value", office: "<unset>" },
  { name: "ALERTS_TEAMS_WEBHOOKS_JSON", kind: 'setting', area: "Alerts", what: "Approved list (JSON)", office: "<unset>" },
  { name: "ALLOW_DEV_LOGIN", kind: 'switch', area: "Sign-in", what: "Developer sign-in without Microsoft (must be off outside a developer PC)", office: "<unset>" },
  { name: "ALLOW_REMOTE_RESET", kind: 'switch', area: "Sign-in", what: "Remote reset of the database (developer only)", office: "<unset>" },
  { name: "AM_FEED_USER_ID", kind: 'setting', area: "Feeds", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "ANALYTICS_FEED_USER_ID", kind: 'setting', area: "Feeds", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "ARCHIVE_DISK_DIR", kind: 'setting', area: "Files", what: "Value", office: "/data/prima-archive" },
  { name: "ARISHA_ENABLED", kind: 'switch', area: "AI", what: "Arisha AI for the four leadership roles", office: "<unset>" },
  { name: "ARISHA_IT_EXTRACTION_DATA_CLASSES", kind: 'setting', area: "AI", what: "Value", office: "<unset>" },
  { name: "ARISHA_IT_EXTRACTION_ENABLED", kind: 'switch', area: "AI", what: "Arisha reads IT papers (extraction)", office: "<unset>" },
  { name: "ARISHA_IT_EXTRACTION_SOURCE_TYPES", kind: 'setting', area: "AI", what: "Value", office: "<unset>" },
  { name: "ARISHA_IT_IMPORT_ENABLED", kind: 'switch', area: "AI", what: "Arisha IT import", office: "<unset>" },
  { name: "AUTO_REPORTS_ENABLED", kind: 'switch', area: "Reports", what: "Prima makes and sends the monthly and weekly reports", office: "<unset>" },
  { name: "AUTO_REPORTS_USER_ID", kind: 'setting', area: "Reports", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "AZURE_OPENAI_CLIENT_ID", kind: 'id', area: "AI", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "CLOUDFLARE_ACCOUNT_ID", kind: 'id', area: "Websites", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "CLOUDFLARE_API_TOKEN", kind: 'secret', area: "Websites", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "CMS_BREAK_GLASS", kind: 'switch', area: "CMS", what: "CMS break-glass operator sign-in", office: "<unset>" },
  { name: "CMS_DC09_PORT", kind: 'setting', area: "CMS", what: "Value", office: "<unset>" },
  { name: "CMS_DEMO", kind: 'switch', area: "CMS", what: "CMS demonstration data", office: "<unset>" },
  { name: "CMS_DIRECTORY_FILE", kind: 'setting', area: "CMS", what: "Value", office: "<unset>" },
  { name: "CMS_ENTRA_APP_ID_URI", kind: 'id', area: "CMS", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "CMS_ENTRA_CLIENT_ID", kind: 'id', area: "CMS", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "CMS_ENTRA_MFA_BY_POLICY", kind: 'switch', area: "CMS", what: "CMS trusts Entra conditional access for MFA", office: "<unset>" },
  { name: "CMS_ENTRA_SIGN_IN", kind: 'switch', area: "CMS", what: "CMS signs in with Microsoft", office: "<unset>" },
  { name: "CMS_ENTRA_TENANT_ID", kind: 'id', area: "CMS", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "CMS_FEED_USER_ID", kind: 'setting', area: "CMS", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "CMS_LOCAL_MODEL_KEY", kind: 'secret', area: "CMS", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "CMS_LOCAL_MODEL_NAME", kind: 'setting', area: "CMS", what: "Value", office: "<unset>" },
  { name: "CMS_LOCAL_MODEL_TIMEOUT_MS", kind: 'setting', area: "CMS", what: "Number", office: "<unset>" },
  { name: "CMS_LOCAL_MODEL_URL", kind: 'setting', area: "CMS", what: "Address", office: "<unset>" },
  { name: "CMS_OPERATOR_KEYS", kind: 'secret', area: "CMS", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "CMS_SHIFT_GRACE_MIN", kind: 'setting', area: "CMS", what: "Number", office: "<unset>" },
  { name: "CMS_STATE_DIR", kind: 'setting', area: "CMS", what: "Value", office: "<unset>" },
  { name: "CMS_TO_PRIMA_KEY", kind: 'secret', area: "CMS", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "CMS_TO_PRIMA_SECRET", kind: 'secret', area: "CMS", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "CONTRACT_READER_ONLINE_ENABLED", kind: 'switch', area: "AI", what: "Contract reader may use the online AI", office: "<unset>" },
  { name: "DATABASE_URL", kind: 'secret', area: "Server", what: "Secret (only whether it is set is recorded)", office: "<set>" },
  { name: "DB_POOL_MAX", kind: 'setting', area: "Server", what: "Number", office: "<unset>" },
  { name: "DEV_TOKEN_SECRET", kind: 'secret', area: "Other", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "DOOR_FEED_USER_ID", kind: 'setting', area: "Feeds", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "ENTRA_API_CLIENT_ID", kind: 'id', area: "Sign-in", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<set>" },
  { name: "ENTRA_BOOTSTRAP_LINKS", kind: 'switch', area: "Sign-in", what: "First Microsoft sign-in may link an account by email", office: "<unset>" },
  { name: "ENTRA_CLIENT_ID", kind: 'id', area: "Sign-in", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "ENTRA_KEYS_TIMEOUT_MS", kind: 'setting', area: "Sign-in", what: "Number", office: "<unset>" },
  { name: "ENTRA_SPA_CLIENT_ID", kind: 'id', area: "Sign-in", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<set>" },
  { name: "ENTRA_TENANT_ID", kind: 'id', area: "Sign-in", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<set>" },
  { name: "FACE_CHALLENGE_SECRET", kind: 'secret', area: "Sign-in", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "FACE_ENGINE", kind: 'switch', area: "Sign-in", what: "Face sign-in engine", office: "<unset>" },
  { name: "FACE_MODELS_DIR", kind: 'setting', area: "Sign-in", what: "Value", office: "<unset>" },
  { name: "FILE_STORE", kind: 'switch', area: "Files", what: "Where uploaded files are kept", office: "<unset>" },
  { name: "FILE_STORE_ACCOUNT", kind: 'setting', area: "Files", what: "Value", office: "<unset>" },
  { name: "FILE_STORE_CACHE_MB", kind: 'setting', area: "Files", what: "Number", office: "<unset>" },
  { name: "FILE_STORE_CLIENT_ID", kind: 'id', area: "Files", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "FILE_STORE_CONTAINER", kind: 'setting', area: "Files", what: "Value", office: "<unset>" },
  { name: "GEOCODE_COUNTRIES", kind: 'setting', area: "Maps", what: "Value", office: "<unset>" },
  { name: "GEOCODE_ENABLED", kind: 'switch', area: "Maps", what: "Address to map lookups", office: "<unset>" },
  { name: "GITHUB_WEBSITES_OWNER", kind: 'setting', area: "Websites", what: "Value", office: "<unset>" },
  { name: "GITHUB_WEBSITES_REPOS", kind: 'setting', area: "Websites", what: "Value", office: "<unset>" },
  { name: "GITHUB_WEBSITES_TOKEN", kind: 'secret', area: "Websites", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "GUARD_PHONE", kind: 'switch', area: "Sign-in", what: "Guard phone sign-in", office: "<unset>" },
  { name: "GUARD_PHONE_SECRET", kind: 'secret', area: "Sign-in", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "IDENTITY_ENDPOINT", kind: 'setting', area: "Server", what: "Value", office: "<unset>" },
  { name: "IDENTITY_HEADER", kind: 'secret', area: "Server", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "INHOUSE_FEED_USER_ID", kind: 'setting', area: "Feeds", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "INHOUSE_KEY_ID", kind: 'secret', area: "Other", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "INHOUSE_PUBLIC_KEY_JWK", kind: 'secret', area: "Other", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "JA_FEED_USER_ID", kind: 'setting', area: "Feeds", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "JOB_EMAIL_ENABLED", kind: 'switch', area: "Microsoft 365", what: "Copy selected Outlook messages to a job", office: "<unset>" },
  { name: "JOB_EMAIL_PREVIEW_SECRET", kind: 'secret', area: "Microsoft 365", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "LEADERSHIP_ONBOARDING_ONLY", kind: 'switch', area: "Sign-in", what: "Only leadership may sign in (onboarding phase)", office: "false" },
  { name: "M365_CONNECTIONS_ENABLED", kind: 'switch', area: "Microsoft 365", what: "Microsoft 365 connections", office: "<unset>" },
  { name: "M365_OUTLOOK_ENABLED", kind: 'switch', area: "Microsoft 365", what: "Outlook connection", office: "<unset>" },
  { name: "M365_TEAMS_APPROVED_JSON", kind: 'setting', area: "Microsoft 365", what: "Approved list (JSON)", office: "<unset>" },
  { name: "M365_TEAMS_ENABLED", kind: 'switch', area: "Microsoft 365", what: "Teams connection", office: "<unset>" },
  { name: "M365_USAGE_CLIENT_ID", kind: 'id', area: "Microsoft 365", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "M365_USAGE_CLIENT_SECRET", kind: 'secret', area: "Microsoft 365", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "M365_USAGE_ENABLED", kind: 'switch', area: "Microsoft 365", what: "Microsoft 365 usage report", office: "<unset>" },
  { name: "M365_USAGE_RUN_KEY", kind: 'secret', area: "Microsoft 365", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "NODE_ENV", kind: 'switch', area: "Server", what: "Production mode", office: "production" },
  { name: "NOMINATIM_CONTACT", kind: 'setting', area: "Maps", what: "Value", office: "<unset>" },
  { name: "NOMINATIM_URL", kind: 'setting', area: "Maps", what: "Address", office: "<unset>" },
  { name: "OFFICE_MODEL_URL", kind: 'setting', area: "AI", what: "Address", office: "http://api:8501/internal/prima/model" },
  { name: "OFFICE_SIGNING_SECRET", kind: 'secret', area: "Other", what: "Secret (only whether it is set is recorded)", office: "<set>" },
  { name: "OFFLINE_SYNC_ENABLED", kind: 'switch', area: "Server", what: "Offline work (deferred until after the online pilot)", office: "<unset>" },
  { name: "OFFLINE_SYNC_USERS", kind: 'setting', area: "Server", what: "Value", office: "<unset>" },
  { name: "PIN_PEPPER", kind: 'secret', area: "Sign-in", what: "Secret (only whether it is set is recorded)", office: "<set>" },
  { name: "PLANNER_API_KEY", kind: 'secret', area: "Other", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "PLANNER_FEED_USER_ID", kind: 'setting', area: "Feeds", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "PLANNER_SIGNING_SECRET", kind: 'secret', area: "Other", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "PORT", kind: 'setting', area: "Server", what: "Value", office: "3000" },
  { name: "POWERBI_APPROVED_REPORTS_JSON", kind: 'setting', area: "Microsoft 365", what: "Approved list (JSON)", office: "<unset>" },
  { name: "POWERBI_CONNECTION_ENABLED", kind: 'switch', area: "Microsoft 365", what: "Power BI reports", office: "<unset>" },
  { name: "PRIMA_API_DB_PASSWORD", kind: 'secret', area: "Server", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "PRIMA_API_DB_USER", kind: 'secret', area: "Server", what: "Secret (only whether it is set is recorded)", office: "<set>" },
  { name: "PRIMA_DATA_MODE", kind: 'switch', area: "Server", what: "Data mode (demo, staging pilot or real)", office: "staging-pilot" },
  { name: "PRIMA_DIRECTORY_URL", kind: 'setting', area: "Server", what: "Address", office: "<unset>" },
  { name: "PRIMA_EVENTS_URL", kind: 'setting', area: "Server", what: "Address", office: "<unset>" },
  { name: "PRIMA_IMPORT_AI_ENABLED", kind: 'switch', area: "Server", what: "AI help in bulk imports", office: "<unset>" },
  { name: "PRIMA_ORG_LINKS", kind: 'switch', area: "Server", what: "Org chart links from the office", office: "true" },
  { name: "PRIMA_PDF_WORKERS", kind: 'setting', area: "Server", what: "Number", office: "2" },
  { name: "PRIMA_READ_SNAPSHOTS", kind: 'switch', area: "Server", what: "Read snapshots for heavy screens", office: "<unset>" },
  { name: "PRIMA_REAL_DATA", kind: 'switch', area: "Server", what: "Real staff data is allowed", office: "<unset>" },
  { name: "PRIMA_ROLLOUTS", kind: 'switch', area: "Server", what: "Which staff groups the rollout admits", office: "<unset>" },
  { name: "PRIMA_SIGNIN_EVERYONE", kind: 'switch', area: "Server", what: "Every office account may sign in", office: "true" },
  { name: "PRIMA_STAGE", kind: 'switch', area: "Server", what: "Which server this is (staging or production)", office: "<unset>" },
  { name: "QUOTE_SHEET_AI_ENABLED", kind: 'switch', area: "AI", what: "Quotation sheet: the office AI fills what the rules could not read (Asset team)", office: "true" },
  { name: "RATE_IDENTIFY_CONCURRENCY", kind: 'setting', area: "Limits", what: "Number", office: "<unset>" },
  { name: "RATE_IDENTIFY_QUEUE", kind: 'setting', area: "Limits", what: "Number", office: "<unset>" },
  { name: "RATE_LIMIT_PER_IP_PER_MIN", kind: 'setting', area: "Limits", what: "Number", office: "<unset>" },
  { name: "RATE_LIMIT_PER_MIN", kind: 'setting', area: "Limits", what: "Number", office: "<unset>" },
  { name: "SETTINGS_SHEET_CHECK", kind: 'setting', area: "Server", what: "Start-up check against this sheet: enforce, warn (default) or off", office: "enforce" },
  { name: "SETTINGS_SHEET_STAGE", kind: 'setting', area: "Server", what: "Which column of this sheet the server is (office, staging or production)", office: "office" },
  { name: "SHAREPOINT_APPROVED_SITES_JSON", kind: 'setting', area: "Microsoft 365", what: "Approved list (JSON)", office: "<unset>" },
  { name: "SHAREPOINT_CONNECTION_ENABLED", kind: 'switch', area: "Microsoft 365", what: "SharePoint connection", office: "<unset>" },
  { name: "SHAREPOINT_OBO_CLIENT_SECRET", kind: 'secret', area: "Microsoft 365", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "SHAREPOINT_PROOF_HOSTS", kind: 'setting', area: "Microsoft 365", what: "Value", office: "<unset>" },
  { name: "SHARE_LINK_BASE", kind: 'setting', area: "Files", what: "Address", office: "<unset>" },
  { name: "SHARE_LINK_SECRET", kind: 'secret', area: "Files", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "SHARE_RATE_LIMIT_PER_MIN", kind: 'setting', area: "Files", what: "Number", office: "<unset>" },
  { name: "SQL_CONNECTOR_API_KEY", kind: 'secret', area: "SQL Account", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "SQL_CONNECTOR_SIGNING_SECRET", kind: 'secret', area: "SQL Account", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "SQL_CONNECTOR_USER_ID", kind: 'setting', area: "SQL Account", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "SQL_POSTING_ENABLED", kind: 'switch', area: "SQL Account", what: "Posting into SQL Account", office: "<unset>" },
  { name: "STAFF_DIRECTORY_ENABLED", kind: 'switch', area: "Staff", what: "Staff directory", office: "true" },
  { name: "STAFF_EMAIL_ALLOWED_USER_IDS", kind: 'setting', area: "Staff", what: "Value", office: "<unset>" },
  { name: "STAFF_EMAIL_ENABLED", kind: 'switch', area: "Staff", what: "Prima sends staff emails", office: "<unset>" },
  { name: "STAFF_EMAIL_RECIPIENT_DOMAINS", kind: 'setting', area: "Staff", what: "Value", office: "<unset>" },
  { name: "TEAMS_APPROVALS_CLIENT_ID", kind: 'id', area: "Microsoft 365", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "TEAMS_APPROVALS_CLIENT_SECRET", kind: 'secret', area: "Microsoft 365", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "TEAMS_APPROVALS_READ", kind: 'switch', area: "Microsoft 365", what: "Read Teams approvals", office: "<unset>" },
  { name: "TEAMS_APPROVALS_REQUESTS_LIST_ID", kind: 'id', area: "Microsoft 365", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "TEAMS_APPROVALS_RESULTS_LIST_ID", kind: 'id', area: "Microsoft 365", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "TEAMS_APPROVALS_SITE_ID", kind: 'id', area: "Microsoft 365", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "TEAMS_APPROVALS_USER_ID", kind: 'setting', area: "Microsoft 365", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "TEAMS_FLOW_SERVICE_OID", kind: 'id', area: "Microsoft 365", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "TENDER_AI_CHECK_ENABLED", kind: 'switch', area: "Tenders", what: "AI check of tender papers", office: "<unset>" },
  { name: "TENDER_WATCHER_ENABLED", kind: 'switch', area: "Tenders", what: "Tender watcher reads allowed public sites", office: "<unset>" },
  { name: "TENDER_WATCHER_USER_ID", kind: 'setting', area: "Tenders", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "TRACKER_FEED_USER_ID", kind: 'setting', area: "Feeds", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "UPTIMEROBOT_API_KEY", kind: 'secret', area: "Websites", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "VIEW_AS", kind: 'switch', area: "Sign-in", what: "View as (staging only, read only)", office: "<unset>" },
  { name: "VIEW_AS_VIEWERS", kind: 'setting', area: "Sign-in", what: "Value", office: "<unset>" },
  { name: "WEB_GRAPH_CLIENT_ID", kind: 'id', area: "Websites", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "WEB_GRAPH_CLIENT_SECRET", kind: 'secret', area: "Websites", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "WEB_MAILDNS_ENABLED", kind: 'switch', area: "Websites", what: "Website mail DNS checks", office: "<unset>" },
  { name: "WEB_ORIGIN", kind: 'setting', area: "Websites", what: "Address", office: "<unset>" },
  { name: "WEB_RDAP_ENABLED", kind: 'switch', area: "Websites", what: "Website domain lookups", office: "<unset>" },
  { name: "WEB_REQUESTS_LIST_ID", kind: 'id', area: "Websites", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "WEB_REQUESTS_SITE_ID", kind: 'id', area: "Websites", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "WEB_SESSION_REQUIRED", kind: 'switch', area: "Sign-in", what: "Every browser must hold a signed-in computer session", office: "<unset>" },
  { name: "WHATSAPP_ACCESS_TOKEN", kind: 'secret', area: "WhatsApp", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "WHATSAPP_APP_SECRET", kind: 'secret', area: "WhatsApp", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "WHATSAPP_GRAPH_VERSION", kind: 'setting', area: "WhatsApp", what: "Value", office: "<unset>" },
  { name: "WHATSAPP_PHONE_NUMBER_ID", kind: 'id', area: "WhatsApp", what: "Microsoft or provider ID (only whether it is set is recorded)", office: "<unset>" },
  { name: "WHATSAPP_RENT_REMINDERS", kind: 'switch', area: "WhatsApp", what: "WhatsApp rent reminders", office: "<unset>" },
  { name: "WHATSAPP_TEMPLATE_BEFORE", kind: 'setting', area: "WhatsApp", what: "Value", office: "<unset>" },
  { name: "WHATSAPP_TEMPLATE_DUE", kind: 'setting', area: "WhatsApp", what: "Value", office: "<unset>" },
  { name: "WHATSAPP_TEMPLATE_LANG", kind: 'setting', area: "WhatsApp", what: "Value", office: "<unset>" },
  { name: "WHATSAPP_TEMPLATE_LATE", kind: 'setting', area: "WhatsApp", what: "Value", office: "<unset>" },
  { name: "WHATSAPP_USER_ID", kind: 'setting', area: "WhatsApp", what: "The Prima account this feed or job acts as", office: "<unset>" },
  { name: "WHATSAPP_VERIFY_TOKEN", kind: 'secret', area: "WhatsApp", what: "Secret (only whether it is set is recorded)", office: "<unset>" },
  { name: "WORK_REBALANCE_AI_ENABLED", kind: 'switch', area: "AI", what: "AI advice on work rebalancing (one case at a time)", office: "<unset>" },
];

/** Every switch change, with Fauzan's go, newest last. */
export const SETTINGS_CHANGES: SheetChange[] = [];
