export type UserRole = 'admin' | 'employee' | 'client_user';
export type DocumentType = 'CNPJ' | 'CPF';
export type TaxRegime = 'MEI' | 'SIMPLES' | 'PRESUMIDO' | 'REAL' | 'PF';
export type CompanySize = 'MEI' | 'ME' | 'EPP' | 'MEDIO' | 'GRANDE';
export type ClientStatus = 'active' | 'inactive';
export type RequestStatus = 'OPEN' | 'IN_PROGRESS' | 'WAITING_CLIENT' | 'DONE' | 'CANCELLED';
export type RequestPriority = 'LOW' | 'NORMAL' | 'HIGH';
export type SlaStatus = 'on_time' | 'at_risk' | 'late' | 'paused';
export type FieldType = 'text' | 'textarea' | 'number' | 'date' | 'file' | 'select' | 'checkbox';
export type ObligationStatus = 'pending' | 'done' | 'late';
export type ObligationFrequency = 'monthly' | 'quarterly' | 'yearly' | 'once';
export type ObligationDeliveryMode = 'internal' | 'client_tax' | 'client_doc';
export type ObligationTargetScope = 'by_regime' | 'selected_clients';
export type DocumentModelKind = 'tax_guide' | 'payroll_doc' | 'accounting_report' | 'other';
export type DocumentFieldRole =
  | 'model_identifier'
  | 'cnpj_cpf'
  | 'competence'
  | 'due_date'
  | 'amount'
  | 'other';
export type DocumentFieldDataType = 'text' | 'date' | 'cnpj_cpf' | 'currency';
export type DocumentFieldMask =
  | 'text_contains'
  | 'MM/AAAA'
  | 'MMMM/AAAA'
  | 'MMMM de AAAA'
  | 'DD/MM/AAAA'
  | 'AAAA-MM'
  | 'MMAAAA'
  | 'CNPJ_14'
  | 'CNPJ_ROOT_8'
  | 'CPF_11'
  | 'BRL_CURRENCY';

export interface DocumentFieldRule {
  id: string;
  role: DocumentFieldRole;
  data_type: DocumentFieldDataType;
  anchor: string;
  mask?: DocumentFieldMask;
  required?: boolean;
}
export type SmartInboxStatus = 'pending_review' | 'approved' | 'rejected' | 'duplicate';
export type EmployeeStartView = 'auto' | 'dash' | 'cal' | 'reqs' | 'docs' | 'clients';
export type FiscalDefaultView = 'auto' | 'calendar' | 'matrix' | 'list';
export type BusinessDayAdjust = 'none' | 'previous' | 'next';
export type ShareRole = 'reader' | 'writer';

export interface Me {
  user_id: string;
  email: string;
  name: string;
  role: UserRole;
  is_manager: boolean;
  employee_id: string | null;
  department_id?: string | null;
  view_all_scope?: boolean;
  default_start_view?: EmployeeStartView;
  default_fiscal_view?: FiscalDefaultView;
  client_id: string | null;
  client_name?: string | null;
  totp_enabled: boolean;
  ical_token?: string | null;
  position?: string;
  department_name?: string;
}

export type UserProfile = Me;

export interface SecurityProfile {
  totp_enabled: boolean;
  totp_secret_masked: string;
  manual_secret: string;
  otpauth_uri: string;
  qr_data_url: string;
  ical_token: string;
  ical_feed_path: string;
  last_login_at: string | null;
}

export type UserSecurityProfile = SecurityProfile;

export interface DemoAccount {
  id?: string;
  email: string;
  name: string;
  role: UserRole;
  is_manager: boolean;
  view_all_scope?: boolean;
  label: string;
  department?: string;
  department_name?: string;
  position?: string;
  client_name?: string;
}

export interface DemoAccountsResponse {
  demo_mode: boolean;
  demo_password: string | null;
  demo_totp_code: string | null;
  accounts: DemoAccount[];
}

export interface Address {
  cep?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  ibge?: string;
}

export interface Assignment {
  id?: string;
  department_id: string;
  department_name?: string;
  employee_id: string;
  employee_name?: string;
  backup_employee_id: string | null;
  backup_employee_name?: string | null;
}

export type ClientAssignment = Assignment;

export interface ClientPartner {
  id: string;
  client_id: string;
  name: string;
  cpf: string;
  cpf_masked?: string;
  role: string;
  share_pct: number;
}

export type Partner = ClientPartner;

export interface ClientPermissions {
  can_view: boolean;
  can_upload: boolean;
  can_create_folder: boolean;
  can_delete: boolean;
}

export type ClientPermission = ClientPermissions;

export interface Client {
  id: string;
  document_type: DocumentType;
  document: string;
  legal_name: string;
  trade_name: string;
  tax_regime: TaxRegime;
  company_size: CompanySize;
  legal_nature: string;
  main_cnae: string;
  secondary_cnaes: string[];
  state_registration: string;
  municipal_registration: string;
  opened_at: string;
  email: string;
  phone: string;
  notify_whatsapp_guides?: boolean;
  address: Address;
  notes: string;
  status: ClientStatus;
  assignments: Assignment[];
  partners?: ClientPartner[];
  permissions?: ClientPermissions;
  temporary_access?: boolean;
  created_at: string;
  updated_at: string;
}

export type ClientHealthLevel = 'healthy' | 'attention' | 'critical';

export type ClientNoteCategory = 'geral' | 'fiscal' | 'financeiro' | 'risco' | 'alinhamento';

export interface ClientRiskFlag {
  code:
    | 'late_requests'
    | 'late_obligations'
    | 'at_risk_requests'
    | 'urgent_fiscal_tasks'
    | 'waiting_client_requests'
    | 'upcoming_obligations'
    | 'unassigned_departments';
  severity: 'critical' | 'attention';
  label: string;
  count: number;
}

export interface ClientHealthMetrics {
  open_requests: number;
  late_requests: number;
  at_risk_requests: number;
  waiting_client_requests: number;
  pending_obligations: number;
  late_obligations: number;
  upcoming_obligations_7d: number;
  open_fiscal_tasks: number;
  urgent_fiscal_tasks: number;
  documents_count: number;
  active_shares_count: number;
  missing_departments_count: number;
  notes_count: number;
  last_activity_at: string | null;
}

export interface ClientHealthSummary extends ClientHealthMetrics {
  client_id: string;
  level: ClientHealthLevel;
  label: string;
  summary: string;
  pending_total: number;
  priority_weight: number;
  risk_flags: ClientRiskFlag[];
}

export interface ClientNote {
  id: string;
  client_id: string;
  author_user_id: string;
  author_name: string;
  category: ClientNoteCategory;
  content: string;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export interface ClientOverview360 {
  client: Client;
  health: ClientHealthSummary;
  partners: ClientPartner[];
  permissions: ClientPermissions;
  open_requests: ServiceRequest[];
  obligations: Obligation[];
  fiscal_tasks: FiscalTask[];
  recent_documents: DocumentItem[];
  active_shares: DocumentShare[];
  notes: ClientNote[];
  recent_activity: AuditLog[];
}

export type DocumentReviewStatus = 'PENDING_REVIEW' | 'APPROVED' | 'REJECTED';

export type DocumentCategory =
  | 'FISCAL'
  | 'CONTABIL'
  | 'DP'
  | 'SOCIETARIO'
  | 'FINANCEIRO'
  | 'GERAL';

export interface DocumentItem {
  id: string;
  client_id: string;
  client_name?: string;
  client_document?: string;
  parent_folder_id: string | null;
  folder_name?: string | null;
  name: string;
  mime_type: string;
  size: number;
  size_bytes?: number;
  is_folder: boolean;
  client_visible: boolean;
  review_status?: DocumentReviewStatus;
  review_note?: string | null;
  reviewed_by?: string | null;
  reviewed_by_name?: string | null;
  reviewed_at?: string | null;
  category?: DocumentCategory;
  competence?: string | null;
  modified_at: string;
  created_at?: string;
  uploaded_by: string;
  uploaded_by_name?: string;
  uploaded_by_role?: string;
  has_binary?: boolean;
}

export type CrmDocument = DocumentItem;

export interface DocumentReviewPayload {
  review_status: DocumentReviewStatus;
  review_note?: string | null;
  category?: DocumentCategory;
  competence?: string | null;
}

export interface BulkDocumentReviewPayload {
  document_ids: string[];
  review_status: DocumentReviewStatus;
  review_note?: string | null;
}

export interface BulkDocumentReviewSkippedItem {
  id: string;
  name?: string;
  reason: string;
}

export interface BulkDocumentReviewResult {
  review_status: DocumentReviewStatus;
  updated_count: number;
  skipped_count: number;
  updated: DocumentItem[];
  skipped: BulkDocumentReviewSkippedItem[];
}

export type DocumentPendencyStatus = 'OPEN' | 'SUBMITTED' | 'RESOLVED';

export interface DocumentPendency {
  id: string;
  client_id: string;
  client_name?: string;
  title: string;
  category: DocumentCategory;
  competence: string | null;
  due_date: string | null;
  status: DocumentPendencyStatus;
  note: string | null;
  linked_document_id: string | null;
  linked_document_name?: string | null;
  requested_by: string;
  requested_by_name: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by_name: string | null;
}

export type DocumentShareStatus =
  | 'ACTIVE'
  | 'EXPIRING_SOON'
  | 'EXPIRED'
  | 'LIMIT_REACHED'
  | 'REVOKED';

export type DocumentShareEventType =
  | 'VIEW'
  | 'DOWNLOAD'
  | 'UPLOAD'
  | 'DENIED_PIN'
  | 'EXPIRED_ATTEMPT'
  | 'CREATED'
  | 'UPDATED'
  | 'RENEWED'
  | 'REVOKED'
  | 'REACTIVATED';

export interface DocumentShareEvent {
  id: string;
  share_id: string;
  client_id: string;
  event_type: DocumentShareEventType;
  actor_label: string;
  detail: string | null;
  ip_masked: string;
  user_agent: string | null;
  created_at: string;
}

export interface DocumentShare {
  id: string;
  client_id: string;
  client_name?: string;
  folder_id: string | null;
  folder_name?: string | null;
  document_name?: string | null;
  token: string;
  share_path: string;
  recipient_email: string | null;
  email?: string | null;
  role: 'reader' | 'writer';
  label: string;
  expires_at: string | null;
  revoked: boolean;
  revoked_at?: string | null;
  revoked_by_name?: string | null;
  has_passcode?: boolean;
  max_accesses?: number | null;
  note?: string | null;
  status?: DocumentShareStatus;
  views_count?: number;
  downloads_count?: number;
  uploads_count?: number;
  created_by: string;
  created_at: string;
  updated_at?: string | null;
  access_count: number;
  last_accessed_at: string | null;
}

export interface DocumentShareDetail extends DocumentShare {
  events: DocumentShareEvent[];
}

export interface SharesHubSummary {
  total: number;
  active: number;
  expiring_soon: number;
  expired_or_limit: number;
  revoked: number;
  total_accesses: number;
  writer_count: number;
  protected_count: number;
}

export interface SharesHubResponse {
  data: DocumentShare[];
  summary: SharesHubSummary;
}

export interface DocumentSharePreview {
  client_id: string;
  client_name: string;
  recipient_email: string;
  proposed_role: 'none' | 'reader' | 'writer';
  active_shares_count: number;
  permissions: ClientPermissions;
}

export interface PublicSharePayload {
  token: string;
  label: string;
  role: 'reader' | 'writer';
  client_name: string;
  folder_name: string | null;
  expires_at: string | null;
  requires_passcode?: boolean;
  max_accesses?: number | null;
  access_count?: number;
  documents: DocumentItem[];
}

export type PublicShareRoomData = PublicSharePayload;

export type NativeFormQuestionType =
  | 'SHORT_TEXT'
  | 'PARAGRAPH'
  | 'MULTIPLE_CHOICE'
  | 'CHECKBOX'
  | 'DROPDOWN'
  | 'DATE';

export interface NativeFormQuestionInput {
  id?: string;
  title: string;
  description?: string;
  type: NativeFormQuestionType;
  required: boolean;
  options?: string[];
}

export interface NativeFormQuestion {
  id: string;
  title: string;
  label?: string;
  description?: string;
  type: NativeFormQuestionType;
  required: boolean;
  options?: string[];
}

export interface NativeFormItem {
  id: string;
  slug: string;
  title: string;
  description: string;
  share_path: string;
  questions: NativeFormQuestion[];
  active: boolean;
  created_by: string;
  linked_types_count?: number;
  linked_request_type_id?: string | null;
  linked_request_type_name?: string | null;
  submissions_count?: number;
  pending_submissions_count?: number;
  created_at: string;
  updated_at: string;
}

export type NativeForm = NativeFormItem;

export type FormSubmissionTriageStatus = 'NEW' | 'IN_REVIEW' | 'CONVERTED' | 'ARCHIVED';

export interface FormSubmissionAnswer {
  question_id: string;
  question_title: string;
  answer: string;
}

export interface FormSubmission {
  id: string;
  form_id: string;
  form_title?: string;
  form_slug?: string;
  linked_request_type_id?: string | null;
  request_id: string | null;
  request_protocol?: string | null;
  client_id: string | null;
  client_name?: string | null;
  respondent_name: string;
  respondent_email: string | null;
  submitted_by_name?: string;
  submitted_by_email?: string | null;
  answers: FormSubmissionAnswer[];
  triage_status?: FormSubmissionTriageStatus;
  triage_note?: string | null;
  triaged_by?: string | null;
  triaged_by_name?: string | null;
  triaged_at?: string | null;
  submitted_at: string;
  created_at?: string;
}

export interface FormSubmissionTriagePayload {
  triage_status: FormSubmissionTriageStatus;
  triage_note?: string | null;
  client_id?: string | null;
}

export interface BulkFormSubmissionsTriagePayload {
  submission_ids: string[];
  triage_status: Exclude<FormSubmissionTriageStatus, 'CONVERTED'>;
  triage_note?: string | null;
}

export interface BulkFormSubmissionsSkippedItem {
  id: string;
  respondent_name?: string;
  reason: string;
}

export interface BulkFormSubmissionsTriageResult {
  triage_status: Exclude<FormSubmissionTriageStatus, 'CONVERTED'>;
  updated_count: number;
  skipped_count: number;
  updated: FormSubmission[];
  skipped: BulkFormSubmissionsSkippedItem[];
}

export interface ConvertSubmissionToRequestPayload {
  client_id: string;
  request_type_id: string;
  priority?: RequestPriority;
  triage_note?: string | null;
}

export interface ConvertSubmissionToRequestResult {
  submission: FormSubmission;
  request: {
    id: string;
    protocol: string;
    client_id: string;
    request_type_id: string;
    department_id: string;
    assignee_id: string | null;
    status: RequestStatus;
    priority: RequestPriority;
    due_at: string;
  };
}

export interface RequestTypeField {
  id?: string;
  key: string;
  label: string;
  field_type: FieldType;
  options?: string[];
  required: boolean;
  position: number;
  validation?: Record<string, unknown>;
}

export type SlaHealthLevel = 'healthy' | 'attention' | 'critical' | 'no_data';

export interface RequestType {
  id: string;
  code?: string;
  name: string;
  description: string;
  instructions?: string;
  department_id: string;
  department_name?: string;
  sla_days: number;
  sla_hours?: number;
  default_priority?: RequestPriority;
  client_visible?: boolean;
  active: boolean;
  native_form_id?: string | null;
  native_form?: {
    id: string;
    slug: string;
    title: string;
    description?: string;
    share_path: string;
    questions_count: number;
    questions?: NativeFormQuestion[];
  } | null;
  fields: RequestTypeField[];
  total_requests?: number;
  open_requests?: number;
  completed_requests?: number;
  late_requests?: number;
  at_risk_requests?: number;
  sla_compliance_pct?: number | null;
  avg_resolution_hours?: number | null;
  last_request_at?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface RequestCatalogSummary {
  total_types: number;
  active_count: number;
  inactive_count: number;
  internal_only_count: number;
  with_form_count: number;
  with_fields_count: number;
  sla_alert_count: number;
  total_open_requests: number;
  total_late_requests: number;
  avg_sla_days: number;
  avg_sla_compliance_pct: number | null;
}

export interface RequestTypeFieldUsage {
  key: string;
  label: string;
  field_type: FieldType;
  required: boolean;
  filled_count: number;
  total_requests: number;
  fill_rate_pct: number;
}

export interface RequestTypeOverview {
  request_type: RequestType;
  sla_health: SlaHealthLevel;
  recent_requests: {
    id: string;
    protocol: string;
    client_id: string;
    client_name: string;
    assignee_name: string | null;
    status: RequestStatus;
    priority: RequestPriority;
    due_at: string;
    created_at: string;
    closed_at: string | null;
    sla_status: SlaStatus;
  }[];
  field_usage: RequestTypeFieldUsage[];
  recent_activity: AuditLog[];
}

export interface RequestEvent {
  id: string;
  request_id: string;
  type:
    | 'created'
    | 'assigned'
    | 'reassigned'
    | 'status_changed'
    | 'message'
    | 'attachment'
    | 'meeting'
    | 'meeting_cancelled'
    | 'form_submitted';
  actor_user_id: string;
  actor_name?: string;
  payload: Record<string, unknown>;
  created_at: string;
}

export interface RequestAttachment {
  id: string;
  request_id: string;
  document_id: string;
  name: string;
  mime: string;
  size: number;
  size_bytes?: number;
  uploaded_by: string;
  uploaded_by_name?: string;
  created_at: string;
}

export interface Message {
  id: string;
  request_id: string;
  sender_user_id: string;
  sender_name: string;
  sender_role: UserRole;
  body: string;
  is_internal: boolean;
  created_at: string;
  read_at: string | null;
}

export type RequestMessage = Message;

export interface RequestMeeting {
  room_code: string;
  title: string;
  starts_at: string;
  duration_min: number;
  external_url: string | null;
  created_by: string | null;
  ics_path: string;
}

export interface ServiceRequest {
  id: string;
  protocol: string;
  client_id: string;
  client_name?: string;
  client_legal_name?: string;
  request_type_id: string;
  request_type_name?: string;
  department_id: string;
  department_name?: string;
  assignee_id: string | null;
  assignee_name?: string | null;
  status: RequestStatus;
  priority: RequestPriority;
  subject?: string;
  due_at: string;
  sla_status: SlaStatus;
  data: Record<string, unknown>;
  type_snapshot: {
    name: string;
    sla_days: number;
    fields: RequestTypeField[];
    native_form?: {
      id: string;
      slug: string;
      title: string;
      description?: string;
      share_path: string;
      questions?: NativeFormQuestion[];
    } | null;
  };
  meeting_room_code?: string | null;
  meeting_room_id?: string | null;
  meeting_external_url?: string | null;
  meeting?: RequestMeeting | null;
  form_submissions?: FormSubmission[];
  messages_count?: number;
  created_by: string;
  created_at: string;
  closed_at: string | null;
  events?: RequestEvent[];
  attachments?: RequestAttachment[];
}

export type CrmRequest = ServiceRequest;

export interface BulkRequestsUpdatePayload {
  request_ids: string[];
  status?: RequestStatus;
  assignee_id?: string | null;
  priority?: RequestPriority;
}

export interface BulkRequestsSkippedItem {
  id: string;
  protocol?: string;
  reason: string;
}

export interface BulkRequestsUpdateResult {
  updated_count: number;
  skipped_count: number;
  updated: ServiceRequest[];
  skipped: BulkRequestsSkippedItem[];
}

export type DepartmentHealthLevel = 'healthy' | 'attention' | 'critical' | 'no_data';

export type DepartmentColorKey = 'amber' | 'sky' | 'emerald' | 'indigo' | 'rose' | 'slate';

export interface Department {
  id: string;
  code?: string;
  name: string;
  description?: string;
  color?: DepartmentColorKey;
  sla_target_pct?: number;
  manager_id: string | null;
  manager_name?: string | null;
  active: boolean;
  employees_count?: number;
  employee_count?: number;
  absent_employees_count?: number;
  request_types_count?: number;
  active_request_types_count?: number;
  open_requests?: number;
  completed_requests?: number;
  late_requests?: number;
  at_risk_requests?: number;
  open_fiscal_tasks?: number;
  portfolio_clients_count?: number;
  obligation_templates_count?: number;
  sla_compliance_pct?: number | null;
  avg_resolution_hours?: number | null;
  created_at?: string;
  updated_at?: string;
}

export interface DepartmentHubSummary {
  total_departments: number;
  active_count: number;
  inactive_count: number;
  without_manager_count: number;
  total_employees: number;
  total_absent_employees: number;
  total_services: number;
  total_open_requests: number;
  total_late_requests: number;
  total_open_fiscal_tasks: number;
  sla_alert_count: number;
  avg_sla_compliance_pct: number | null;
}

export interface DepartmentOverview {
  department: Department;
  health: DepartmentHealthLevel;
  team_members: {
    id: string;
    name: string;
    email: string;
    role_title: string;
    is_manager: boolean;
    absent: boolean;
    absence_reason: string | null;
    max_concurrent: number | null;
    open_requests: number;
    open_fiscal_tasks: number;
    total_workload: number;
    crc_status: CrcStatus;
  }[];
  services: {
    id: string;
    code: string;
    name: string;
    sla_days: number;
    active: boolean;
    client_visible: boolean;
    open_requests: number;
    late_requests: number;
    fields_count: number;
  }[];
  recent_requests: {
    id: string;
    protocol: string;
    client_id: string;
    client_name: string;
    request_type_name: string;
    assignee_name: string | null;
    status: RequestStatus;
    priority: RequestPriority;
    due_at: string;
    sla_status: SlaStatus;
  }[];
  open_fiscal_tasks: {
    id: string;
    title: string;
    client_id: string;
    client_name: string;
    assignee_name: string | null;
    due_date: string;
    status: FiscalTaskStatus;
    priority: FiscalTaskPriority;
  }[];
  portfolio_clients: {
    client_id: string;
    client_name: string;
    tax_regime: TaxRegime;
    primary_employee_name: string;
    backup_employee_name: string | null;
  }[];
  recent_activity: AuditLog[];
}

export type CrcStatus = 'ACTIVE' | 'PENDING' | 'EXPIRED' | 'NOT_REQUIRED';
export type WorkloadLevel = 'available' | 'balanced' | 'high' | 'overloaded';
export type CrcAlertLevel = 'ok' | 'expiring_soon' | 'expired' | 'pending' | 'not_required';

export interface Employee {
  id: string;
  user_id: string;
  name: string;
  email: string;
  phone?: string;
  department_id: string;
  department_name?: string;
  role?: string;
  system_role?: string;
  position?: string;
  role_title?: string;
  crc?: string | null;
  crc_number?: string | null;
  crc_uf?: string | null;
  crc_status?: CrcStatus;
  crc_expires_at?: string | null;
  absent: boolean;
  absence_reason?: string | null;
  absence_until?: string | null;
  max_concurrent: number | null;
  active: boolean;
  is_manager: boolean;
  view_all_scope?: boolean;
  default_start_view?: EmployeeStartView;
  default_fiscal_view?: FiscalDefaultView;
  totp_enabled?: boolean;
  open_requests: number;
  open_fiscal_tasks?: number;
  late_requests?: number;
  total_workload?: number;
  portfolio_count?: number;
  backup_portfolio_count?: number;
  last_assigned_at?: string | null;
  last_login_at?: string | null;
  is_online?: boolean;
  last_seen_at?: string | null;
}

export interface TeamHubSummary {
  total_active: number;
  total_inactive: number;
  overloaded_count: number;
  high_load_count: number;
  crc_alert_count: number;
  crc_expired_count: number;
  crc_expiring_soon_count: number;
  crc_pending_count: number;
  absent_count: number;
  unrestricted_count: number;
  total_open_workload: number;
  avg_utilization_pct: number;
}

export interface EmployeePortfolioItem {
  client_id: string;
  client_name: string;
  document: string;
  tax_regime: TaxRegime;
  department_id: string;
  department_name: string;
  role_type: 'primary' | 'backup';
}

export interface EmployeeOverview {
  employee: Employee;
  open_requests: {
    id: string;
    protocol: string;
    client_id: string;
    client_name: string;
    request_type_name: string;
    department_id: string;
    status: RequestStatus;
    priority: RequestPriority;
    due_at: string;
    sla_status: SlaStatus;
  }[];
  open_fiscal_tasks: {
    id: string;
    title: string;
    client_id: string;
    client_name: string;
    department_id: string;
    due_date: string;
    status: FiscalTaskStatus;
    priority: FiscalTaskPriority;
  }[];
  portfolio: EmployeePortfolioItem[];
  reassignment_candidates: {
    id: string;
    name: string;
    department_id: string;
    department_name: string;
    total_workload: number;
    max_concurrent: number | null;
    absent: boolean;
  }[];
  recent_activity: AuditLog[];
}

export interface EmployeeReassignPayload {
  target_employee_id: string;
  request_ids?: string[];
  task_ids?: string[];
  include_all_open?: boolean;
  reason?: string;
}

export interface EmployeeReassignResult {
  reassigned_requests: number;
  reassigned_tasks: number;
  source_employee_id: string;
  target_employee_id: string;
  target_employee_name: string;
}

export type TaxCalendarScope = 'FEDERAL' | 'ESTADUAL' | 'MUNICIPAL' | 'TRABALHISTA';
export type ObligationScope = TaxCalendarScope;
export type ReminderChannel = 'email' | 'whatsapp';
export type ReminderStatus = 'sent' | 'failed';
export type FiscalTaskStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';
export type FiscalTaskPriority = 'NORMAL' | 'HIGH' | 'URGENT';

export interface ObligationTemplate {
  id: string;
  code: string;
  name: string;
  scope: TaxCalendarScope;
  jurisdiction: string;
  department_id: string | null;
  department_name?: string | null;
  day?: number;
  due_day?: number;
  frequency?: string;
  business_day_adjust?: BusinessDayAdjust;
  due_rule: {
    day: number;
    frequency: ObligationFrequency;
    months?: number[];
    business_day_adjust: BusinessDayAdjust;
  };
  regimes: TaxRegime[];
  delivery_mode?: ObligationDeliveryMode;
  competence_offset?: number;
  target_scope?: ObligationTargetScope;
  target_client_ids?: string[];
  vault_folder_name?: string | null;
  client_reminder_days_before?: number;
  reminder_days_before: number | number[];
  reminder_channels: ReminderChannel[];
  auto_task_days_before: number;
  auto_create_task?: boolean;
  active: boolean;
}

export interface Obligation {
  id: string;
  client_id: string;
  client_name?: string;
  client_regime?: TaxRegime;
  client_email?: string;
  client_phone?: string;
  client_notify_whatsapp?: boolean;
  template_id: string;
  code: string;
  name: string;
  scope?: TaxCalendarScope;
  jurisdiction?: string;
  department_id?: string | null;
  department_name?: string | null;
  frequency?: ObligationFrequency;
  delivery_mode?: ObligationDeliveryMode;
  competence: string;
  due_date: string;
  status: ObligationStatus;
  done_at: string | null;
  done_by?: string | null;
  document_id?: string | null;
  document_name?: string | null;
  published_to_client_at?: string | null;
  tax_amount_cents?: number | null;
  client_paid_at?: string | null;
  payment_receipt_document_id?: string | null;
  payment_receipt_name?: string | null;
  completion_note?: string | null;
  rectified_at?: string | null;
  vault_folder_name?: string | null;
  days_remaining?: number;
  days_until_due?: number;
  reminder_days_before?: number;
  reminder_channels?: ReminderChannel[];
  auto_task_days_before?: number;
  reminders_sent?: number;
  reminders_count?: number;
  last_reminder_at?: string | null;
  task_id?: string | null;
  task_status?: FiscalTaskStatus | null;
  linked_task_id?: string | null;
  linked_task_status?: FiscalTaskStatus | null;
}

export type BulkObligationAction = 'complete' | 'reopen' | 'remind';

export interface BulkObligationsPayload {
  obligation_ids: string[];
  action: BulkObligationAction;
  channel?: ReminderChannel;
}

export interface BulkObligationsSkippedItem {
  id: string;
  code?: string;
  client_name?: string;
  reason: string;
}

export interface BulkObligationsResult {
  action: BulkObligationAction;
  updated_count: number;
  skipped_count: number;
  reminders_sent: number;
  updated: Obligation[];
  skipped: BulkObligationsSkippedItem[];
}

export interface ObligationReminder {
  id: string;
  obligation_id: string;
  client_id: string;
  client_name?: string;
  obligation_code?: string;
  obligation_name?: string;
  due_date?: string;
  competence?: string;
  channel: ReminderChannel;
  recipient: string;
  message: string;
  trigger_days_before: number;
  status: ReminderStatus;
  delivery_provider?: 'outbox' | 'smtp' | 'internal' | 'whatsapp_gateway';
  external_message_id?: string | null;
  sent_at: string;
  sent_by: string;
}

export type EmailTemplateCategory =
  | 'FISCAL'
  | 'CONTABIL'
  | 'DP'
  | 'SOCIETARIO'
  | 'GERAL';

export interface EmailTemplate {
  id: string;
  name: string;
  category: EmailTemplateCategory;
  subject: string;
  body: string;
  active: boolean;
  usage_count: number;
  created_by: string;
  created_at: string;
  updated_at: string;
}

export interface EmailTemplatePayload {
  name: string;
  category: EmailTemplateCategory;
  subject: string;
  body: string;
  active?: boolean;
}

export interface OutboxEmail {
  id: string;
  client_id: string | null;
  client_name?: string | null;
  obligation_id: string | null;
  template_id?: string | null;
  template_name?: string | null;
  category?: EmailTemplateCategory;
  channel?: 'email' | 'whatsapp';
  attachment_name?: string | null;
  to_email: string;
  subject: string;
  body: string;
  signature: string;
  status: 'smtp_sent' | 'outbox_stored' | 'failed';
  provider: 'smtp' | 'outbox' | 'evolution_api' | 'meta_cloud' | 'wa_me';
  message_id: string | null;
  error_message: string | null;
  sent_by: string;
  sent_at: string;
}

export interface BulkEmailSendPayload {
  client_ids: string[];
  template_id?: string | null;
  category?: EmailTemplateCategory;
  channel?: 'email' | 'whatsapp' | 'both';
  subject: string;
  body: string;
  competence?: string;
}

export interface BulkEmailSkippedItem {
  client_id: string;
  client_name?: string;
  email?: string;
  reason: string;
}

export interface BulkEmailSendResult {
  sent_count: number;
  skipped_count: number;
  sent: OutboxEmail[];
  skipped: BulkEmailSkippedItem[];
}

export interface BulkEmailResendResult {
  resent_count: number;
  skipped_count: number;
  resent: OutboxEmail[];
  skipped: { id: string; reason: string }[];
}

export interface FiscalTask {
  id: string;
  obligation_id: string | null;
  obligation_code?: string | null;
  competence?: string | null;
  client_id: string | null;
  client_name?: string;
  department_id: string;
  department_name?: string;
  assignee_id: string | null;
  assignee_name?: string | null;
  title: string;
  description: string;
  due_date: string;
  status: FiscalTaskStatus;
  priority: FiscalTaskPriority;
  auto_generated: boolean;
  routing_reason: string;
  created_at: string;
  completed_at: string | null;
  completed_by: string | null;
}

export type WhatsAppProviderType = 'off' | 'evolution_api' | 'meta_cloud';

export interface OfficeConfig {
  office_name: string;
  office_email: string;
  default_email_signature: string;
  smtp_host: string;
  smtp_port: number;
  smtp_secure: boolean;
  smtp_user: string;
  smtp_from: string;
  smtp_password_configured: boolean;
  smtp_configured?: boolean;
  smtp_source: 'env' | 'database' | 'none';
  whatsapp_provider: WhatsAppProviderType;
  whatsapp_base_url: string;
  whatsapp_instance: string;
  whatsapp_api_key_configured: boolean;
  whatsapp_phone_number_id: string;
  whatsapp_access_token_configured: boolean;
  whatsapp_configured: boolean;
  whatsapp_source: 'env' | 'database' | 'none';
  ical_token: string;
  ical_feed_path: string;
  demo_mode: boolean;
  demo_totp_code: string | null;
  updated_at: string | null;
  updated_by: string | null;
}

export interface SmtpTestResult {
  ok: boolean;
  host: string;
  port: number;
  message_id?: string | null;
  detail: string;
}

export interface WhatsAppTestResult {
  ok: boolean;
  provider: string;
  message_id: string | null;
  wa_me_url: string | null;
  normalized_phone: string | null;
  detail: string;
}

export interface NativeHubEmployeeRow {
  user_id: string;
  employee_id: string;
  name: string;
  email: string;
  department_name: string;
  is_manager: boolean;
  totp_enabled: boolean;
  open_tasks_count: number;
  last_login_at: string | null;
}

export interface NativeHubClientRow {
  client_id: string;
  legal_name: string;
  trade_name: string;
  email: string;
  documents_count: number;
  folders_count: number;
  active_shares_count: number;
  permissions: ClientPermissions;
}

export interface NativeHubOverview {
  config: OfficeConfig;
  employees: NativeHubEmployeeRow[];
  clients: NativeHubClientRow[];
  stats: {
    outbox_total: number;
    smtp_sent_total?: number;
    forms_total: number;
    submissions_total: number;
    active_shares_total: number;
    total_files?: number;
    total_folders?: number;
    total_bytes?: number;
    scheduled_meetings?: number;
    open_fiscal_tasks?: number;
    completed_fiscal_tasks?: number;
    webrtc_ice_servers_count: number;
  };
  ical_feed_path?: string;
  webrtc_ice_servers?: { urls: string | string[]; username?: string; credential?: string }[];
}

export interface NativeDiagnosticService {
  key: 'storage' | 'realtime' | 'smtp' | 'ical' | 'forms' | 'auth';
  name: string;
  crm_module: string;
  target_view: string;
  status: 'ok' | 'warning' | 'error';
  detail: string;
}

export interface NativeDiagnosticsResult {
  checked_at: string;
  overall_ok?: boolean;
  services: NativeDiagnosticService[];
}

export interface VaultProvisionPreviewItem {
  client_id: string;
  client_name: string;
  missing_folders: string[];
  existing_count: number;
}

export interface VaultProvisionPreview {
  standard_folders: string[];
  items: VaultProvisionPreviewItem[];
  total_to_create: number;
}

export interface NotificationItem {
  id: string;
  user_id: string;
  type: string;
  title: string;
  body: string;
  entity_type: string;
  entity_id: string;
  read_at: string | null;
  archived_at?: string | null;
  created_at: string;
}

export type NotificationHubCategory =
  | 'request'
  | 'message'
  | 'deadline'
  | 'document'
  | 'team'
  | 'system';

export type NotificationStatusFilter = 'UNREAD' | 'ALL' | 'READ' | 'ARCHIVED';

export type NotificationBulkAction = 'read' | 'unread' | 'archive' | 'unarchive' | 'delete';

export interface NotificationHubSummary {
  total: number;
  unread: number;
  read: number;
  archived: number;
  critical_unread: number;
  by_category: Record<NotificationHubCategory, number>;
}

export type SecurityHistoryCategory = 'login' | 'session' | 'credential';

export interface UserSession {
  id: string;
  device_label: string;
  browser: string;
  os: string;
  device_type: 'desktop' | 'mobile' | 'tablet';
  ip_masked: string;
  created_at: string;
  last_active_at: string;
  expires_at: string;
  is_current: boolean;
  revoked: boolean;
  revoked_at: string | null;
  revoked_reason: string | null;
}

export interface SecurityEvent {
  id: string;
  action: string;
  label: string;
  category: SecurityHistoryCategory;
  ip_masked: string;
  device_label: string;
  created_at: string;
}

export interface SecuritySessionsSummary {
  active_sessions: number;
  unique_devices: number;
  revoked_sessions_30d: number;
  logins_7d: number;
  security_events_7d: number;
  totp_enabled: boolean;
  last_login_at: string | null;
}

export interface SecuritySessionsResponse {
  summary: SecuritySessionsSummary;
  sessions: UserSession[];
  revoked_sessions: UserSession[];
  history: SecurityEvent[];
}

export interface AuditLog {
  id: string;
  actor_user_id: string;
  actor_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip: string;
  user_agent: string;
  created_at: string;
}

export type AuditActionCategory =
  | 'SEGURANCA'
  | 'CLIENTES'
  | 'SOLICITACOES'
  | 'DOCUMENTOS'
  | 'OBRIGACOES'
  | 'COMUNICACAO'
  | 'FORMULARIOS'
  | 'SISTEMA';

export type AuditSeverity = 'critical' | 'warning' | 'info';

export interface AuditLogsQueryParams {
  search?: string;
  actor_user_id?: string;
  category?: AuditActionCategory | 'ALL';
  entity_type?: string;
  action?: string;
  severity?: AuditSeverity | 'ALL';
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
}

export interface AuditLogSummary {
  total: number;
  today_count: number;
  with_changes_count: number;
  unique_actors: number;
  critical_count: number;
}

export interface AuditLogFacets {
  actors: { user_id: string; name: string }[];
  entity_types: string[];
  actions: string[];
}

export interface AuditLogsResponse {
  data: AuditLog[];
  total: number;
  summary: AuditLogSummary;
  facets: AuditLogFacets;
}

export interface DashboardPerformancePoint {
  date: string;
  label: string;
  received: number;
  completed: number;
  cumulative_received: number;
  cumulative_completed: number;
}

export interface DepartmentResolutionMetric {
  department_id: string;
  department_name: string;
  completed_count: number;
  open_count: number;
  overdue_count: number;
  avg_resolution_hours: number;
  min_resolution_hours: number;
  max_resolution_hours: number;
  sla_target_hours: number;
  sla_compliance_pct: number;
  bottleneck_level: 'normal' | 'attention' | 'critical';
}

export type TeamActivityCategory = 'request' | 'document' | 'obligation' | 'client' | 'team';

export interface TeamActivityItem {
  id: string;
  actor_user_id: string;
  actor_name: string;
  department_id: string;
  department_name: string;
  action: string;
  entity_type: string;
  entity_id: string;
  entity_label?: string | null;
  summary: string;
  category: TeamActivityCategory;
  created_at: string;
}

export interface DashboardSlaBreakdown {
  on_time: number;
  at_risk: number;
  late: number;
  paused: number;
  total_open: number;
  completed_on_time: number;
  completed_late: number;
  completed_total: number;
  overall_compliance_pct: number;
}

export interface DashboardData {
  clients: number;
  open_requests: number;
  late_requests: number;
  at_risk_requests?: number;
  completed_requests_30d?: number;
  received_requests_30d?: number;
  overall_avg_resolution_hours?: number;
  pending_obligations: number;
  late_obligations?: number;
  open_fiscal_tasks?: number;
  reminders_sent_total?: number;
  performance_30d?: DashboardPerformancePoint[];
  resolution_by_department?: DepartmentResolutionMetric[];
  all_departments_resolution?: DepartmentResolutionMetric[];
  all_departments_avg_resolution_hours?: number;
  sla_breakdown?: DashboardSlaBreakdown;
  all_departments_sla_breakdown?: DashboardSlaBreakdown;
  load_by_department: {
    department_id: string;
    name: string;
    open_requests: number;
    completed_requests?: number;
    received_30d?: number;
    completed_30d?: number;
    overdue_requests?: number;
  }[];
  clients_by_regime: Record<string, number>;
  employees_workload?: Employee[];
  upcoming_obligations: Obligation[];
  urgent_fiscal_tasks?: FiscalTask[];
  recent_requests?: ServiceRequest[];
  recent_activity: AuditLog[];
  team_activity?: TeamActivityItem[];
  team_presence?: {
    online_user_ids: string[];
    last_seen?: Record<string, string>;
  };
  scoped_to_employee?: {
    employee_id: string;
    employee_name: string;
    department_name?: string | null;
  } | null;
  filtered_department?: {
    id: string;
    name: string;
  } | null;
}

export type ClientActionCategory =
  | 'ALL'
  | 'URGENT'
  | 'DOCUMENTS'
  | 'REQUESTS'
  | 'OBLIGATIONS'
  | 'MEETINGS';

export type ClientActionUrgency = 'overdue' | 'waiting' | 'due_soon' | 'upcoming' | 'done';

export interface ClientAssignedMember {
  name: string;
  email: string;
  department: string;
  role_title?: string;
}

export interface ClientUpcomingMeeting {
  request_id: string;
  protocol: string;
  title: string;
  department_name: string;
  room_code: string;
  starts_at: string | null;
  duration_min: number | null;
  created_by: string | null;
}

export interface ClientActionItem {
  id: string;
  source_id: string;
  kind: 'document_pendency' | 'request' | 'obligation' | 'meeting';
  title: string;
  subtitle: string;
  urgency: ClientActionUrgency;
  status_label: string;
  due_date: string | null;
  countdown_label: string;
  action_label: string;
  meta?: string;
  pendency?: DocumentPendency;
  request?: ServiceRequest;
  obligation?: Obligation;
  meeting?: ClientUpcomingMeeting;
}

export interface ClientDashboardData {
  client: Client;
  permissions: ClientPermissions;
  active_shares_count: number;
  documents_count: number;
  open_requests: number;
  waiting_client_requests?: number;
  pending_obligations?: number;
  late_obligations?: number;
  open_pendencies_count?: number;
  submitted_pendencies_count?: number;
  overdue_pendencies_count?: number;
  pending_documents?: DocumentPendency[];
  upcoming_meetings?: ClientUpcomingMeeting[];
  assigned_team?: ClientAssignedMember[];
  recent_requests: ServiceRequest[];
  upcoming_obligations: Obligation[];
  published_taxes?: Obligation[];
  delivered_documents?: Obligation[];
  recent_documents?: DocumentItem[];
  recent_reminders?: ObligationReminder[];
  primary_contact: { name: string; email: string; department: string } | null;
  recent_notifications: NotificationItem[];
}

export interface PushSubscriptionSummary {
  id: string;
  endpoint: string;
  user_agent: string;
  created_at: string;
  updated_at: string;
}

export interface PushConfigResponse {
  vapid_public_key: string;
  preferences: {
    push_enabled: boolean;
    notify_new_requests: boolean;
    notify_messages: boolean;
    notify_deadlines: boolean;
    notify_documents: boolean;
    notify_team: boolean;
    in_app_toast_enabled: boolean;
    quiet_hours_enabled: boolean;
    quiet_hours_start: string;
    quiet_hours_end: string;
    background_only: boolean;
    poll_interval_sec: number;
  };
  subscriptions_count: number;
  subscriptions: PushSubscriptionSummary[];
}

export interface ProblemDetails {
  type: string;
  title: string;
  status: number;
  detail: string;
  errors?: { field: string; message: string }[];
}

export const TAX_REGIME_LABELS: Record<TaxRegime, string> = {
  MEI: 'MEI',
  SIMPLES: 'Simples Nacional',
  PRESUMIDO: 'Lucro Presumido',
  REAL: 'Lucro Real',
  PF: 'Pessoa Física',
};

export const COMPANY_SIZE_LABELS: Record<CompanySize, string> = {
  MEI: 'MEI',
  ME: 'ME',
  EPP: 'EPP',
  MEDIO: 'Médio',
  GRANDE: 'Grande',
};

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  OPEN: 'Aberta',
  IN_PROGRESS: 'Em andamento',
  WAITING_CLIENT: 'Aguardando cliente',
  DONE: 'Concluída',
  CANCELLED: 'Cancelada',
};

export const PRIORITY_LABELS: Record<RequestPriority, string> = {
  LOW: 'Baixa',
  NORMAL: 'Normal',
  HIGH: 'Alta',
};

export const TAX_SCOPE_LABELS: Record<TaxCalendarScope, string> = {
  FEDERAL: 'Federal',
  ESTADUAL: 'Estadual',
  MUNICIPAL: 'Municipal',
  TRABALHISTA: 'Trabalhista / Previdenciário',
};

export const FISCAL_TASK_STATUS_LABELS: Record<FiscalTaskStatus, string> = {
  TODO: 'A fazer',
  IN_PROGRESS: 'Em andamento',
  DONE: 'Concluída',
};

export const FISCAL_TASK_PRIORITY_LABELS: Record<FiscalTaskPriority, string> = {
  NORMAL: 'Normal',
  HIGH: 'Alta',
  URGENT: 'Urgente',
};

export type OnboardingStatus = 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED';

export type OnboardingStepCategory =
  | 'DOCUMENTOS'
  | 'ACESSOS'
  | 'FISCAL'
  | 'CONTRATO'
  | 'PORTAL';

export type OnboardingStepStatus = 'PENDING' | 'DONE' | 'SKIPPED';

export interface ClientOnboardingStep {
  id: string;
  client_id: string;
  code: string;
  title: string;
  description: string;
  category: OnboardingStepCategory;
  required: boolean;
  status: OnboardingStepStatus;
  owner_department_id: string | null;
  owner_department_name?: string | null;
  due_date: string | null;
  note: string | null;
  completed_by_name: string | null;
  completed_at: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface ClientOnboardingSummaryItem {
  client_id: string;
  legal_name: string;
  trade_name: string;
  document: string;
  document_type: DocumentType;
  tax_regime: TaxRegime;
  email: string;
  status: ClientStatus;
  created_at: string;
  onboarding_status: OnboardingStatus;
  total_steps: number;
  done_steps: number;
  skipped_steps: number;
  pending_steps: number;
  required_pending: number;
  overdue_steps: number;
  progress_pct: number;
  next_due_date: string | null;
}

export interface OnboardingHubSummary {
  total_clients: number;
  completed: number;
  in_progress: number;
  not_started: number;
  overdue_clients: number;
  avg_progress_pct: number;
}

export interface OnboardingHubResponse {
  data: ClientOnboardingSummaryItem[];
  summary: OnboardingHubSummary;
}

export interface ClientOnboardingDetail {
  client: ClientOnboardingSummaryItem;
  steps: ClientOnboardingStep[];
}

export type CsvImportRowStatus = 'VALID' | 'DUPLICATE' | 'ERROR';

export interface CsvImportPreviewRow {
  row_number: number;
  document_type: DocumentType;
  document: string;
  legal_name: string;
  trade_name: string;
  tax_regime: TaxRegime;
  company_size: CompanySize;
  email: string;
  phone: string;
  cidade: string;
  uf: string;
  main_cnae: string;
  notes: string;
  status: CsvImportRowStatus;
  errors: string[];
}

export interface CsvImportPreviewSummary {
  total_rows: number;
  valid_count: number;
  duplicate_count: number;
  error_count: number;
}

export interface CsvImportPreviewResponse {
  rows: CsvImportPreviewRow[];
  summary: CsvImportPreviewSummary;
  delimiter: ',' | ';';
}

export interface CsvImportResult {
  batch_id: string;
  filename: string;
  total_rows: number;
  created_count: number;
  skipped_count: number;
  error_count: number;
  created_clients: Array<{
    id: string;
    legal_name: string;
    document: string;
    tax_regime: TaxRegime;
  }>;
  errors: Array<{
    row_number: number;
    document: string;
    message: string;
  }>;
}

export interface ClientImportBatch {
  id: string;
  filename: string;
  total_rows: number;
  created_count: number;
  skipped_count: number;
  error_count: number;
  imported_by_name: string;
  created_at: string;
}

export interface DocumentModel {
  id: string;
  code: string;
  name: string;
  doc_kind: DocumentModelKind;
  department_id: string | null;
  department_name?: string | null;
  linked_template_id: string | null;
  linked_template_code?: string | null;
  linked_template_name?: string | null;
  vault_folder_name: string | null;
  identifier_keywords: string[];
  field_rules?: DocumentFieldRule[];
  sample_filename?: string | null;
  sample_mime_type?: string | null;
  cnpj_regex?: string | null;
  competence_regex?: string | null;
  due_date_regex?: string | null;
  amount_regex?: string | null;
  auto_publish_on_high_confidence: boolean;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SmartInboxItem {
  id: string;
  batch_id: string;
  original_filename: string;
  mime_type: string;
  size: number;
  storage_name: string;
  file_sha256: string;
  extracted_text_preview: string;
  matched_model_id: string | null;
  matched_model_code?: string | null;
  matched_model_name?: string | null;
  matched_model_kind?: DocumentModelKind | null;
  matched_client_id: string | null;
  matched_client_name?: string | null;
  matched_obligation_id: string | null;
  matched_obligation_code?: string | null;
  matched_obligation_status?: string | null;
  is_rectification?: boolean;
  extracted_cnpj: string | null;
  extracted_competence: string | null;
  extracted_due_date: string | null;
  extracted_amount_cents: number | null;
  confidence_score: number;
  signals: string[];
  status: SmartInboxStatus;
  review_note: string | null;
  uploaded_by: string;
  uploaded_by_name: string;
  created_at: string;
  processed_at: string | null;
  processed_by: string | null;
}

export interface DocumentExtractTestResult {
  filename: string;
  file_sha256: string;
  extracted_text_preview: string;
  matched_model_id: string | null;
  matched_client_id: string | null;
  matched_client_name: string | null;
  matched_obligation_id: string | null;
  is_rectification: boolean;
  extracted_cnpj: string | null;
  extracted_competence: string | null;
  extracted_due_date: string | null;
  extracted_amount_cents: number | null;
  confidence_score: number;
  signals: string[];
}

