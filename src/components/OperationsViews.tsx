import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BellRing,
  Calendar,
  CalendarDays,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  Download,
  FileCode2,
  FileSpreadsheet,
  FileText,
  Grid3X3,
  Inbox,
  List,
  Lock,
  Mail,
  Paperclip,
  Pencil,
  Play,
  Plus,
  Receipt,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import {
  filterByDepartment,
  getDefaultDepartmentFilter,
  isScopedEmployee,
  resolveDefaultFiscalView,
} from '../lib/domain';
import {
  buildMonthlyCalendarGrid,
  buildObligationMatrix,
  filterObligations,
  formatBulkObligationResult,
  getCompetenceOptions,
  getCurrentCompetence,
  pruneObligationSelection,
  resolveDefaultCalendarMonth,
  shiftMonthKey,
  summarizeFiscalCompetence,
  toggleObligationGroupSelection,
  toggleObligationSelection,
  type FiscalStatusFilter,
  type FiscalViewMode,
} from '../lib/fiscalSchedule';
import {
  BulkObligationAction,
  Client,
  Department,
  DocumentModel,
  Employee,
  FiscalTask,
  Obligation,
  ObligationDeliveryMode,
  ObligationReminder,
  ObligationTemplate,
  SmartInboxItem,
  TAX_SCOPE_LABELS,
  TaxCalendarScope,
  UserProfile,
} from '../types/crm';
import { FiscalBulkBar } from './FiscalBulkBar';
import { FiscalMatrixView } from './FiscalMatrixView';
import { FiscalMonthCalendar } from './FiscalMonthCalendar';
import { DocumentModelsPanel } from './fiscal/DocumentModelsPanel';
import { ObligationExecuteModal } from './fiscal/ObligationExecuteModal';
import { ObligationRuleModal } from './fiscal/ObligationRuleModal';
import { SmartInboxPanel } from './fiscal/SmartInboxPanel';

export const FiscalCalendarView: React.FC<{
  currentUser: UserProfile;
  clients?: Client[];
  departments?: Department[];
  departmentFilter?: string;
  onChangeDepartmentFilter?: (deptId: string) => void;
  onToast?: (msg: string) => void;
}> = ({
  currentUser,
  clients: propClients,
  departments: propDepartments,
  departmentFilter,
  onChangeDepartmentFilter,
  onToast,
}) => {
  const [obligations, setObligations] = useState<Obligation[]>([]);
  const [templates, setTemplates] = useState<ObligationTemplate[]>([]);
  const [reminders, setReminders] = useState<ObligationReminder[]>([]);
  const [tasks, setTasks] = useState<FiscalTask[]>([]);
  const [clients, setClients] = useState<Client[]>(propClients || []);
  const [departments, setDepartments] = useState<Department[]>(propDepartments || []);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [docModels, setDocModels] = useState<DocumentModel[]>([]);
  const [smartInboxItems, setSmartInboxItems] = useState<SmartInboxItem[]>([]);

  const competenceOptions = useMemo(() => getCompetenceOptions(), []);
  const [competence, setCompetence] = useState<string>(() => getCurrentCompetence());
  const [activeTab, setActiveTab] = useState<
    'obligations' | 'tasks' | 'reminders' | 'templates' | 'inbox' | 'models'
  >('obligations');
  const [viewMode, setViewMode] = useState<FiscalViewMode>(() =>
    resolveDefaultFiscalView(currentUser),
  );
  const [statusFilter, setStatusFilter] = useState<FiscalStatusFilter>('ALL');
  const [scopeFilter, setScopeFilter] = useState<'ALL' | TaxCalendarScope>('ALL');
  const [deliveryModeFilter, setDeliveryModeFilter] = useState<'ALL' | ObligationDeliveryMode>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ObligationTemplate | null>(null);
  const [executeTarget, setExecuteTarget] = useState<Obligation | null>(null);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [activeObligationId, setActiveObligationId] = useState<string | null>(null);
  const [calendarMonthKey, setCalendarMonthKey] = useState<string>(() => getCurrentCompetence());
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string | null>(null);

  const [loading, setLoading] = useState(true);
  const [runningAuto, setRunningAuto] = useState(false);
  const [busyObligationId, setBusyObligationId] = useState<string | null>(null);
  const [bulkBusyAction, setBulkBusyAction] = useState<BulkObligationAction | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  // New Task Form
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskDueDate, setNewTaskDueDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [newTaskClientId, setNewTaskClientId] = useState('');
  const [newTaskAssigneeId, setNewTaskAssigneeId] = useState('');

  // New Template Form
  const [tplCode, setTplCode] = useState('');
  const [tplName, setTplName] = useState('');
  const [tplDueDay, setTplDueDay] = useState(20);
  const [tplDeptId, setTplDeptId] = useState('');

  const isClient = currentUser.role === 'client_user';
  const scopedEmployee = isScopedEmployee(currentUser);
  const [localDeptFilter, setLocalDeptFilter] = useState<string>(
    () => departmentFilter ?? getDefaultDepartmentFilter(currentUser),
  );

  useEffect(() => {
    setViewMode(resolveDefaultFiscalView(currentUser));
  }, [currentUser.user_id, currentUser.role, currentUser.is_manager, currentUser.default_fiscal_view]);

  useEffect(() => {
    if (departmentFilter !== undefined) {
      setLocalDeptFilter(departmentFilter);
    } else {
      setLocalDeptFilter(getDefaultDepartmentFilter(currentUser));
    }
  }, [departmentFilter, currentUser.user_id, currentUser.department_id, currentUser.role]);

  const effectiveDeptFilter = isClient ? 'ALL' : localDeptFilter;
  const handleDeptChange = (nextDept: string) => {
    setLocalDeptFilter(nextDept);
    onChangeDepartmentFilter?.(nextDept);
  };

  const loadFiscalData = async () => {
    setLoading(true);
    try {
      const [obList, tplList, remList, taskList, deptList, empList] = await Promise.all([
        api.listObligations(competence),
        api.listObligationTemplates(),
        api.listObligationReminders(),
        api.listFiscalTasks(),
        api.listDepartments(),
        api.listEmployees(),
      ]);
      setObligations(obList);
      setTemplates(tplList);
      setReminders(remList);
      setTasks(taskList);
      setDepartments(deptList);
      setEmployees(empList);
      setCalendarMonthKey(resolveDefaultCalendarMonth(competence, obList));
      setSelectedCalendarDate(null);
      if (deptList.length > 0 && !tplDeptId) {
        const preferred =
          effectiveDeptFilter !== 'ALL' && deptList.some((d) => d.id === effectiveDeptFilter)
            ? effectiveDeptFilter
            : deptList[0].id;
        setTplDeptId(preferred);
      }

      if (!isClient) {
        const [clRes, modelsRes, inboxRes] = await Promise.all([
          api.listClients(),
          api.listDocumentModels().catch(() => [] as DocumentModel[]),
          api.listSmartInbox().catch(() => [] as SmartInboxItem[]),
        ]);
        setClients(clRes.data || []);
        setDocModels(modelsRes);
        setSmartInboxItems(inboxRes);
      }
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Não foi possível carregar os dados fiscais.',
      });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setSelectedIds(new Set());
    setActiveObligationId(null);
    loadFiscalData();
  }, [competence, currentUser.user_id, currentUser.view_all_scope]);

  const visibleObligations = useMemo(
    () => filterByDepartment(obligations, effectiveDeptFilter, true),
    [obligations, effectiveDeptFilter],
  );
  const visibleTasks = useMemo(
    () => filterByDepartment(tasks, effectiveDeptFilter, false),
    [tasks, effectiveDeptFilter],
  );
  const visibleTemplates = useMemo(
    () => filterByDepartment(templates, effectiveDeptFilter, true),
    [templates, effectiveDeptFilter],
  );
  const visibleObligationIds = useMemo(
    () => new Set(visibleObligations.map((o) => o.id)),
    [visibleObligations],
  );
  const visibleReminders = useMemo(
    () =>
      effectiveDeptFilter === 'ALL'
        ? reminders
        : reminders.filter((r) => !r.obligation_id || visibleObligationIds.has(r.obligation_id)),
    [reminders, effectiveDeptFilter, visibleObligationIds],
  );

  const competenceSummary = useMemo(
    () => summarizeFiscalCompetence(visibleObligations, todayIso),
    [visibleObligations, todayIso],
  );

  const deliveryModeCounts = useMemo(() => {
    let internal = 0;
    let clientTax = 0;
    let clientDoc = 0;
    for (const o of visibleObligations) {
      const m = o.delivery_mode || 'internal';
      if (m === 'client_tax') clientTax += 1;
      else if (m === 'client_doc') clientDoc += 1;
      else internal += 1;
    }
    return { all: visibleObligations.length, internal, client_tax: clientTax, client_doc: clientDoc };
  }, [visibleObligations]);

  const filteredObligations = useMemo(
    () =>
      filterObligations(visibleObligations, {
        statusFilter,
        scopeFilter,
        search: searchQuery,
        todayIso,
      }).filter((o) => {
        if (deliveryModeFilter === 'ALL') return true;
        return (o.delivery_mode || 'internal') === deliveryModeFilter;
      }),
    [visibleObligations, statusFilter, scopeFilter, deliveryModeFilter, searchQuery, todayIso],
  );

  useEffect(() => {
    setSelectedIds((prev) => pruneObligationSelection(prev, filteredObligations));
  }, [filteredObligations]);

  const matrixModel = useMemo(
    () => buildObligationMatrix(filteredObligations, todayIso),
    [filteredObligations, todayIso],
  );

  const calendarGrid = useMemo(
    () => buildMonthlyCalendarGrid(calendarMonthKey, filteredObligations, todayIso),
    [calendarMonthKey, filteredObligations, todayIso],
  );

  const activeObligation = useMemo(
    () => filteredObligations.find((o) => o.id === activeObligationId) || null,
    [filteredObligations, activeObligationId],
  );

  const selectedObligationsList = useMemo(
    () => filteredObligations.filter((o) => selectedIds.has(o.id)),
    [filteredObligations, selectedIds],
  );
  const selectedOpenCount = useMemo(
    () => selectedObligationsList.filter((o) => o.status !== 'done').length,
    [selectedObligationsList],
  );
  const selectedDoneCount = selectedObligationsList.length - selectedOpenCount;

  const openFilteredIds = useMemo(
    () => filteredObligations.filter((o) => o.status !== 'done').map((o) => o.id),
    [filteredObligations],
  );
  const allOpenSelected =
    openFilteredIds.length > 0 && openFilteredIds.every((id) => selectedIds.has(id));

  const handleStatusChange = async (ob: Obligation, status: 'pending' | 'done' | 'late') => {
    setBusyObligationId(ob.id);
    try {
      const updated = await api.updateObligationStatus(ob.id, status);
      setObligations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      if (status === 'done') {
        const freshTasks = await api.listFiscalTasks();
        setTasks(freshTasks);
      }
      setFeedback({
        type: 'success',
        message:
          status === 'done'
            ? `${ob.code} de ${ob.client_name} baixada como entregue.`
            : `${ob.code} de ${ob.client_name} reaberta para acompanhamento.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao atualizar status da obrigação.',
      });
    } finally {
      setBusyObligationId(null);
    }
  };

  const handleBulkExecute = async (action: BulkObligationAction) => {
    if (selectedIds.size === 0) return;
    setBulkBusyAction(action);
    setFeedback(null);
    try {
      const res = await api.bulkUpdateObligations({
        obligation_ids: Array.from(selectedIds),
        action,
        channel: 'email',
      });

      if (res.updated.length > 0) {
        const byId = new Map(res.updated.map((item) => [item.id, item]));
        setObligations((prev) => prev.map((item) => byId.get(item.id) || item));
      }

      if (action === 'complete') {
        const freshTasks = await api.listFiscalTasks();
        setTasks(freshTasks);
      }
      if (action === 'remind') {
        const freshReminders = await api.listObligationReminders();
        setReminders(freshReminders);
      }

      setSelectedIds(new Set());
      setFeedback({
        type: 'success',
        message: formatBulkObligationResult(res),
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao executar ação em lote.',
      });
    } finally {
      setBulkBusyAction(null);
    }
  };

  const handleGenerateCompetence = async () => {
    try {
      const res = await api.generateObligations(competence);
      await loadFiscalData();
      const createdCount = res.created ?? 0;
      setFeedback({
        type: 'success',
        message: `Competência ${res.competence} processada: ${createdCount} obrigação(ões) e ${res.tasks_created ?? 0} tarefa(s) gerada(s).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao gerar obrigações da competência.',
      });
    }
  };

  const handleRunAutomations = async () => {
    setRunningAuto(true);
    setFeedback(null);
    try {
      const res = await api.runFiscalAutomations();
      await loadFiscalData();
      setFeedback({
        type: 'success',
        message: `Régua fiscal executada (${res.reference_date}): ${res.reminders_dispatched} lembrete(s) enviado(s) por e-mail e ${res.tasks_created} tarefa(s) criada(s).`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao executar a régua fiscal.',
      });
    } finally {
      setRunningAuto(false);
    }
  };

  const handleSendManualReminder = async (ob: Obligation) => {
    setBusyObligationId(ob.id);
    try {
      await api.sendManualReminder(ob.id, 'email');
      const [freshReminders, freshObs] = await Promise.all([
        api.listObligationReminders(),
        api.listObligations(competence),
      ]);
      setReminders(freshReminders);
      setObligations(freshObs);
      setFeedback({
        type: 'success',
        message: `Alerta fiscal de ${ob.code} enviado para ${ob.client_name} e gravado na Caixa de Saída!`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao enviar lembrete fiscal.',
      });
    } finally {
      setBusyObligationId(null);
    }
  };

  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTaskTitle.trim()) return;
    try {
      const created = await api.createFiscalTask({
        title: newTaskTitle.trim(),
        due_date: newTaskDueDate,
        client_id: newTaskClientId || null,
        assignee_id: newTaskAssigneeId || null,
        priority: 'NORMAL',
      });
      setTasks((prev) => [created, ...prev]);
      setNewTaskTitle('');
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao criar tarefa.',
      });
    }
  };

  const handleUpdateTaskStatus = async (task: FiscalTask, status: 'TODO' | 'IN_PROGRESS' | 'DONE') => {
    try {
      const updated = await api.updateFiscalTask(task.id, { status });
      setTasks((prev) => prev.map((t) => (t.id === updated.id ? updated : t)));
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao atualizar status da tarefa.',
      });
    }
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tplCode.trim() || !tplName.trim()) return;
    try {
      const created = await api.createObligationTemplate({
        code: tplCode.trim(),
        name: tplName.trim(),
        due_day: tplDueDay,
        department_id: tplDeptId,
        regimes: ['SIMPLES', 'PRESUMIDO', 'REAL'],
        reminder_days_before: 5,
        auto_create_task: true,
      });
      setTemplates((prev) => [...prev, created]);
      setTplCode('');
      setTplName('');
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof ApiError ? err.detail : 'Erro ao criar template.',
      });
    }
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Agenda Fiscal e Obrigações
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Matriz por cliente, calendário de prazos críticos e ações em lote.
          </p>
        </div>

        <div className="flex flex-wrap xl:flex-nowrap items-center lg:justify-end gap-2 shrink-0">
          <select
            aria-label="Selecionar competência fiscal"
            value={competence}
            onChange={(e) => setCompetence(e.target.value)}
            className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-100 font-mono shrink-0"
          >
            {competenceOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label.replace(/^Competência\s+/i, '')}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => api.downloadObligationsIcs(competence)}
            className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-amber-600" />
            <span>Exportar (.ics)</span>
          </button>

          {!isClient && (
            <>
              <button
                type="button"
                onClick={() => {
                  setEditingTemplate(null);
                  setShowRuleModal(true);
                }}
                className="px-3 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer shadow-sm"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Nova Regra / Tarefa</span>
              </button>

              <button
                type="button"
                onClick={handleGenerateCompetence}
                className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Gerar Competência</span>
              </button>

              <button
                type="button"
                onClick={handleRunAutomations}
                disabled={runningAuto}
                className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-60"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{runningAuto ? 'Executando...' : 'Executar Régua'}</span>
              </button>
            </>
          )}
        </div>
      </div>

      {/* KPI Summary Strip */}
      <div
        data-testid="fiscal-kpi-strip"
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Obrigações na competência</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {competenceSummary.total}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {competenceSummary.clients_total} cliente(s)
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Em atraso</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                competenceSummary.late > 0
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {competenceSummary.late}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {competenceSummary.clients_with_late} conta(s)
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Vencem em até 7 dias</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span
              className={`text-2xl font-bold font-mono tabular-nums ${
                competenceSummary.due_soon > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-slate-900 dark:text-white'
              }`}
            >
              {competenceSummary.due_soon}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {competenceSummary.open_total} em aberto
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Taxa de entrega</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {competenceSummary.completion_pct}%
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {competenceSummary.done}/{competenceSummary.total} baixada(s)
            </span>
          </div>
        </div>
      </div>

      {feedback && (
        <div
          role="status"
          className={`p-3 rounded-lg text-xs border flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
              : 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200'
          }`}
        >
          <span>{feedback.message}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="underline font-semibold shrink-0 cursor-pointer"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Main Module Tabs */}
      <div
        role="tablist"
        aria-label="Abas da Agenda Fiscal"
        className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-4 text-xs font-semibold"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'obligations'}
          onClick={() => setActiveTab('obligations')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            activeTab === 'obligations'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <Calendar className="w-4 h-4" />
          <span>Obrigações ({visibleObligations.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'tasks'}
          onClick={() => setActiveTab('tasks')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            activeTab === 'tasks'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardCheck className="w-4 h-4" />
          <span>Tarefas da Equipe ({visibleTasks.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'reminders'}
          onClick={() => setActiveTab('reminders')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            activeTab === 'reminders'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
          }`}
        >
          <BellRing className="w-4 h-4" />
          <span>Alertas & Lembretes ({visibleReminders.length})</span>
        </button>

        {!isClient && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'templates'}
            onClick={() => setActiveTab('templates')}
            className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'templates'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>Regras & Templates ({visibleTemplates.length})</span>
          </button>
        )}

        {!isClient && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'inbox'}
            onClick={() => setActiveTab('inbox')}
            className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'inbox'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Inbox className="w-4 h-4" />
            <span>
              Caixa de Entrada ({smartInboxItems.filter((i) => i.status === 'pending_review').length})
            </span>
          </button>
        )}

        {!isClient && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'models'}
            onClick={() => setActiveTab('models')}
            className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
              activeTab === 'models'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <FileCode2 className="w-4 h-4" />
            <span>Modelos de Documentos ({docModels.length})</span>
          </button>
        )}
      </div>

      {/* Tab Views */}
      {activeTab === 'obligations' && (
        <div className="space-y-4">
          {/* View Mode + Search + Filters */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* View Mode Switcher */}
              <div
                role="group"
                aria-label="Modo de visualização das obrigações"
                className="inline-flex items-center p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-800"
              >
                {(
                  [
                    { id: 'matrix', label: 'Matriz', icon: Grid3X3 },
                    { id: 'calendar', label: 'Calendário', icon: CalendarDays },
                    { id: 'list', label: 'Lista', icon: List },
                  ] as const
                ).map((mode) => {
                  const Icon = mode.icon;
                  const active = viewMode === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setViewMode(mode.id)}
                      className={`px-3 py-1.5 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
                        active
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5" />
                      <span>{mode.label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[240px]">
                <div className="relative flex-1 max-w-xs min-w-[180px]">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    aria-label="Buscar obrigação ou cliente"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Buscar cliente, PGDAS, DCTFWeb..."
                    className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                  />
                </div>

                {!isClient && !scopedEmployee && departments.length > 0 && (
                  <select
                    aria-label="Filtrar agenda fiscal por departamento"
                    value={localDeptFilter}
                    onChange={(e) => handleDeptChange(e.target.value)}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200"
                  >
                    <option value="ALL">Todos os Departamentos</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                        {d.id === currentUser.department_id ? ' (Meu Depto)' : ''}
                      </option>
                    ))}
                  </select>
                )}

                <select
                  aria-label="Filtrar por esfera tributária"
                  value={scopeFilter}
                  onChange={(e) => setScopeFilter(e.target.value as 'ALL' | TaxCalendarScope)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200"
                >
                  <option value="ALL">Todas as Esferas</option>
                  {(['FEDERAL', 'ESTADUAL', 'MUNICIPAL', 'TRABALHISTA'] as TaxCalendarScope[]).map(
                    (sc) => (
                      <option key={sc} value={sc}>
                        {TAX_SCOPE_LABELS[sc]}
                      </option>
                    ),
                  )}
                </select>
              </div>
            </div>

            {/* Delivery Mode / Visibility Pills (Escritório × Cliente) */}
            {!isClient && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'ALL' as const, label: 'Todas', count: deliveryModeCounts.all, icon: null },
                    {
                      id: 'internal' as const,
                      label: '100% Interno',
                      count: deliveryModeCounts.internal,
                      icon: <Lock className="w-3 h-3 text-amber-500" />,
                    },
                    {
                      id: 'client_tax' as const,
                      label: 'Guias p/ Cliente',
                      count: deliveryModeCounts.client_tax,
                      icon: <Receipt className="w-3 h-3 text-emerald-500" />,
                    },
                    {
                      id: 'client_doc' as const,
                      label: 'Docs p/ Cliente',
                      count: deliveryModeCounts.client_doc,
                      icon: <FileText className="w-3 h-3 text-sky-500" />,
                    },
                  ]
                ).map((pill) => {
                  const active = deliveryModeFilter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      onClick={() => setDeliveryModeFilter(pill.id)}
                      className={`px-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors cursor-pointer ${
                        active
                          ? 'bg-slate-900 dark:bg-amber-600 text-white border-slate-900 dark:border-amber-500 shadow-sm'
                          : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                      }`}
                    >
                      {pill.icon}
                      <span>{pill.label}</span>
                      <span className="font-mono text-[11px] opacity-80">({pill.count})</span>
                    </button>
                  );
                })}
              </div>
            )}

            {/* Status Filter Bar + Quick Select Open */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    { id: 'ALL', label: 'Todos', count: competenceSummary.total },
                    { id: 'late', label: 'Em Atraso', count: competenceSummary.late },
                    { id: 'due_soon', label: 'Vencem em 7d', count: competenceSummary.due_soon },
                    { id: 'pending', label: 'Pendentes', count: competenceSummary.pending },
                    { id: 'done', label: 'Entregues', count: competenceSummary.done },
                  ] as const
                ).map((item) => {
                  const active = statusFilter === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setStatusFilter(item.id)}
                      className={`px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                        active
                          ? 'bg-emerald-600 text-white'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {item.label}{' '}
                      <span className="font-mono tabular-nums opacity-85">({item.count})</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-3 text-xs">
                {!isClient && openFilteredIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedIds((prev) => toggleObligationGroupSelection(prev, openFilteredIds))
                    }
                    className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 whitespace-nowrap cursor-pointer"
                  >
                    {allOpenSelected
                      ? 'Desmarcar em aberto'
                      : `Selecionar em aberto (${openFilteredIds.length})`}
                  </button>
                )}
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Exibindo <strong className="text-slate-900 dark:text-white">{filteredObligations.length}</strong> de{' '}
                  {visibleObligations.length}
                </span>
              </div>
            </div>
          </div>

          {/* Bulk Action Bar */}
          {!isClient && (
            <FiscalBulkBar
              selectedCount={selectedIds.size}
              selectedOpenCount={selectedOpenCount}
              selectedDoneCount={selectedDoneCount}
              busyAction={bulkBusyAction}
              onExecute={handleBulkExecute}
              onClear={() => setSelectedIds(new Set())}
            />
          )}

          {/* Content by View Mode */}
          {loading ? (
            <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
              Carregando agenda fiscal...
            </div>
          ) : viewMode === 'matrix' ? (
            <FiscalMatrixView
              matrix={matrixModel}
              todayIso={todayIso}
              isClient={isClient}
              selectedIds={selectedIds}
              activeObligation={activeObligation}
              busyObligationId={busyObligationId}
              onToggleSelect={(id) => setSelectedIds((prev) => toggleObligationSelection(prev, id))}
              onToggleSelectGroup={(ids) =>
                setSelectedIds((prev) => toggleObligationGroupSelection(prev, ids))
              }
              onSelectActive={(ob) => setActiveObligationId(ob ? ob.id : null)}
              onStatusChange={(ob, next) => void handleStatusChange(ob, next)}
              onSendReminder={(ob) => void handleSendManualReminder(ob)}
            />
          ) : viewMode === 'calendar' ? (
            <FiscalMonthCalendar
              grid={calendarGrid}
              selectedDateIso={selectedCalendarDate}
              isClient={isClient}
              selectedIds={selectedIds}
              busyObligationId={busyObligationId}
              onPrevMonth={() => {
                setCalendarMonthKey((prev) => shiftMonthKey(prev, -1));
                setSelectedCalendarDate(null);
              }}
              onNextMonth={() => {
                setCalendarMonthKey((prev) => shiftMonthKey(prev, 1));
                setSelectedCalendarDate(null);
              }}
              onSelectDate={(dateIso) => setSelectedCalendarDate(dateIso)}
              onToggleSelect={(id) => setSelectedIds((prev) => toggleObligationSelection(prev, id))}
              onToggleSelectGroup={(ids) =>
                setSelectedIds((prev) => toggleObligationGroupSelection(prev, ids))
              }
              onStatusChange={(ob, next) => void handleStatusChange(ob, next)}
              onSendReminder={(ob) => void handleSendManualReminder(ob)}
              onExecute={(ob) => setExecuteTarget(ob)}
            />
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              {filteredObligations.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Nenhuma obrigação encontrada para {competence} com os filtros atuais.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {filteredObligations.map((ob) => {
                    const isSelected = selectedIds.has(ob.id);
                    const isBusy = busyObligationId === ob.id;
                    return (
                      <div
                        key={ob.id}
                        className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                      >
                        <div className="flex items-start gap-3 min-w-0">
                          {!isClient && (
                            <input
                              type="checkbox"
                              checked={isSelected}
                              onChange={() =>
                                setSelectedIds((prev) => toggleObligationSelection(prev, ob.id))
                              }
                              aria-label={`Selecionar ${ob.code} de ${ob.client_name}`}
                              className="mt-1 rounded border-slate-300 dark:border-slate-700 accent-emerald-600 cursor-pointer shrink-0"
                            />
                          )}
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2 text-xs">
                              <span className="font-mono font-bold text-slate-900 dark:text-white">
                                {ob.code}
                              </span>
                              <span aria-hidden="true" className="text-slate-400">
                                ·
                              </span>
                              <span className="font-semibold text-sm text-slate-900 dark:text-white">
                                {ob.name}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded text-[10px] font-bold inline-flex items-center gap-1 ${
                                  ob.delivery_mode === 'client_tax'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : ob.delivery_mode === 'client_doc'
                                      ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                                }`}
                              >
                                {ob.delivery_mode === 'client_tax'
                                  ? 'Guia Cliente'
                                  : ob.delivery_mode === 'client_doc'
                                    ? 'Doc Cliente'
                                    : 'Interno'}
                              </span>
                              {ob.client_paid_at && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-600 text-white text-[10px] font-bold">
                                  Pago pelo Cliente
                                </span>
                              )}
                              <span aria-hidden="true" className="text-slate-400">
                                ·
                              </span>
                              <span
                                className={`inline-flex items-center gap-1 font-semibold ${
                                  ob.status === 'done'
                                    ? 'text-emerald-700 dark:text-emerald-400'
                                    : ob.status === 'late'
                                      ? 'text-rose-600 dark:text-rose-400'
                                      : 'text-amber-700 dark:text-amber-400'
                                }`}
                              >
                                {ob.status === 'done' ? (
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                ) : ob.status === 'late' ? (
                                  <AlertTriangle className="w-3.5 h-3.5" />
                                ) : (
                                  <Clock className="w-3.5 h-3.5" />
                                )}
                                <span>
                                  {ob.status === 'done'
                                    ? 'Entregue'
                                    : ob.status === 'late'
                                      ? 'Em Atraso'
                                      : 'Pendente'}
                                </span>
                              </span>
                            </div>
                            <div className="mt-1 text-xs text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                              <span>
                                Cliente:{' '}
                                <strong className="text-slate-800 dark:text-slate-200">
                                  {ob.client_name}
                                </strong>
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                Vencimento: {ob.due_date}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                Comp. {ob.competence}
                              </span>
                              {(ob.reminders_count || 0) > 0 && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {ob.reminders_count} aviso(s)
                                  </span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {!isClient && (
                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => setExecuteTarget(ob)}
                              className={`px-3 py-1.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50 ${
                                ob.published_to_client_at
                                  ? 'border border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
                                  : ob.delivery_mode === 'client_tax' || ob.delivery_mode === 'client_doc'
                                    ? 'bg-amber-600 hover:bg-amber-500 text-white'
                                    : 'border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                              }`}
                            >
                              {ob.published_to_client_at ? (
                                <RefreshCw className="w-3.5 h-3.5" />
                              ) : (
                                <Paperclip className="w-3.5 h-3.5" />
                              )}
                              <span>
                                {ob.published_to_client_at
                                  ? 'Retificar'
                                  : ob.delivery_mode === 'client_tax' || ob.delivery_mode === 'client_doc'
                                    ? 'Anexar & Enviar'
                                    : 'Executar / Recibo'}
                              </span>
                            </button>

                            {ob.status !== 'done' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleSendManualReminder(ob)}
                                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap cursor-pointer disabled:opacity-50"
                                >
                                  <Mail className="w-3.5 h-3.5 text-amber-600" />
                                  <span>Enviar Lembrete</span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => handleStatusChange(ob, 'done')}
                                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                                >
                                  <CheckCircle2 className="w-3.5 h-3.5" />
                                  <span>Baixar Entrega</span>
                                </button>
                              </>
                            )}
                            {ob.status === 'done' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => handleStatusChange(ob, 'pending')}
                                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer disabled:opacity-50"
                              >
                                <RotateCcw className="w-3.5 h-3.5" />
                                <span>Reabrir</span>
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {activeTab === 'tasks' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            {!isClient && (
              <form onSubmit={handleCreateTask} className="flex flex-wrap items-center gap-2 flex-1">
                <input
                  type="text"
                  required
                  value={newTaskTitle}
                  onChange={(e) => setNewTaskTitle(e.target.value)}
                  placeholder="Nova tarefa fiscal..."
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs flex-1 min-w-[200px]"
                />
                <input
                  type="date"
                  required
                  value={newTaskDueDate}
                  onChange={(e) => setNewTaskDueDate(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                />
                <select
                  value={newTaskClientId}
                  onChange={(e) => setNewTaskClientId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="">Cliente (Opcional)</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.trade_name || c.legal_name}
                    </option>
                  ))}
                </select>
                <select
                  value={newTaskAssigneeId}
                  onChange={(e) => setNewTaskAssigneeId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs"
                >
                  <option value="">Responsável</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  className="px-3.5 py-1.5 rounded-lg bg-amber-600 text-white text-xs font-semibold cursor-pointer"
                >
                  + Tarefa
                </button>
              </form>
            )}

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => api.downloadFiscalTasksIcs()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-amber-600" />
                Exportar para Agenda (.ics)
              </button>
              <button
                type="button"
                onClick={() => api.downloadFiscalTasksCsv()}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold flex items-center gap-1 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600" />
                Exportar CSV
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {visibleTasks.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500">
                Nenhuma tarefa fiscal encontrada para o departamento selecionado.
              </div>
            ) : (
              visibleTasks.map((task) => (
              <div key={task.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className={`font-bold text-sm ${
                        task.status === 'DONE'
                          ? 'line-through text-slate-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {task.title}
                    </span>
                    <span className="font-mono text-[11px] text-amber-600">{task.due_date}</span>
                  </div>
                  <div className="text-slate-500 mt-0.5">
                    {task.client_name ? `Cliente: ${task.client_name}` : 'Escritório'} • Responsável:{' '}
                    <strong>{task.assignee_name || 'Não atribuído'}</strong>
                  </div>
                </div>

                {!isClient && (
                  <div className="flex items-center gap-2">
                    <select
                      value={task.status}
                      onChange={(e) => handleUpdateTaskStatus(task, e.target.value as 'TODO' | 'IN_PROGRESS' | 'DONE')}
                      className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-semibold"
                    >
                      <option value="TODO">A Fazer</option>
                      <option value="IN_PROGRESS">Em Execução</option>
                      <option value="DONE">Concluída</option>
                    </select>
                  </div>
                )}
              </div>
            ))
            )}
          </div>
        </div>
      )}

      {activeTab === 'reminders' && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {visibleReminders.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Nenhum alerta enviado para o departamento selecionado.
            </div>
          ) : (
            visibleReminders.map((rem) => (
            <div key={rem.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div>
                <div className="font-bold text-slate-900 dark:text-white">
                  {rem.obligation_code} — {rem.obligation_name} ({rem.competence})
                </div>
                <div className="text-slate-500 mt-0.5">
                  Destinatário: <span className="font-mono">{rem.recipient}</span> ({rem.client_name}) • Canal:{' '}
                  <strong className="uppercase">{rem.channel}</strong>
                </div>
                <p className="mt-1 text-slate-600 dark:text-slate-400">{rem.message}</p>
              </div>
              <span className="text-[11px] font-mono text-slate-400 shrink-0">
                {new Date(rem.sent_at).toLocaleString('pt-BR')}
              </span>
            </div>
          ))
          )}
        </div>
      )}

      {activeTab === 'templates' && !isClient && (
        <div className="space-y-4">
          <form
            onSubmit={handleCreateTemplate}
            className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-end gap-3 text-xs"
          >
            <div>
              <label className="block font-semibold mb-1">Código *</label>
              <input
                type="text"
                required
                value={tplCode}
                onChange={(e) => setTplCode(e.target.value)}
                placeholder="Ex.: SPED-ICMS"
                className="px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div className="flex-1 min-w-[200px]">
              <label className="block font-semibold mb-1">Nome da Obrigação *</label>
              <input
                type="text"
                required
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="Escrituração Fiscal Digital ICMS/IPI"
                className="w-full px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Dia de Vencimento</label>
              <input
                type="number"
                min={1}
                max={28}
                value={tplDueDay}
                onChange={(e) => setTplDueDay(Number(e.target.value))}
                className="w-20 px-3 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
              />
            </div>
            <button type="submit" className="px-4 py-1.5 rounded-lg bg-amber-600 text-white font-semibold">
              + Adicionar Template
            </button>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
            {visibleTemplates.map((tpl) => (
              <div key={tpl.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-amber-600">{tpl.code}</span>
                    <strong className="text-slate-900 dark:text-white">{tpl.name}</strong>
                    <span
                      className={`px-1.5 py-0.5 rounded text-[10px] font-bold ${
                        tpl.delivery_mode === 'client_tax'
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : tpl.delivery_mode === 'client_doc'
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {tpl.delivery_mode === 'client_tax'
                        ? 'Guia p/ Cliente'
                        : tpl.delivery_mode === 'client_doc'
                          ? 'Doc p/ Cliente'
                          : '100% Interno'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-mono uppercase text-slate-600 dark:text-slate-300">
                      {tpl.frequency === 'quarterly'
                        ? 'Trimestral'
                        : tpl.frequency === 'yearly'
                          ? 'Anual'
                          : tpl.frequency === 'once'
                            ? 'Única'
                            : 'Mensal'}
                    </span>
                  </div>
                  <div className="text-slate-500">
                    Vence dia <strong>{tpl.due_rule?.day ?? 20}</strong> •{' '}
                    {tpl.target_scope === 'selected_clients'
                      ? `${(tpl.target_client_ids || []).length} cliente(s) selecionado(s)`
                      : `Regimes: ${(tpl.regimes || []).join(', ') || '—'}`}
                    {tpl.vault_folder_name ? ` • Cofre: ${tpl.vault_folder_name}` : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setEditingTemplate(tpl);
                    setShowRuleModal(true);
                  }}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  Editar Regra
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {activeTab === 'inbox' && !isClient && (
        <SmartInboxPanel
          items={smartInboxItems}
          models={docModels}
          clients={clients}
          onRefresh={loadFiscalData}
          onNotify={(type, message) => {
            setFeedback({ type, message });
            onToast?.(message);
          }}
        />
      )}

      {activeTab === 'models' && !isClient && (
        <DocumentModelsPanel
          models={docModels}
          templates={templates}
          departments={departments}
          canDelete={currentUser.role === 'admin' || currentUser.is_manager}
          onRefresh={loadFiscalData}
          onNotify={(type, message) => {
            setFeedback({ type, message });
            onToast?.(message);
          }}
        />
      )}

      {showRuleModal && !isClient && (
        <ObligationRuleModal
          clients={clients}
          departments={departments}
          editingTemplate={editingTemplate}
          onClose={() => {
            setShowRuleModal(false);
            setEditingTemplate(null);
          }}
          onSaved={(msg) => {
            setShowRuleModal(false);
            setEditingTemplate(null);
            setFeedback({ type: 'success', message: msg });
            onToast?.(msg);
            void loadFiscalData();
          }}
        />
      )}

      {executeTarget && !isClient && (
        <ObligationExecuteModal
          obligation={executeTarget}
          onClose={() => setExecuteTarget(null)}
          onExecuted={(updated, msg) => {
            setObligations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
            setExecuteTarget(null);
            setFeedback({ type: 'success', message: msg });
            onToast?.(msg);
            void loadFiscalData();
          }}
        />
      )}
    </div>
  );
};
