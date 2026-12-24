import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  canEmployeeAccessFiscalTaskRecord,
  canEmployeeAccessObligationRecord,
  canEmployeeAccessRequestRecord,
  evaluateDeadlineAutomations,
  generateObligationsForClient,
  hasUnrestrictedEmployeeScope,
  type AutomationObligationInput,
  type FiscalTaskScopeTarget,
  type ObligationScopeTarget,
  type ObligationTemplateRule,
  type RequestScopeTarget,
  type RoutingAssignment,
  type RoutingEmployee,
} from '../src/lib/domain';
import {
  buildTeamActivityItem,
  isOperationalTeamAction,
  TEAM_ACTIVITY_LIMIT,
} from '../src/lib/teamActivity';
import { encryptSecret, isEncryptedSecret } from './crypto';
import { generateTotpSecret } from './totp';
import type {
  ObligationStatus,
  TaxRegime,
  TeamActivityItem,
  UserRole,
} from '../src/types/crm';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_PATH = path.resolve(DATA_DIR, 'contacrm.db');

fs.mkdirSync(UPLOADS_DIR, { recursive: true });

export const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function newId(): string {
  return crypto.randomUUID();
}

export function newSecureToken(bytes = 24): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

type NotificationListener = (userId: string, notification: Record<string, unknown>) => void;
let notificationListener: NotificationListener | null = null;

type TeamActivityListener = (activity: TeamActivityItem) => void;
let teamActivityListener: TeamActivityListener | null = null;

import { getVapidKeys } from './webPush';

export function getServerVapidPublicKey(): string {
  return getVapidKeys().publicKey;
}

export function setNotificationListener(listener: NotificationListener | null): void {
  notificationListener = listener;
}

export function setTeamActivityListener(listener: TeamActivityListener | null): void {
  teamActivityListener = listener;
}

export function initSchema(): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS tenants (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      plan TEXT NOT NULL DEFAULT 'standard' CHECK(plan IN ('starter', 'standard', 'enterprise')),
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'suspended')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT,
      role TEXT NOT NULL CHECK(role IN ('admin', 'employee', 'client_user')),
      totp_enabled INTEGER NOT NULL DEFAULT 1,
      totp_secret TEXT,
      pending_totp_secret TEXT,
      ical_token TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS office_config (
      id TEXT PRIMARY KEY,
      office_name TEXT NOT NULL DEFAULT 'ContaCRM Escritório Contábil',
      office_email TEXT NOT NULL DEFAULT 'contato@contacrm.com.br',
      default_email_signature TEXT NOT NULL DEFAULT 'Atenciosamente, Equipe Contábil ContaCRM',
      smtp_host TEXT NOT NULL DEFAULT '',
      smtp_port INTEGER NOT NULL DEFAULT 587,
      smtp_secure INTEGER NOT NULL DEFAULT 0,
      smtp_user TEXT NOT NULL DEFAULT '',
      smtp_pass TEXT NOT NULL DEFAULT '',
      smtp_from TEXT NOT NULL DEFAULT '',
      ical_token TEXT NOT NULL DEFAULT '',
      demo_mode INTEGER NOT NULL DEFAULT 0,
      demo_totp_code TEXT DEFAULT '123456',
      updated_at TEXT,
      updated_by TEXT
    );

    CREATE TABLE IF NOT EXISTS refresh_tokens (
      token_hash TEXT PRIMARY KEY,
      session_id TEXT,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      device_label TEXT NOT NULL DEFAULT '',
      last_active_at TEXT,
      expires_at TEXT NOT NULL,
      revoked INTEGER NOT NULL DEFAULT 0,
      revoked_at TEXT,
      revoked_reason TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS departments (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL DEFAULT '',
      name TEXT UNIQUE NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      color TEXT NOT NULL DEFAULT 'amber',
      sla_target_pct INTEGER NOT NULL DEFAULT 90,
      manager_id TEXT,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS employees (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id),
      name TEXT NOT NULL,
      email TEXT UNIQUE NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      department_id TEXT NOT NULL REFERENCES departments(id),
      role_title TEXT NOT NULL DEFAULT 'Analista Contábil',
      crc_number TEXT,
      crc_uf TEXT,
      crc_status TEXT NOT NULL DEFAULT 'NOT_REQUIRED' CHECK(crc_status IN ('ACTIVE', 'PENDING', 'EXPIRED', 'NOT_REQUIRED')),
      crc_expires_at TEXT,
      absent INTEGER NOT NULL DEFAULT 0,
      absence_reason TEXT,
      absence_until TEXT,
      max_concurrent INTEGER,
      active INTEGER NOT NULL DEFAULT 1,
      view_all_scope INTEGER NOT NULL DEFAULT 0,
      last_assigned_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS clients (
      id TEXT PRIMARY KEY,
      document_type TEXT NOT NULL CHECK(document_type IN ('CNPJ', 'CPF')),
      document TEXT UNIQUE NOT NULL,
      legal_name TEXT NOT NULL,
      trade_name TEXT NOT NULL DEFAULT '',
      tax_regime TEXT NOT NULL CHECK(tax_regime IN ('MEI', 'SIMPLES', 'PRESUMIDO', 'REAL', 'PF')),
      company_size TEXT NOT NULL DEFAULT 'ME',
      legal_nature TEXT NOT NULL DEFAULT '',
      main_cnae TEXT NOT NULL DEFAULT '',
      secondary_cnaes TEXT NOT NULL DEFAULT '[]',
      state_registration TEXT NOT NULL DEFAULT '',
      municipal_registration TEXT NOT NULL DEFAULT '',
      opened_at TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      address_json TEXT NOT NULL DEFAULT '{}',
      notes TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS client_users (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      is_primary INTEGER NOT NULL DEFAULT 1
    );

    CREATE TABLE IF NOT EXISTS client_partners (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      cpf TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'Sócio-Administrador',
      share_pct REAL NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS client_assignments (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      department_id TEXT NOT NULL REFERENCES departments(id),
      employee_id TEXT NOT NULL REFERENCES employees(id),
      backup_employee_id TEXT REFERENCES employees(id),
      starts_at TEXT NOT NULL,
      ends_at TEXT,
      UNIQUE(client_id, department_id)
    );

    CREATE TABLE IF NOT EXISTS client_permissions (
      client_id TEXT PRIMARY KEY REFERENCES clients(id) ON DELETE CASCADE,
      can_view INTEGER NOT NULL DEFAULT 1,
      can_upload INTEGER NOT NULL DEFAULT 0,
      can_create_folder INTEGER NOT NULL DEFAULT 0,
      can_delete INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS client_notes (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      author_user_id TEXT NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'geral' CHECK(category IN ('geral', 'fiscal', 'financeiro', 'risco', 'alinhamento')),
      content TEXT NOT NULL,
      pinned INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      parent_folder_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
      name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      is_folder INTEGER NOT NULL DEFAULT 0,
      client_visible INTEGER NOT NULL DEFAULT 1,
      review_status TEXT NOT NULL DEFAULT 'APPROVED' CHECK(review_status IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED')),
      review_note TEXT,
      reviewed_by TEXT,
      reviewed_by_name TEXT,
      reviewed_at TEXT,
      category TEXT NOT NULL DEFAULT 'GERAL',
      competence TEXT,
      storage_name TEXT,
      uploaded_by TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      modified_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_pendencies (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'GERAL',
      competence TEXT,
      due_date TEXT,
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'SUBMITTED', 'RESOLVED')),
      note TEXT,
      linked_document_id TEXT REFERENCES documents(id) ON DELETE SET NULL,
      requested_by TEXT NOT NULL,
      requested_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      resolved_at TEXT,
      resolved_by_name TEXT
    );

    CREATE TABLE IF NOT EXISTS document_shares (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      folder_id TEXT REFERENCES documents(id) ON DELETE CASCADE,
      token TEXT UNIQUE NOT NULL,
      recipient_email TEXT,
      role TEXT NOT NULL DEFAULT 'reader' CHECK(role IN ('reader', 'writer')),
      label TEXT NOT NULL DEFAULT 'Link seguro do cofre',
      expires_at TEXT,
      revoked INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS document_share_events (
      id TEXT PRIMARY KEY,
      share_id TEXT NOT NULL REFERENCES document_shares(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL,
      event_type TEXT NOT NULL CHECK(event_type IN ('VIEW', 'DOWNLOAD', 'UPLOAD', 'DENIED_PIN', 'EXPIRED_ATTEMPT', 'CREATED', 'UPDATED', 'RENEWED', 'REVOKED', 'REACTIVATED')),
      actor_label TEXT NOT NULL DEFAULT '',
      detail TEXT,
      ip_address TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_share_events_share_created ON document_share_events(share_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS client_onboarding_steps (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      code TEXT NOT NULL DEFAULT '',
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      category TEXT NOT NULL DEFAULT 'DOCUMENTOS' CHECK(category IN ('DOCUMENTOS', 'ACESSOS', 'FISCAL', 'CONTRATO', 'PORTAL')),
      required INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'PENDING' CHECK(status IN ('PENDING', 'DONE', 'SKIPPED')),
      owner_department_id TEXT REFERENCES departments(id) ON DELETE SET NULL,
      due_date TEXT,
      note TEXT,
      completed_by_name TEXT,
      completed_at TEXT,
      sort_order INTEGER NOT NULL DEFAULT 100,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_onboarding_steps_client_sort ON client_onboarding_steps(client_id, sort_order ASC, created_at ASC);

    CREATE TABLE IF NOT EXISTS client_import_batches (
      id TEXT PRIMARY KEY,
      filename TEXT NOT NULL,
      total_rows INTEGER NOT NULL DEFAULT 0,
      created_count INTEGER NOT NULL DEFAULT 0,
      skipped_count INTEGER NOT NULL DEFAULT 0,
      error_count INTEGER NOT NULL DEFAULT 0,
      imported_by_id TEXT NOT NULL,
      imported_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS native_forms (
      id TEXT PRIMARY KEY,
      slug TEXT UNIQUE NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      questions_json TEXT NOT NULL DEFAULT '[]',
      active INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS form_submissions (
      id TEXT PRIMARY KEY,
      form_id TEXT NOT NULL REFERENCES native_forms(id) ON DELETE CASCADE,
      request_id TEXT,
      client_id TEXT,
      respondent_name TEXT NOT NULL DEFAULT 'Anônimo',
      respondent_email TEXT,
      answers_json TEXT NOT NULL DEFAULT '[]',
      triage_status TEXT NOT NULL DEFAULT 'NEW' CHECK(triage_status IN ('NEW', 'IN_REVIEW', 'CONVERTED', 'ARCHIVED')),
      triage_note TEXT,
      triaged_by TEXT,
      triaged_by_name TEXT,
      triaged_at TEXT,
      submitted_by_user_id TEXT,
      submitted_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS request_types (
      id TEXT PRIMARY KEY,
      code TEXT NOT NULL DEFAULT '',
      name TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      department_id TEXT NOT NULL REFERENCES departments(id),
      sla_days INTEGER NOT NULL DEFAULT 3,
      default_priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK(default_priority IN ('LOW', 'NORMAL', 'HIGH')),
      client_visible INTEGER NOT NULL DEFAULT 1,
      active INTEGER NOT NULL DEFAULT 1,
      native_form_id TEXT REFERENCES native_forms(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS request_type_fields (
      id TEXT PRIMARY KEY,
      request_type_id TEXT NOT NULL REFERENCES request_types(id) ON DELETE CASCADE,
      key TEXT NOT NULL,
      label TEXT NOT NULL,
      field_type TEXT NOT NULL,
      options_json TEXT NOT NULL DEFAULT '[]',
      required INTEGER NOT NULL DEFAULT 0,
      position INTEGER NOT NULL DEFAULT 0,
      validation_json TEXT NOT NULL DEFAULT '{}'
    );

    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      protocol TEXT UNIQUE NOT NULL,
      client_id TEXT NOT NULL REFERENCES clients(id),
      request_type_id TEXT NOT NULL REFERENCES request_types(id),
      department_id TEXT NOT NULL REFERENCES departments(id),
      assignee_id TEXT REFERENCES employees(id),
      status TEXT NOT NULL DEFAULT 'OPEN' CHECK(status IN ('OPEN', 'IN_PROGRESS', 'WAITING_CLIENT', 'DONE', 'CANCELLED')),
      priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK(priority IN ('LOW', 'NORMAL', 'HIGH')),
      due_at TEXT NOT NULL,
      sla_paused_at TEXT,
      sla_paused_total_ms INTEGER NOT NULL DEFAULT 0,
      data_json TEXT NOT NULL DEFAULT '{}',
      type_snapshot_json TEXT NOT NULL DEFAULT '{}',
      meeting_room_code TEXT,
      meeting_title TEXT,
      meeting_starts_at TEXT,
      meeting_duration_min INTEGER DEFAULT 45,
      meeting_external_url TEXT,
      meeting_created_by TEXT,
      created_by TEXT NOT NULL REFERENCES users(id),
      created_at TEXT NOT NULL,
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS request_attachments (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      document_id TEXT NOT NULL,
      name TEXT NOT NULL,
      mime TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      storage_name TEXT,
      uploaded_by TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      sender_user_id TEXT NOT NULL REFERENCES users(id),
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      body TEXT NOT NULL,
      is_internal INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      read_at TEXT
    );

    CREATE TABLE IF NOT EXISTS request_events (
      id TEXT PRIMARY KEY,
      request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      payload_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS obligation_templates (
      id TEXT PRIMARY KEY,
      code TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      scope TEXT NOT NULL DEFAULT 'FEDERAL',
      jurisdiction TEXT NOT NULL DEFAULT 'Nacional',
      department_id TEXT,
      due_rule_json TEXT NOT NULL,
      regimes_json TEXT NOT NULL,
      reminder_days_before INTEGER NOT NULL DEFAULT 5,
      reminder_channels_json TEXT NOT NULL DEFAULT '["email","whatsapp"]',
      auto_task_days_before INTEGER NOT NULL DEFAULT 7,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS client_obligations (
      id TEXT PRIMARY KEY,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      template_id TEXT NOT NULL REFERENCES obligation_templates(id),
      competence TEXT NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'done', 'late')),
      done_at TEXT,
      done_by TEXT,
      UNIQUE(client_id, template_id, competence)
    );

    CREATE TABLE IF NOT EXISTS obligation_reminders (
      id TEXT PRIMARY KEY,
      obligation_id TEXT NOT NULL REFERENCES client_obligations(id) ON DELETE CASCADE,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      channel TEXT NOT NULL CHECK(channel IN ('email', 'whatsapp')),
      recipient TEXT NOT NULL,
      message TEXT NOT NULL,
      trigger_days_before INTEGER NOT NULL DEFAULT 5,
      status TEXT NOT NULL DEFAULT 'sent' CHECK(status IN ('sent', 'failed')),
      delivery_provider TEXT NOT NULL DEFAULT 'outbox',
      external_message_id TEXT,
      sent_at TEXT NOT NULL,
      sent_by TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS email_templates (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'GERAL' CHECK(category IN ('FISCAL', 'CONTABIL', 'DP', 'SOCIETARIO', 'GERAL')),
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      active INTEGER NOT NULL DEFAULT 1,
      usage_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS outbox_emails (
      id TEXT PRIMARY KEY,
      client_id TEXT REFERENCES clients(id) ON DELETE SET NULL,
      obligation_id TEXT REFERENCES client_obligations(id) ON DELETE SET NULL,
      template_id TEXT REFERENCES email_templates(id) ON DELETE SET NULL,
      category TEXT NOT NULL DEFAULT 'GERAL',
      to_email TEXT NOT NULL,
      subject TEXT NOT NULL,
      body TEXT NOT NULL,
      signature TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'outbox_stored' CHECK(status IN ('smtp_sent', 'outbox_stored', 'failed')),
      provider TEXT NOT NULL DEFAULT 'outbox',
      message_id TEXT,
      error_message TEXT,
      sent_by TEXT NOT NULL,
      sent_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS fiscal_tasks (
      id TEXT PRIMARY KEY,
      obligation_id TEXT REFERENCES client_obligations(id) ON DELETE SET NULL,
      client_id TEXT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      department_id TEXT NOT NULL REFERENCES departments(id),
      assignee_id TEXT REFERENCES employees(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'TODO' CHECK(status IN ('TODO', 'IN_PROGRESS', 'DONE')),
      priority TEXT NOT NULL DEFAULT 'NORMAL' CHECK(priority IN ('NORMAL', 'HIGH', 'URGENT')),
      auto_generated INTEGER NOT NULL DEFAULT 1,
      routing_reason TEXT NOT NULL DEFAULT 'portfolio_primary',
      created_at TEXT NOT NULL,
      completed_at TEXT,
      completed_by TEXT
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      type TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      entity_type TEXT NOT NULL DEFAULT '',
      entity_id TEXT NOT NULL DEFAULT '',
      read_at TEXT,
      archived_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      actor_user_id TEXT NOT NULL,
      actor_name TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      before_json TEXT,
      after_json TEXT,
      ip TEXT NOT NULL DEFAULT '',
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS idempotency_keys (
      key TEXT PRIMARY KEY,
      response_status INTEGER NOT NULL,
      response_body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS protocol_counters (
      year INTEGER PRIMARY KEY,
      last_seq INTEGER NOT NULL
    );

    -- Composite performance indexes for high-frequency scoped queries
    CREATE INDEX IF NOT EXISTS idx_requests_client_status ON requests(client_id, status);
    CREATE INDEX IF NOT EXISTS idx_requests_dept_status_due ON requests(department_id, status, due_at);
    CREATE INDEX IF NOT EXISTS idx_requests_assignee_status ON requests(assignee_id, status);
    CREATE INDEX IF NOT EXISTS idx_messages_request_created ON messages(request_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_documents_client_parent ON documents(client_id, parent_folder_id);
    CREATE INDEX IF NOT EXISTS idx_obligations_client_comp ON client_obligations(client_id, competence, status);
    CREATE INDEX IF NOT EXISTS idx_fiscal_tasks_assignee_status ON fiscal_tasks(assignee_id, status);
    CREATE INDEX IF NOT EXISTS idx_notifications_user_read_created ON notifications(user_id, read_at, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_audit_logs_created_actor ON audit_logs(created_at DESC, actor_user_id);
    CREATE INDEX IF NOT EXISTS idx_refresh_tokens_session ON refresh_tokens(session_id, user_id);

    CREATE TABLE IF NOT EXISTS push_subscriptions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      endpoint TEXT NOT NULL,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      user_agent TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(user_id, endpoint)
    );

    CREATE TABLE IF NOT EXISTS notification_preferences (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      push_enabled INTEGER NOT NULL DEFAULT 1,
      notify_new_requests INTEGER NOT NULL DEFAULT 1,
      notify_messages INTEGER NOT NULL DEFAULT 1,
      notify_deadlines INTEGER NOT NULL DEFAULT 1,
      notify_documents INTEGER NOT NULL DEFAULT 1,
      notify_team INTEGER NOT NULL DEFAULT 1,
      in_app_toast_enabled INTEGER NOT NULL DEFAULT 1,
      quiet_hours_enabled INTEGER NOT NULL DEFAULT 0,
      quiet_hours_start TEXT NOT NULL DEFAULT '22:00',
      quiet_hours_end TEXT NOT NULL DEFAULT '07:00',
      background_only INTEGER NOT NULL DEFAULT 0,
      poll_interval_sec INTEGER NOT NULL DEFAULT 15,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS document_models (
      id TEXT PRIMARY KEY,
      office_id TEXT NOT NULL DEFAULT 'default',
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      doc_kind TEXT NOT NULL DEFAULT 'tax_guide',
      department_id TEXT,
      linked_template_id TEXT,
      vault_folder_name TEXT,
      identifier_keywords_json TEXT NOT NULL DEFAULT '[]',
      cnpj_regex TEXT,
      competence_regex TEXT,
      due_date_regex TEXT,
      amount_regex TEXT,
      auto_publish_on_high_confidence INTEGER NOT NULL DEFAULT 0,
      active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS smart_inbox_items (
      id TEXT PRIMARY KEY,
      office_id TEXT NOT NULL DEFAULT 'default',
      batch_id TEXT NOT NULL,
      original_filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size INTEGER NOT NULL DEFAULT 0,
      storage_name TEXT NOT NULL,
      file_sha256 TEXT NOT NULL,
      extracted_text_preview TEXT NOT NULL DEFAULT '',
      matched_model_id TEXT,
      matched_client_id TEXT,
      matched_obligation_id TEXT,
      extracted_cnpj TEXT,
      extracted_competence TEXT,
      extracted_due_date TEXT,
      extracted_amount_cents INTEGER,
      confidence_score INTEGER NOT NULL DEFAULT 0,
      signals_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'pending_review',
      review_note TEXT,
      uploaded_by TEXT NOT NULL,
      uploaded_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      processed_at TEXT,
      processed_by TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_smart_inbox_sha256 ON smart_inbox_items(file_sha256);
    CREATE INDEX IF NOT EXISTS idx_smart_inbox_status ON smart_inbox_items(status, created_at DESC);
  `);

  const ensureColumn = (table: string, column: string, definition: string) => {
    const cols = db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
    if (!cols.some((c) => c.name === column)) {
      db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
    }
  };

  ensureColumn('users', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('departments', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('clients', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('request_types', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('requests', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('obligation_templates', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('obligation_templates', 'delivery_mode', "TEXT NOT NULL DEFAULT 'internal'");
  ensureColumn('obligation_templates', 'competence_offset', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('obligation_templates', 'target_scope', "TEXT NOT NULL DEFAULT 'by_regime'");
  ensureColumn('obligation_templates', 'target_client_ids_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('obligation_templates', 'vault_folder_name', 'TEXT');
  ensureColumn('obligation_templates', 'client_reminder_days_before', 'INTEGER NOT NULL DEFAULT 3');
  ensureColumn('document_models', 'field_rules_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('document_models', 'sample_filename', 'TEXT');
  ensureColumn('document_models', 'sample_mime_type', 'TEXT');
  ensureColumn('document_models', 'sample_storage_name', 'TEXT');
  ensureColumn('client_obligations', 'document_id', 'TEXT');
  ensureColumn('client_obligations', 'published_to_client_at', 'TEXT');
  ensureColumn('client_obligations', 'tax_amount_cents', 'INTEGER');
  ensureColumn('client_obligations', 'client_paid_at', 'TEXT');
  ensureColumn('client_obligations', 'payment_receipt_document_id', 'TEXT');
  ensureColumn('client_obligations', 'completion_note', 'TEXT');
  ensureColumn('client_obligations', 'rectified_at', 'TEXT');
  ensureColumn('native_forms', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('email_templates', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('documents', 'office_id', "TEXT NOT NULL DEFAULT 'default'");
  ensureColumn('audit_logs', 'office_id', "TEXT NOT NULL DEFAULT 'default'");

  const tenantIso = new Date().toISOString();
  db.prepare(
    `INSERT OR IGNORE INTO tenants (id, slug, name, plan, status, created_at, updated_at)
     VALUES ('default', 'matriz', 'ContaCRM Escritório Contábil', 'standard', 'active', ?, ?)`,
  ).run(tenantIso, tenantIso);

  // Safe forward-migration columns for any existing SQLite DB on disk
  ensureColumn('users', 'password_hash', 'TEXT');
  ensureColumn('users', 'totp_secret', 'TEXT');
  ensureColumn('users', 'pending_totp_secret', 'TEXT');
  ensureColumn('users', 'ical_token', 'TEXT');
  ensureColumn('departments', 'code', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('departments', 'description', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('departments', 'color', "TEXT NOT NULL DEFAULT 'amber'");
  ensureColumn('departments', 'sla_target_pct', 'INTEGER NOT NULL DEFAULT 90');
  ensureColumn('employees', 'view_all_scope', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('employees', 'default_start_view', "TEXT NOT NULL DEFAULT 'auto'");
  ensureColumn('employees', 'default_fiscal_view', "TEXT NOT NULL DEFAULT 'auto'");
  ensureColumn('employees', 'phone', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('employees', 'role_title', "TEXT NOT NULL DEFAULT 'Analista Contábil'");
  ensureColumn('employees', 'crc_number', 'TEXT');
  ensureColumn('notifications', 'archived_at', 'TEXT');
  ensureColumn('notification_preferences', 'notify_documents', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('notification_preferences', 'notify_team', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('notification_preferences', 'in_app_toast_enabled', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('notification_preferences', 'quiet_hours_enabled', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('notification_preferences', 'quiet_hours_start', "TEXT NOT NULL DEFAULT '22:00'");
  ensureColumn('notification_preferences', 'quiet_hours_end', "TEXT NOT NULL DEFAULT '07:00'");
  ensureColumn('refresh_tokens', 'session_id', 'TEXT');
  ensureColumn('refresh_tokens', 'ip', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('refresh_tokens', 'user_agent', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('refresh_tokens', 'device_label', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('refresh_tokens', 'last_active_at', 'TEXT');
  ensureColumn('refresh_tokens', 'revoked_at', 'TEXT');
  ensureColumn('refresh_tokens', 'revoked_reason', 'TEXT');
  ensureColumn('employees', 'crc_uf', 'TEXT');
  ensureColumn('employees', 'crc_status', "TEXT NOT NULL DEFAULT 'NOT_REQUIRED'");
  ensureColumn('employees', 'crc_expires_at', 'TEXT');
  ensureColumn('employees', 'absence_reason', 'TEXT');
  ensureColumn('employees', 'absence_until', 'TEXT');
  ensureColumn('documents', 'client_visible', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('documents', 'review_status', "TEXT NOT NULL DEFAULT 'APPROVED'");
  ensureColumn('documents', 'review_note', 'TEXT');
  ensureColumn('documents', 'reviewed_by', 'TEXT');
  ensureColumn('documents', 'reviewed_by_name', 'TEXT');
  ensureColumn('documents', 'reviewed_at', 'TEXT');
  ensureColumn('documents', 'category', "TEXT NOT NULL DEFAULT 'GERAL'");
  ensureColumn('documents', 'competence', 'TEXT');
  ensureColumn('document_shares', 'passcode_hash', 'TEXT');
  ensureColumn('document_shares', 'max_accesses', 'INTEGER');
  ensureColumn('document_shares', 'note', 'TEXT');
  ensureColumn('document_shares', 'updated_at', 'TEXT');
  ensureColumn('document_shares', 'revoked_at', 'TEXT');
  ensureColumn('document_shares', 'revoked_by_name', 'TEXT');
  ensureColumn('form_submissions', 'triage_status', "TEXT NOT NULL DEFAULT 'NEW'");
  ensureColumn('form_submissions', 'triage_note', 'TEXT');
  ensureColumn('form_submissions', 'triaged_by', 'TEXT');
  ensureColumn('form_submissions', 'triaged_by_name', 'TEXT');
  ensureColumn('form_submissions', 'triaged_at', 'TEXT');
  ensureColumn('outbox_emails', 'template_id', 'TEXT');
  ensureColumn('outbox_emails', 'category', "TEXT NOT NULL DEFAULT 'GERAL'");
  ensureColumn('outbox_emails', 'channel', "TEXT NOT NULL DEFAULT 'email'");
  ensureColumn('outbox_emails', 'attachment_name', 'TEXT');
  ensureColumn('office_config', 'whatsapp_provider', "TEXT NOT NULL DEFAULT 'off'");
  ensureColumn('office_config', 'whatsapp_base_url', 'TEXT');
  ensureColumn('office_config', 'whatsapp_instance', 'TEXT');
  ensureColumn('office_config', 'whatsapp_api_key', 'TEXT');
  ensureColumn('office_config', 'whatsapp_phone_number_id', 'TEXT');
  ensureColumn('office_config', 'whatsapp_access_token', 'TEXT');
  ensureColumn('clients', 'notify_whatsapp_guides', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('request_types', 'native_form_id', 'TEXT');
  ensureColumn('request_types', 'code', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('request_types', 'instructions', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('request_types', 'default_priority', "TEXT NOT NULL DEFAULT 'NORMAL'");
  ensureColumn('request_types', 'client_visible', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('requests', 'sla_paused_at', 'TEXT');
  ensureColumn('requests', 'sla_paused_total_ms', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('requests', 'meeting_room_code', 'TEXT');
  ensureColumn('requests', 'meeting_title', 'TEXT');
  ensureColumn('requests', 'meeting_starts_at', 'TEXT');
  ensureColumn('requests', 'meeting_duration_min', 'INTEGER DEFAULT 45');
  ensureColumn('requests', 'meeting_external_url', 'TEXT');
  ensureColumn('requests', 'meeting_created_by', 'TEXT');
  ensureColumn('request_attachments', 'document_id', 'TEXT');
  ensureColumn('messages', 'is_internal', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('obligation_reminders', 'delivery_provider', "TEXT NOT NULL DEFAULT 'outbox'");
  ensureColumn('obligation_reminders', 'external_message_id', 'TEXT');
  ensureColumn('obligation_templates', 'scope', "TEXT NOT NULL DEFAULT 'FEDERAL'");
  ensureColumn('obligation_templates', 'jurisdiction', "TEXT NOT NULL DEFAULT 'Nacional'");
  ensureColumn('obligation_templates', 'department_id', 'TEXT');
  ensureColumn('obligation_templates', 'reminder_days_before', 'INTEGER NOT NULL DEFAULT 5');
  ensureColumn('obligation_templates', 'reminder_channels_json', 'TEXT NOT NULL DEFAULT \'["email","whatsapp"]\'');
  ensureColumn('obligation_templates', 'auto_task_days_before', 'INTEGER NOT NULL DEFAULT 7');

  // Normalize legacy folder mime types to open standard inode/directory
  db.prepare(`UPDATE documents SET mime_type = 'inode/directory' WHERE is_folder = 1 AND mime_type != 'inode/directory'`).run();

  // Migrate legacy request_attachments table if drive_file_id column (formerly NOT NULL) still exists
  const attCols = db.prepare(`PRAGMA table_info(request_attachments)`).all() as { name: string }[];
  if (attCols.some((c) => c.name === 'drive_file_id')) {
    db.exec(`
      UPDATE request_attachments SET document_id = drive_file_id WHERE document_id IS NULL;
      CREATE TABLE request_attachments_new (
        id TEXT PRIMARY KEY,
        request_id TEXT NOT NULL REFERENCES requests(id) ON DELETE CASCADE,
        document_id TEXT NOT NULL,
        name TEXT NOT NULL,
        mime TEXT NOT NULL,
        size INTEGER NOT NULL DEFAULT 0,
        storage_name TEXT,
        uploaded_by TEXT NOT NULL,
        uploaded_by_name TEXT NOT NULL,
        created_at TEXT NOT NULL
      );
      INSERT INTO request_attachments_new (id, request_id, document_id, name, mime, size, storage_name, uploaded_by, uploaded_by_name, created_at)
      SELECT id, request_id, COALESCE(document_id, drive_file_id, id), name, mime, size, storage_name, uploaded_by, uploaded_by_name, created_at
      FROM request_attachments;
      DROP TABLE request_attachments;
      ALTER TABLE request_attachments_new RENAME TO request_attachments;
    `);
  }

  const defaultDemoMode = 0;
  const defaultDemoTotp = null;
  db.prepare(
    `INSERT OR IGNORE INTO office_config (
       id, office_name, office_email, default_email_signature, ical_token, demo_mode, demo_totp_code
     ) VALUES ('default', 'ContaCRM Escritório Contábil', 'contato@contacrm.com.br', 'Atenciosamente, Equipe Contábil ContaCRM', ?, ?, ?)`,
  ).run(newSecureToken(18), defaultDemoMode, defaultDemoTotp);

  // Sync protocol_counters with any existing requests on startup
  const existingProtocols = db
    .prepare(`SELECT protocol FROM requests`)
    .all() as { protocol: string }[];
  const maxByYear = new Map<number, number>();
  for (const row of existingProtocols) {
    const parts = String(row.protocol || '').split('-');
    const yr = Number.parseInt(parts[0] || '', 10);
    const seq = Number.parseInt(parts[1] || '', 10);
    if (Number.isFinite(yr) && Number.isFinite(seq)) {
      const prev = maxByYear.get(yr) || 0;
      if (seq > prev) maxByYear.set(yr, seq);
    }
  }
  const upsertCounter = db.prepare(
    `INSERT INTO protocol_counters (year, last_seq) VALUES (?, ?)
     ON CONFLICT(year) DO UPDATE SET last_seq = MAX(last_seq, excluded.last_seq)`,
  );
  for (const [yr, seq] of maxByYear.entries()) {
    upsertCounter.run(yr, seq);
  }

  const cfgRow = db.prepare(`SELECT ical_token FROM office_config WHERE id = 'default'`).get() as { ical_token: string } | undefined;
  if (cfgRow && !cfgRow.ical_token) {
    db.prepare(`UPDATE office_config SET ical_token = ? WHERE id = 'default'`).run(newSecureToken(18));
  }

  // Backfill TOTP secrets & personal iCal tokens and encrypt any plaintext secrets at rest
  const allUsers = db
    .prepare(`SELECT id, totp_secret, pending_totp_secret, ical_token FROM users`)
    .all() as {
    id: string;
    totp_secret: string | null;
    pending_totp_secret: string | null;
    ical_token: string | null;
  }[];
  if (allUsers.length > 0) {
    const upd = db.prepare(
      `UPDATE users SET totp_secret = ?, pending_totp_secret = ?, ical_token = ? WHERE id = ?`,
    );
    for (const u of allUsers) {
      const rawTotp = u.totp_secret && u.totp_secret.trim() ? u.totp_secret : generateTotpSecret();
      const encTotp = encryptSecret(rawTotp);
      const encPending =
        u.pending_totp_secret && u.pending_totp_secret.trim()
          ? encryptSecret(u.pending_totp_secret)
          : null;
      const ical = u.ical_token && u.ical_token.trim() ? u.ical_token : newSecureToken(18);
      if (
        encTotp !== u.totp_secret ||
        encPending !== u.pending_totp_secret ||
        ical !== u.ical_token
      ) {
        upd.run(encTotp, encPending, ical, u.id);
      }
    }
  }

  // Encrypt any legacy plaintext smtp_pass in office_config
  const smtpPassRow = db
    .prepare(`SELECT smtp_pass FROM office_config WHERE id = 'default'`)
    .get() as { smtp_pass: string | null } | undefined;
  if (smtpPassRow?.smtp_pass && !isEncryptedSecret(smtpPassRow.smtp_pass)) {
    db.prepare(`UPDATE office_config SET smtp_pass = ? WHERE id = 'default'`).run(
      encryptSecret(smtpPassRow.smtp_pass),
    );
  }

  ensureAuditImmutabilityTriggers();
}

export function ensureAuditImmutabilityTriggers(): void {
  db.exec(`
    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_update
    BEFORE UPDATE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'audit_logs é somente inserção (imutável)');
    END;

    CREATE TRIGGER IF NOT EXISTS trg_audit_logs_no_delete
    BEFORE DELETE ON audit_logs
    BEGIN
      SELECT RAISE(ABORT, 'audit_logs é somente inserção (imutável)');
    END;
  `);
}

export function dropAuditImmutabilityTriggers(): void {
  db.exec(`
    DROP TRIGGER IF EXISTS trg_audit_logs_no_update;
    DROP TRIGGER IF EXISTS trg_audit_logs_no_delete;
  `);
}

function resolveActivityEntityLabel(
  entityType: string,
  entityId: string,
  after?: Record<string, unknown> | null,
): string | null {
  try {
    if (entityType === 'request') {
      if (after && typeof after.protocol === 'string' && after.protocol.trim()) {
        return after.protocol.trim();
      }
      const row = db
        .prepare(`SELECT protocol FROM requests WHERE id = ?`)
        .get(entityId) as { protocol: string } | undefined;
      return row?.protocol ?? null;
    }
    if (entityType === 'client') {
      const row = db
        .prepare(`SELECT COALESCE(NULLIF(trade_name, ''), legal_name) as label FROM clients WHERE id = ?`)
        .get(entityId) as { label: string } | undefined;
      return row?.label ?? null;
    }
    if (entityType === 'obligation') {
      const row = db
        .prepare(
          `SELECT t.code || ' (' || o.competence || ')' as label
           FROM client_obligations o
           JOIN obligation_templates t ON t.id = o.template_id
           WHERE o.id = ?`,
        )
        .get(entityId) as { label: string } | undefined;
      return row?.label ?? null;
    }
    if (entityType === 'fiscal_task') {
      if (after && typeof after.title === 'string' && after.title.trim()) {
        return after.title.trim();
      }
      const row = db
        .prepare(`SELECT title FROM fiscal_tasks WHERE id = ?`)
        .get(entityId) as { title: string } | undefined;
      return row?.title ?? null;
    }
    if (entityType === 'document') {
      const row = db
        .prepare(`SELECT name FROM documents WHERE id = ?`)
        .get(entityId) as { name: string } | undefined;
      return row?.name ?? null;
    }
  } catch {
    // Fallback gracefully if entity was deleted or unavailable
  }
  return null;
}

export function getRecentTeamActivity(
  departmentId: string | null,
  limit = TEAM_ACTIVITY_LIMIT,
): TeamActivityItem[] {
  const safeLimit = Math.max(1, Math.min(20, Math.floor(limit)));
  const sql = departmentId
    ? `SELECT a.id, a.actor_user_id, a.actor_name, a.action, a.entity_type, a.entity_id,
              a.before_json, a.after_json, a.created_at,
              e.department_id, d.name as department_name
       FROM audit_logs a
       INNER JOIN employees e ON e.user_id = a.actor_user_id AND e.active = 1
       INNER JOIN departments d ON d.id = e.department_id
       WHERE a.action NOT LIKE 'auth.%'
         AND a.action NOT LIKE 'user.%'
         AND a.action NOT LIKE 'system.%'
         AND e.department_id = ?
       ORDER BY a.created_at DESC
       LIMIT ?`
    : `SELECT a.id, a.actor_user_id, a.actor_name, a.action, a.entity_type, a.entity_id,
              a.before_json, a.after_json, a.created_at,
              e.department_id, d.name as department_name
       FROM audit_logs a
       INNER JOIN employees e ON e.user_id = a.actor_user_id AND e.active = 1
       INNER JOIN departments d ON d.id = e.department_id
       WHERE a.action NOT LIKE 'auth.%'
         AND a.action NOT LIKE 'user.%'
         AND a.action NOT LIKE 'system.%'
       ORDER BY a.created_at DESC
       LIMIT ?`;

  const rows = (
    departmentId
      ? db.prepare(sql).all(departmentId, safeLimit)
      : db.prepare(sql).all(safeLimit)
  ) as {
    id: string;
    actor_user_id: string;
    actor_name: string;
    action: string;
    entity_type: string;
    entity_id: string;
    before_json: string | null;
    after_json: string | null;
    created_at: string;
    department_id: string;
    department_name: string;
  }[];

  return rows.map((row) => {
    let before: Record<string, unknown> | null = null;
    let after: Record<string, unknown> | null = null;
    try {
      before = row.before_json ? (JSON.parse(row.before_json) as Record<string, unknown>) : null;
    } catch {
      before = null;
    }
    try {
      after = row.after_json ? (JSON.parse(row.after_json) as Record<string, unknown>) : null;
    } catch {
      after = null;
    }
    const entityLabel = resolveActivityEntityLabel(row.entity_type, row.entity_id, after);
    return buildTeamActivityItem({
      id: row.id,
      actor_user_id: row.actor_user_id,
      actor_name: row.actor_name,
      department_id: row.department_id,
      department_name: row.department_name,
      action: row.action,
      entity_type: row.entity_type,
      entity_id: row.entity_id,
      entity_label: entityLabel,
      before,
      after,
      created_at: row.created_at,
    });
  });
}

export function resolveOfficeId(ctx?: { office_id?: string | null } | null): string {
  const raw = String(ctx?.office_id || '').trim();
  return raw || 'default';
}

export function writeAuditLog(params: {
  actorUserId: string;
  actorName: string;
  action: string;
  entityType: string;
  entityId: string;
  officeId?: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  ip?: string;
  userAgent?: string;
  createdAt?: string;
}): void {
  const id = newId();
  const createdAt = params.createdAt || new Date().toISOString();
  const officeId = String(params.officeId || '').trim() || 'default';
  db.prepare(
    `INSERT INTO audit_logs (id, office_id, actor_user_id, actor_name, action, entity_type, entity_id, before_json, after_json, ip, user_agent, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    officeId,
    params.actorUserId,
    params.actorName,
    params.action,
    params.entityType,
    params.entityId,
    params.before ? JSON.stringify(params.before) : null,
    params.after ? JSON.stringify(params.after) : null,
    params.ip || '127.0.0.1',
    params.userAgent || 'ContaCRM-Web',
    createdAt,
  );

  if (teamActivityListener && isOperationalTeamAction(params.action)) {
    const empRow = db
      .prepare(
        `SELECT e.department_id, d.name as department_name
         FROM employees e
         INNER JOIN departments d ON d.id = e.department_id
         WHERE e.user_id = ? AND e.active = 1
         LIMIT 1`,
      )
      .get(params.actorUserId) as { department_id: string; department_name: string } | undefined;

    if (empRow) {
      const entityLabel = resolveActivityEntityLabel(
        params.entityType,
        params.entityId,
        params.after ?? null,
      );
      const activity = buildTeamActivityItem({
        id,
        actor_user_id: params.actorUserId,
        actor_name: params.actorName,
        department_id: empRow.department_id,
        department_name: empRow.department_name,
        action: params.action,
        entity_type: params.entityType,
        entity_id: params.entityId,
        entity_label: entityLabel,
        before: params.before ?? null,
        after: params.after ?? null,
        created_at: createdAt,
      });
      teamActivityListener(activity);
    }
  }
}

export function createNotification(params: {
  userId: string;
  type: string;
  title: string;
  body: string;
  entityType?: string;
  entityId?: string;
}): void {
  const id = newId();
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO notifications (id, user_id, type, title, body, entity_type, entity_id, read_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
  ).run(
    id,
    params.userId,
    params.type,
    params.title,
    params.body,
    params.entityType || '',
    params.entityId || '',
    createdAt,
  );

  if (notificationListener) {
    notificationListener(params.userId, {
      id,
      user_id: params.userId,
      type: params.type,
      title: params.title,
      body: params.body,
      entity_type: params.entityType || '',
      entity_id: params.entityId || '',
      read_at: null,
      created_at: createdAt,
    });
  }
}

export interface AuthContext {
  user_id: string;
  office_id: string;
  email: string;
  name: string;
  role: UserRole;
  is_manager: boolean;
  view_all_scope: boolean;
  default_start_view: 'auto' | 'dash' | 'cal' | 'reqs' | 'docs' | 'clients';
  default_fiscal_view: 'auto' | 'calendar' | 'matrix' | 'list';
  employee_id: string | null;
  department_id: string | null;
  client_id: string | null;
  ical_token: string | null;
}

export function getAuthContextByUserId(userId: string): AuthContext | null {
  const user = db
    .prepare(`SELECT id, office_id, email, name, role, status, ical_token FROM users WHERE id = ?`)
    .get(userId) as
    | {
        id: string;
        office_id: string | null;
        email: string;
        name: string;
        role: UserRole;
        status: string;
        ical_token: string | null;
      }
    | undefined;

  if (!user || user.status !== 'active') return null;

  const emp = db
    .prepare(
      `SELECT id, department_id, view_all_scope, default_start_view, default_fiscal_view
       FROM employees WHERE user_id = ? AND active = 1`,
    )
    .get(user.id) as
    | {
        id: string;
        department_id: string | null;
        view_all_scope: number;
        default_start_view?: string | null;
        default_fiscal_view?: string | null;
      }
    | undefined;

  const isManager = emp
    ? Boolean(
        db
          .prepare(`SELECT 1 FROM departments WHERE manager_id = ? AND active = 1 LIMIT 1`)
          .get(emp.id),
      )
    : false;

  const cli = db
    .prepare(`SELECT client_id FROM client_users WHERE user_id = ? LIMIT 1`)
    .get(user.id) as { client_id: string } | undefined;

  return {
    user_id: user.id,
    office_id: user.office_id || 'default',
    email: user.email,
    name: user.name,
    role: user.role,
    is_manager: isManager,
    view_all_scope: Boolean(emp?.view_all_scope),
    default_start_view:
      emp?.default_start_view === 'dash' ||
      emp?.default_start_view === 'cal' ||
      emp?.default_start_view === 'reqs' ||
      emp?.default_start_view === 'docs' ||
      emp?.default_start_view === 'clients'
        ? emp.default_start_view
        : 'auto',
    default_fiscal_view:
      emp?.default_fiscal_view === 'calendar' ||
      emp?.default_fiscal_view === 'matrix' ||
      emp?.default_fiscal_view === 'list'
        ? emp.default_fiscal_view
        : 'auto',
    employee_id: emp?.id ?? null,
    department_id: emp?.department_id ?? null,
    client_id: cli?.client_id ?? null,
    ical_token: user.ical_token ?? null,
  };
}

export function hasUnrestrictedAccess(ctx: AuthContext): boolean {
  return hasUnrestrictedEmployeeScope(ctx);
}

export function getAccessibleClientsScope(ctx: AuthContext): {
  unrestricted: boolean;
  portfolioIds: Set<string>;
  temporaryIds: Set<string>;
  allIds: Set<string>;
} {
  if (hasUnrestrictedAccess(ctx)) {
    return {
      unrestricted: true,
      portfolioIds: new Set(),
      temporaryIds: new Set(),
      allIds: new Set(),
    };
  }

  if (ctx.role === 'client_user') {
    const set = new Set<string>(ctx.client_id ? [ctx.client_id] : []);
    return {
      unrestricted: false,
      portfolioIds: set,
      temporaryIds: new Set(),
      allIds: set,
    };
  }

  const portfolioIds = new Set<string>();
  const temporaryIds = new Set<string>();

  if (ctx.employee_id) {
    const assigned = db
      .prepare(
        `SELECT DISTINCT client_id FROM client_assignments
         WHERE (employee_id = ? OR backup_employee_id = ?) AND ends_at IS NULL`,
      )
      .all(ctx.employee_id, ctx.employee_id) as { client_id: string }[];
    for (const r of assigned) portfolioIds.add(r.client_id);

    const tempReqs = db
      .prepare(
        `SELECT DISTINCT client_id FROM requests
         WHERE assignee_id = ? AND status NOT IN ('DONE', 'CANCELLED')`,
      )
      .all(ctx.employee_id) as { client_id: string }[];
    for (const r of tempReqs) {
      if (!portfolioIds.has(r.client_id)) {
        temporaryIds.add(r.client_id);
      }
    }

    const tempTasks = db
      .prepare(
        `SELECT DISTINCT client_id FROM fiscal_tasks
         WHERE assignee_id = ? AND status != 'DONE'`,
      )
      .all(ctx.employee_id) as { client_id: string }[];
    for (const r of tempTasks) {
      if (r.client_id && !portfolioIds.has(r.client_id)) {
        temporaryIds.add(r.client_id);
      }
    }
  }

  const allIds = new Set<string>([...portfolioIds, ...temporaryIds]);
  return { unrestricted: false, portfolioIds, temporaryIds, allIds };
}

export function canAccessClient(ctx: AuthContext, clientId: string): boolean {
  const officeId = resolveOfficeId(ctx);
  const clientRow = db
    .prepare(`SELECT COALESCE(office_id, 'default') as office_id FROM clients WHERE id = ?`)
    .get(clientId) as { office_id: string } | undefined;
  if (!clientRow || clientRow.office_id !== officeId) {
    return false;
  }
  const scope = getAccessibleClientsScope(ctx);
  if (scope.unrestricted) return true;
  return scope.allIds.has(clientId);
}

export function canAccessRequest(
  ctx: AuthContext,
  reqRow: RequestScopeTarget & { office_id?: string | null },
  precomputedScope?: { unrestricted: boolean; allIds: Set<string> },
): boolean {
  const officeId = resolveOfficeId(ctx);
  if (reqRow.office_id && String(reqRow.office_id) !== officeId) {
    return false;
  }
  if (!reqRow.office_id && reqRow.client_id) {
    const clientRow = db
      .prepare(`SELECT COALESCE(office_id, 'default') as office_id FROM clients WHERE id = ?`)
      .get(reqRow.client_id) as { office_id: string } | undefined;
    if (clientRow && clientRow.office_id !== officeId) {
      return false;
    }
  }
  if (hasUnrestrictedAccess(ctx)) return true;
  const scope = precomputedScope || getAccessibleClientsScope(ctx);
  return canEmployeeAccessRequestRecord(ctx, reqRow, scope.allIds);
}

export function canAccessFiscalTask(
  ctx: AuthContext,
  taskRow: FiscalTaskScopeTarget,
  precomputedScope?: { unrestricted: boolean; allIds: Set<string> },
): boolean {
  if (hasUnrestrictedAccess(ctx)) return true;
  const scope = precomputedScope || getAccessibleClientsScope(ctx);
  return canEmployeeAccessFiscalTaskRecord(ctx, taskRow, scope.allIds);
}

export function canAccessObligation(
  ctx: AuthContext,
  obRow: ObligationScopeTarget,
  precomputedScope?: { unrestricted: boolean; allIds: Set<string> },
): boolean {
  if (hasUnrestrictedAccess(ctx)) return true;
  const scope = precomputedScope || getAccessibleClientsScope(ctx);
  return canEmployeeAccessObligationRecord(ctx, obRow, scope.allIds);
}

export function getClientPermissions(clientId: string): {
  can_view: boolean;
  can_upload: boolean;
  can_create_folder: boolean;
  can_delete: boolean;
} {
  const row = db
    .prepare(`SELECT * FROM client_permissions WHERE client_id = ?`)
    .get(clientId) as
    | {
        can_view: number;
        can_upload: number;
        can_create_folder: number;
        can_delete: number;
      }
    | undefined;

  if (!row) {
    return {
      can_view: true,
      can_upload: false,
      can_create_folder: false,
      can_delete: false,
    };
  }
  return {
    can_view: Boolean(row.can_view),
    can_upload: Boolean(row.can_upload),
    can_create_folder: Boolean(row.can_create_folder),
    can_delete: Boolean(row.can_delete),
  };
}

export function syncObligationsForClients(year: number, month1Based: number, clientId?: string): number {
  const templatesRaw = db
    .prepare(
      `SELECT id, code, name, due_rule_json, regimes_json, active,
              competence_offset, target_scope, target_client_ids_json
       FROM obligation_templates
       WHERE active = 1`,
    )
    .all() as {
    id: string;
    code: string;
    name: string;
    due_rule_json: string;
    regimes_json: string;
    active: number;
    competence_offset: number | null;
    target_scope: string | null;
    target_client_ids_json: string | null;
  }[];

  const templates: ObligationTemplateRule[] = templatesRaw.map((t) => {
    const rule = JSON.parse(t.due_rule_json);
    let targetClientIds: string[] = [];
    try {
      const parsed = JSON.parse(t.target_client_ids_json || '[]');
      if (Array.isArray(parsed)) targetClientIds = parsed.map(String);
    } catch {
      targetClientIds = [];
    }
    return {
      id: t.id,
      code: t.code,
      name: t.name,
      day: rule.day,
      frequency: rule.frequency || 'monthly',
      due_months: Array.isArray(rule.months) ? rule.months : undefined,
      competence_offset: Number(t.competence_offset ?? 0),
      business_day_adjust: rule.business_day_adjust || 'previous',
      regimes: JSON.parse(t.regimes_json) as TaxRegime[],
      target_scope: t.target_scope === 'selected_clients' ? 'selected_clients' : 'by_regime',
      target_client_ids: targetClientIds,
      active: Boolean(t.active),
    };
  });

  const clients = clientId
    ? (db
        .prepare(`SELECT id, tax_regime FROM clients WHERE id = ? AND status = 'active'`)
        .all(clientId) as { id: string; tax_regime: TaxRegime }[])
    : (db
        .prepare(`SELECT id, tax_regime FROM clients WHERE status = 'active'`)
        .all() as { id: string; tax_regime: TaxRegime }[]);

  const insert = db.prepare(
    `INSERT OR IGNORE INTO client_obligations (id, client_id, template_id, competence, due_date, status, done_at, done_by)
     VALUES (?, ?, ?, ?, ?, 'pending', NULL, NULL)`,
  );

  let inserted = 0;
  const tx = db.transaction(() => {
    for (const cli of clients) {
      const items = generateObligationsForClient({
        clientId: cli.id,
        taxRegime: cli.tax_regime,
        templates,
        year,
        month1Based,
      });
      for (const item of items) {
        const res = insert.run(newId(), cli.id, item.template_id, item.competence, item.due_date);
        inserted += res.changes;
      }
    }
  });
  tx();
  return inserted;
}

export function runFiscalAutomations(
  actorUserId = 'system',
  actorName = 'Automação Fiscal',
): { reminders_created: number; tasks_created: number } {
  const todayIso = new Date().toISOString().slice(0, 10);
  const fiscalDept = db
    .prepare(`SELECT id, manager_id FROM departments WHERE active = 1 ORDER BY CASE WHEN lower(name) = 'fiscal' THEN 0 ELSE 1 END, name ASC LIMIT 1`)
    .get() as { id: string; manager_id: string | null } | undefined;

  if (!fiscalDept) {
    return { reminders_created: 0, tasks_created: 0 };
  }

  const depts = db.prepare(`SELECT id, manager_id FROM departments WHERE active = 1`).all() as {
    id: string;
    manager_id: string | null;
  }[];
  const deptManagers = new Map(depts.map((d) => [d.id, d.manager_id]));

  const obRows = db
    .prepare(
      `SELECT o.id, o.client_id, COALESCE(NULLIF(c.trade_name, ''), c.legal_name) as client_name,
              c.email as client_email, c.phone as client_phone,
              o.template_id, t.code, t.name, o.competence, o.due_date, o.status,
              o.published_to_client_at, o.client_paid_at,
              t.department_id, t.delivery_mode, t.client_reminder_days_before,
              t.reminder_days_before, t.reminder_channels_json, t.auto_task_days_before
       FROM client_obligations o
       JOIN clients c ON c.id = o.client_id
       JOIN obligation_templates t ON t.id = o.template_id
       WHERE c.status = 'active' AND t.active = 1
         AND (o.status != 'done' OR (t.delivery_mode = 'client_tax' AND o.published_to_client_at IS NOT NULL AND o.client_paid_at IS NULL))`,
    )
    .all() as Record<string, unknown>[];

  const obligations: AutomationObligationInput[] = obRows.map((r) => {
    const depId = r.department_id ? String(r.department_id) : fiscalDept.id;
    let channels: ('email' | 'whatsapp')[] = ['email', 'whatsapp'];
    try {
      const parsed = JSON.parse(String(r.reminder_channels_json || '["email","whatsapp"]'));
      if (Array.isArray(parsed)) {
        channels = parsed.filter((c): c is 'email' | 'whatsapp' => c === 'email' || c === 'whatsapp');
      }
    } catch {
      channels = ['email', 'whatsapp'];
    }
    const rawDelivery = String(r.delivery_mode || 'internal');
    const deliveryMode =
      rawDelivery === 'client_tax' || rawDelivery === 'client_doc' ? rawDelivery : 'internal';
    return {
      id: String(r.id),
      client_id: String(r.client_id),
      client_name: String(r.client_name),
      client_email: String(r.client_email || ''),
      client_phone: String(r.client_phone || ''),
      template_id: String(r.template_id),
      code: String(r.code),
      name: String(r.name),
      competence: String(r.competence),
      due_date: String(r.due_date),
      status: r.status as ObligationStatus,
      department_id: depId,
      department_manager_id: deptManagers.get(depId) ?? null,
      reminder_days_before: Number(r.reminder_days_before ?? 5),
      reminder_channels: channels,
      auto_task_days_before: Number(r.auto_task_days_before ?? 7),
      delivery_mode: deliveryMode,
      published_to_client_at: r.published_to_client_at ? String(r.published_to_client_at) : null,
      client_paid_at: r.client_paid_at ? String(r.client_paid_at) : null,
      client_reminder_days_before: Number(r.client_reminder_days_before ?? 3),
    };
  });

  const existingReminderKeys = new Set<string>(
    (
      db.prepare(`SELECT obligation_id, channel FROM obligation_reminders`).all() as {
        obligation_id: string;
        channel: string;
      }[]
    ).map((r) => `${r.obligation_id}:${r.channel}`),
  );

  const existingTaskObligationIds = new Set<string>(
    (
      db.prepare(`SELECT obligation_id FROM fiscal_tasks WHERE obligation_id IS NOT NULL`).all() as {
        obligation_id: string;
      }[]
    ).map((r) => r.obligation_id),
  );

  const assignments = db
    .prepare(`SELECT client_id, department_id, employee_id, backup_employee_id FROM client_assignments WHERE ends_at IS NULL`)
    .all() as RoutingAssignment[];

  const empRows = db
    .prepare(
      `SELECT e.id, e.user_id, e.department_id, e.active, e.absent, e.max_concurrent, e.last_assigned_at,
              (SELECT COUNT(*) FROM requests r WHERE r.assignee_id = e.id AND r.status NOT IN ('DONE', 'CANCELLED')) +
              (SELECT COUNT(*) FROM fiscal_tasks ft WHERE ft.assignee_id = e.id AND ft.status != 'DONE') as open_requests
       FROM employees e`,
    )
    .all() as (RoutingEmployee & { user_id: string })[];

  const employees: RoutingEmployee[] = empRows.map((e) => ({
    ...e,
    active: Boolean(e.active),
    absent: Boolean(e.absent),
  }));
  const empUserById = new Map(empRows.map((e) => [e.id, e.user_id]));

  const plan = evaluateDeadlineAutomations({
    obligations,
    todayIso,
    existingReminderKeys,
    existingTaskObligationIds,
    assignments,
    employees,
  });

  if (plan.reminders.length === 0 && plan.tasks.length === 0) {
    return { reminders_created: 0, tasks_created: 0 };
  }

  const iso = new Date().toISOString();
  const insReminder = db.prepare(
    `INSERT INTO obligation_reminders (id, obligation_id, client_id, channel, recipient, message, trigger_days_before, status, delivery_provider, sent_at, sent_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'sent', 'outbox', ?, ?)`,
  );
  const insOutbox = db.prepare(
    `INSERT INTO outbox_emails (id, client_id, obligation_id, to_email, subject, body, signature, status, provider, message_id, error_message, sent_by, sent_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 'outbox_stored', 'outbox', ?, NULL, ?, ?)`,
  );
  const insTask = db.prepare(
    `INSERT INTO fiscal_tasks (id, obligation_id, client_id, department_id, assignee_id, title, description, due_date, status, priority, auto_generated, routing_reason, created_at, completed_at, completed_by)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'TODO', ?, 1, ?, ?, NULL, NULL)`,
  );

  const officeSigRow = db
    .prepare(`SELECT default_email_signature FROM office_config WHERE id = 'default'`)
    .get() as { default_email_signature?: string } | undefined;
  const sig = officeSigRow?.default_email_signature || 'Atenciosamente, Equipe Contábil ContaCRM';

  const tx = db.transaction(() => {
    for (const rem of plan.reminders) {
      const remId = newId();
      insReminder.run(
        remId,
        rem.obligation_id,
        rem.client_id,
        rem.channel,
        rem.recipient,
        rem.message,
        rem.trigger_days_before,
        iso,
        actorName,
      );

      if (rem.channel === 'email') {
        const outboxId = newId();
        insOutbox.run(
          outboxId,
          rem.client_id,
          rem.obligation_id,
          rem.recipient,
          'Lembrete Automático de Prazo Fiscal — ContaCRM',
          rem.message,
          sig,
          `<outbox-${outboxId}@contacrm.local>`,
          actorName,
          iso,
        );
      }

      const clientUsers = db
        .prepare(`SELECT user_id FROM client_users WHERE client_id = ?`)
        .all(rem.client_id) as { user_id: string }[];
      for (const cu of clientUsers) {
        createNotification({
          userId: cu.user_id,
          type: 'fiscal_reminder',
          title: `Lembrete ${rem.channel === 'whatsapp' ? 'WhatsApp' : 'E-mail'} — Prazo fiscal`,
          body: rem.message,
          entityType: 'obligation',
          entityId: rem.obligation_id,
        });
      }

      writeAuditLog({
        actorUserId,
        actorName,
        action: 'obligation.reminder_sent',
        entityType: 'obligation',
        entityId: rem.obligation_id,
        after: { channel: rem.channel, recipient: rem.recipient, trigger_days_before: rem.trigger_days_before },
      });
    }

    for (const task of plan.tasks) {
      const taskId = newId();
      insTask.run(
        taskId,
        task.obligation_id,
        task.client_id,
        task.department_id,
        task.assignee_id,
        task.title,
        task.description,
        task.due_date,
        task.priority,
        task.routing_reason,
        iso,
      );

      if (task.assignee_id) {
        db.prepare(`UPDATE employees SET last_assigned_at = ? WHERE id = ?`).run(iso, task.assignee_id);
        const targetUserId = empUserById.get(task.assignee_id);
        if (targetUserId) {
          createNotification({
            userId: targetUserId,
            type: 'fiscal_task_assigned',
            title: 'Nova tarefa fiscal automática',
            body: `${task.title} (vencimento em ${task.due_date.split('-').reverse().join('/')}).`,
            entityType: 'fiscal_task',
            entityId: taskId,
          });
        }
      }

      writeAuditLog({
        actorUserId,
        actorName,
        action: 'fiscal_task.auto_created',
        entityType: 'obligation',
        entityId: task.obligation_id,
        after: { task_id: taskId, title: task.title, priority: task.priority, assignee_id: task.assignee_id },
      });
    }
  });
  tx();

  return { reminders_created: plan.reminders.length, tasks_created: plan.tasks.length };
}

export function nextProtocol(): string {
  const year = new Date().getFullYear();
  const row = db
    .prepare(
      `INSERT INTO protocol_counters (year, last_seq) VALUES (?, 1)
       ON CONFLICT(year) DO UPDATE SET last_seq = last_seq + 1
       RETURNING last_seq`,
    )
    .get(year) as { last_seq: number };

  let seq = Number(row?.last_seq || 1);

  // Guard against any pre-seeded or manually inserted request protocol higher than counter
  const maxExisting = db
    .prepare(`SELECT protocol FROM requests WHERE protocol LIKE ? ORDER BY protocol DESC LIMIT 1`)
    .get(`${year}-%`) as { protocol: string } | undefined;
  if (maxExisting) {
    const parts = maxExisting.protocol.split('-');
    const parsed = Number.parseInt(parts[1] || '0', 10);
    if (!Number.isNaN(parsed) && parsed >= seq) {
      seq = parsed + 1;
      db.prepare(`UPDATE protocol_counters SET last_seq = ? WHERE year = ?`).run(seq, year);
    }
  }

  return `${year}-${String(seq).padStart(6, '0')}`;
}

export function ensureClientVaultFolder(
  clientId: string,
  folderPath: string | null | undefined,
  createdBy: string,
  createdByName: string,
  clientVisible: boolean,
  category: string = 'FISCAL',
): string | null {
  const cleaned = String(folderPath || '')
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
  if (cleaned.length === 0) return null;

  let parentId: string | null = null;
  const iso = new Date().toISOString();
  const visibleFlag = clientVisible ? 1 : 0;

  for (const segment of cleaned) {
    const existing = (
      parentId
        ? db
            .prepare(
              `SELECT id FROM documents
               WHERE client_id = ? AND parent_folder_id = ? AND is_folder = 1 AND lower(name) = lower(?)
               LIMIT 1`,
            )
            .get(clientId, parentId, segment)
        : db
            .prepare(
              `SELECT id FROM documents
               WHERE client_id = ? AND parent_folder_id IS NULL AND is_folder = 1 AND lower(name) = lower(?)
               LIMIT 1`,
            )
            .get(clientId, segment)
    ) as { id: string } | undefined;

    if (existing) {
      parentId = existing.id;
      if (clientVisible) {
        db.prepare(`UPDATE documents SET client_visible = 1 WHERE id = ? AND client_visible = 0`).run(
          existing.id,
        );
      }
    } else {
      const folderId = newId();
      db.prepare(
        `INSERT INTO documents (
           id, client_id, parent_folder_id, name, mime_type, size, is_folder, client_visible,
           review_status, category, competence, storage_name, uploaded_by, uploaded_by_name, modified_at
         ) VALUES (?, ?, ?, ?, 'inode/directory', 0, 1, ?, 'APPROVED', ?, NULL, NULL, ?, ?, ?)`,
      ).run(folderId, clientId, parentId, segment, visibleFlag, category, createdBy, createdByName, iso);
      parentId = folderId;
    }
  }

  return parentId;
}

initSchema();
