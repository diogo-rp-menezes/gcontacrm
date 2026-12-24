import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  ClipboardCheck,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  filterAndSortClientsByHealth,
  summarizePortfolioHealth,
  type PortfolioHealthFilter,
  type PortfolioSortMode,
} from '../lib/clientHealth';
import {
  filterClientsByDepartment,
  formatDocument,
  getDefaultDepartmentFilter,
  isScopedEmployee,
  validateDocument,
} from '../lib/domain';
import {
  maskBrazilianPhone,
  maskCnae,
  maskDocumentByType,
  maskUf,
} from '../lib/inputMasks';
import {
  TAX_REGIME_LABELS,
  type Client,
  type ClientHealthSummary,
  type ClientOverview360,
  type Department,
  type DocumentType,
  type Employee,
  type Me,
  type RequestType,
  type TaxRegime,
} from '../types/crm';
import { Client360Panel } from './Client360Panel';
import { ClientsOnboardingView } from './ClientsOnboardingView';

interface ClientsViewProps {
  user: Me;
  clients: Client[];
  departments: Department[];
  employees: Employee[];
  requestTypes?: RequestType[];
  departmentFilter?: string;
  onChangeDepartmentFilter?: (deptId: string) => void;
  initialClientId?: string | null;
  onOpenRequest?: (requestId: string) => void;
  onOpenVault?: (clientId: string) => void;
  onOpenCalendar?: () => void;
  onRefresh: () => Promise<void>;
  onToast: (msg: string) => void;
}

const REGIMES: TaxRegime[] = ['SIMPLES', 'PRESUMIDO', 'REAL', 'MEI', 'PF'];

export const ClientsView: React.FC<ClientsViewProps> = ({
  user,
  clients,
  departments,
  employees,
  requestTypes = [],
  departmentFilter,
  onChangeDepartmentFilter,
  initialClientId,
  onOpenRequest,
  onOpenVault,
  onOpenCalendar,
  onRefresh,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<'portfolio' | 'onboarding'>('portfolio');
  const [search, setSearch] = useState('');
  const [regimeFilter, setRegimeFilter] = useState<string>('ALL');
  const [healthFilter, setHealthFilter] = useState<PortfolioHealthFilter>('ALL');
  const [sortBy, setSortBy] = useState<PortfolioSortMode>('risk_desc');
  const [localDeptFilter, setLocalDeptFilter] = useState<string>(
    () => departmentFilter ?? getDefaultDepartmentFilter(user),
  );
  const scopedEmployee = isScopedEmployee(user);

  const [healthByClientId, setHealthByClientId] = useState<Record<string, ClientHealthSummary>>({});
  const [loadingHealth, setLoadingHealth] = useState<boolean>(false);

  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [overview360, setOverview360] = useState<ClientOverview360 | null>(null);
  const [loadingOverview, setLoadingOverview] = useState<boolean>(false);

  // Create / Edit Modal
  const [showFormModal, setShowFormModal] = useState(false);
  const [editingClient, setEditingClient] = useState<Client | null>(null);
  const [docType, setDocType] = useState<DocumentType>('CNPJ');
  const [docNumber, setDocNumber] = useState('');
  const [legalName, setLegalName] = useState('');
  const [tradeName, setTradeName] = useState('');
  const [taxRegime, setTaxRegime] = useState<TaxRegime>('SIMPLES');
  const [mainCnae, setMainCnae] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [notifyWhatsappGuides, setNotifyWhatsappGuides] = useState(false);
  const [cidade, setCidade] = useState('Curitiba');
  const [uf, setUf] = useState('PR');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [lookingUpCnpj, setLookingUpCnpj] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (departmentFilter !== undefined) {
      setLocalDeptFilter(departmentFilter);
    } else {
      setLocalDeptFilter(getDefaultDepartmentFilter(user));
    }
  }, [departmentFilter, user.user_id, user.department_id, user.role]);

  const effectiveDeptFilter = scopedEmployee ? 'ALL' : localDeptFilter;
  const handleDeptChange = (nextDept: string) => {
    setLocalDeptFilter(nextDept);
    onChangeDepartmentFilter?.(nextDept);
  };

  const loadPortfolioHealth = useCallback(async () => {
    setLoadingHealth(true);
    try {
      const list = await api.getClientsPortfolioHealth();
      const map: Record<string, ClientHealthSummary> = {};
      for (const item of list) {
        map[item.client_id] = item;
      }
      setHealthByClientId(map);
    } catch {
      // keep existing map if refresh fails transiently
    } finally {
      setLoadingHealth(false);
    }
  }, []);

  useEffect(() => {
    void loadPortfolioHealth();
  }, [loadPortfolioHealth, clients.length]);

  const loadClientOverview = useCallback(
    async (client: Client) => {
      setSelectedClient(client);
      setLoadingOverview(true);
      try {
        const data = await api.getClientOverview360(client.id);
        setOverview360(data);
        setHealthByClientId((prev) => ({
          ...prev,
          [client.id]: data.health,
        }));
      } catch (err) {
        setOverview360(null);
        onToast(err instanceof Error ? err.message : 'Erro ao carregar Ficha 360 do cliente');
      } finally {
        setLoadingOverview(false);
      }
    },
    [onToast],
  );

  useEffect(() => {
    if (selectedClient) {
      const updated = clients.find((c) => c.id === selectedClient.id);
      if (updated) setSelectedClient(updated);
    }
  }, [clients, selectedClient]);

  useEffect(() => {
    if (!initialClientId) return;
    const target = clients.find((c) => c.id === initialClientId);
    if (target) {
      void loadClientOverview(target);
    }
  }, [initialClientId, clients, loadClientOverview]);

  const openCreateModal = () => {
    setEditingClient(null);
    setDocType('CNPJ');
    setDocNumber('');
    setLegalName('');
    setTradeName('');
    setTaxRegime('SIMPLES');
    setMainCnae('6201-5/01');
    setEmail('');
    setPhone('(41) 3333-0000');
    setNotifyWhatsappGuides(false);
    setCidade('Curitiba');
    setUf('PR');
    setNotes('');
    setFormError(null);
    setShowFormModal(true);
  };

  const openEditModal = (client: Client) => {
    setEditingClient(client);
    setDocType(client.document_type);
    setDocNumber(maskDocumentByType(client.document_type, client.document));
    setLegalName(client.legal_name);
    setTradeName(client.trade_name);
    setTaxRegime(client.tax_regime);
    setMainCnae(maskCnae(client.main_cnae));
    setEmail(client.email);
    setPhone(maskBrazilianPhone(client.phone));
    setNotifyWhatsappGuides(Boolean(client.notify_whatsapp_guides));
    setCidade(client.address?.cidade || 'Curitiba');
    setUf(maskUf(client.address?.uf || 'PR'));
    setNotes(client.notes || '');
    setFormError(null);
    setShowFormModal(true);
  };

  const handleLookupCnpj = async () => {
    if (docType !== 'CNPJ') return;
    setFormError(null);
    const validation = validateDocument('CNPJ', docNumber);
    if (!validation.valid) {
      const msg = validation.error || 'Informe um CNPJ válido antes de consultar.';
      setFormError(msg);
      onToast(msg);
      return;
    }
    setLookingUpCnpj(true);
    try {
      const data = await api.lookupCnpj(validation.normalized);
      setDocNumber(maskDocumentByType('CNPJ', data.document || validation.normalized));
      if (data.legal_name) setLegalName(data.legal_name);
      if (data.trade_name) setTradeName(data.trade_name);
      if (data.suggested_tax_regime) setTaxRegime(data.suggested_tax_regime);
      if (data.main_cnae) setMainCnae(maskCnae(data.main_cnae));
      if (data.email) setEmail(data.email);
      if (data.phone) setPhone(maskBrazilianPhone(data.phone));
      if (data.address?.city) setCidade(data.address.city);
      if (data.address?.state) setUf(maskUf(data.address.state));
      onToast(
        `Dados carregados da Receita (${data.source === 'brasilapi' ? 'BrasilAPI' : 'ReceitaWS'}${data.cached ? ' • cache' : ''}).`,
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Não foi possível consultar este CNPJ agora.';
      setFormError(msg);
      onToast(msg);
    } finally {
      setLookingUpCnpj(false);
    }
  };

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const docValidation = validateDocument(docType, docNumber);
    if (!docValidation.valid) {
      const msg = docValidation.error || 'Documento inválido';
      setFormError(msg);
      onToast(msg);
      return;
    }

    setSaving(true);
    try {
      const payload = {
        document_type: docType,
        document: docValidation.normalized,
        legal_name: legalName.trim(),
        trade_name: tradeName.trim(),
        tax_regime: taxRegime,
        main_cnae: mainCnae.trim(),
        email: email.trim(),
        phone: phone.trim(),
        notify_whatsapp_guides: notifyWhatsappGuides,
        address: { cidade: cidade.trim(), uf: uf.trim().toUpperCase() },
        notes: notes.trim(),
      };

      if (editingClient) {
        const updated = await api.updateClient(editingClient.id, payload);
        onToast('Cadastro do cliente atualizado com sucesso!');
        await onRefresh();
        await loadPortfolioHealth();
        if (selectedClient?.id === updated.id) {
          await loadClientOverview(updated);
        }
      } else {
        await api.createClient(payload);
        onToast('Novo cliente cadastrado com acesso ao portal e cofre de documentos!');
        await onRefresh();
        await loadPortfolioHealth();
      }
      setShowFormModal(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao salvar cliente';
      setFormError(msg);
      onToast(msg);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteClient = async (client: Client) => {
    try {
      await api.deleteClient(client.id);
      if (selectedClient?.id === client.id) {
        setSelectedClient(null);
        setOverview360(null);
      }
      onToast(`Cliente "${client.trade_name || client.legal_name}" removido.`);
      await onRefresh();
      await loadPortfolioHealth();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao remover cliente');
    }
  };

  const deptClients = useMemo(
    () => filterClientsByDepartment(clients, effectiveDeptFilter),
    [clients, effectiveDeptFilter],
  );

  const portfolioTotals = useMemo(
    () => summarizePortfolioHealth(deptClients, healthByClientId),
    [deptClients, healthByClientId],
  );

  const filteredClients = useMemo(
    () =>
      filterAndSortClientsByHealth(deptClients, healthByClientId, {
        search,
        regimeFilter,
        healthFilter,
        sortBy,
      }),
    [deptClients, healthByClientId, search, regimeFilter, healthFilter, sortBy],
  );

  const withPendingCount = useMemo(
    () => deptClients.filter((c) => (healthByClientId[c.id]?.pending_total || 0) > 0).length,
    [deptClients, healthByClientId],
  );

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-white">
            Carteira de Clientes
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Visão 360 da saúde operacional de cada conta, pendências fiscais, anotações internas e
            ações rápidas.
          </p>
        </div>

        {(user.role === 'admin' || user.is_manager) && activeTab === 'portfolio' && (
          <button
            type="button"
            onClick={openCreateModal}
            className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>Novo Cliente</span>
          </button>
        )}
      </div>

      {/* Workspace Tabs */}
      {user.role !== 'client_user' && (
        <div
          role="tablist"
          aria-label="Abas da Carteira de Clientes"
          className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-5 text-xs font-semibold"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'portfolio'}
            onClick={() => setActiveTab('portfolio')}
            className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === 'portfolio'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Building2 className="w-4 h-4" />
            <span>Carteira 360 ({clients.length})</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'onboarding'}
            onClick={() => setActiveTab('onboarding')}
            className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === 'onboarding'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <ClipboardCheck className="w-4 h-4" />
            <span>Onboarding &amp; Importação</span>
          </button>
        </div>
      )}

      {activeTab === 'onboarding' && user.role !== 'client_user' ? (
        <ClientsOnboardingView
          user={user}
          departments={departments}
          onRefreshClients={async () => {
            await onRefresh();
            await loadPortfolioHealth();
          }}
          onOpenClient360={(cid) => {
            const target = clients.find((c) => c.id === cid);
            setActiveTab('portfolio');
            if (target) void loadClientOverview(target);
          }}
          onToast={onToast}
        />
      ) : (
        <>
      {/* Consolidated Portfolio Health Strip */}
      <div
        data-testid="portfolio-health-strip"
        className="grid grid-cols-2 lg:grid-cols-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Carteira monitorada</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
              {portfolioTotals.total_clients}
            </span>
            <span className="text-[11px] font-medium text-emerald-700 dark:text-emerald-400 font-mono tabular-nums">
              {portfolioTotals.healthy_clients} em dia
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Contas em estado crítico</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-xl font-bold text-rose-600 dark:text-rose-400">
              {portfolioTotals.critical_clients}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {portfolioTotals.total_late_requests + portfolioTotals.total_late_obligations} atraso(s)
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Contas em atenção</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-xl font-bold text-amber-600 dark:text-amber-400">
              {portfolioTotals.attention_clients}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {portfolioTotals.total_open_requests} solic. aberta(s)
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">
            Obrigações e tarefas abertas
          </div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-xl font-bold text-slate-900 dark:text-white">
              {portfolioTotals.total_pending_obligations +
                portfolioTotals.total_late_obligations +
                portfolioTotals.total_open_fiscal_tasks}
            </span>
            <span className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {loadingHealth ? 'Atualizando...' : `${portfolioTotals.total_open_fiscal_tasks} tarefa(s)`}
            </span>
          </div>
        </div>
      </div>

      {/* Filter & Risk Segmentation Toolbar */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[240px]">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              aria-label="Buscar clientes"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por razão social, nome fantasia, CPF ou CNPJ alfanumérico..."
              className="w-full pl-9 pr-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/40"
            />
          </div>

          {!scopedEmployee && departments.length > 0 && (
            <select
              aria-label="Filtrar clientes por departamento"
              value={localDeptFilter}
              onChange={(e) => handleDeptChange(e.target.value)}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200"
            >
              <option value="ALL">Todos os Departamentos ({clients.length})</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.id === user.department_id ? ' (Meu Depto)' : ''}
                </option>
              ))}
            </select>
          )}

          <select
            aria-label="Filtrar clientes por regime tributário"
            value={regimeFilter}
            onChange={(e) => setRegimeFilter(e.target.value)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200"
          >
            <option value="ALL">Todos os Regimes ({deptClients.length})</option>
            {REGIMES.map((r) => (
              <option key={r} value={r}>
                {TAX_REGIME_LABELS[r]}
              </option>
            ))}
          </select>

          <select
            aria-label="Ordenar carteira de clientes"
            value={sortBy}
            onChange={(e) => setSortBy(e.target.value as PortfolioSortMode)}
            className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-800 dark:text-slate-200"
          >
            <option value="risk_desc">Ordenar: Maior Risco</option>
            <option value="pending_desc">Ordenar: Mais Pendências</option>
            <option value="name_asc">Ordenar: Nome (A–Z)</option>
          </select>
        </div>

        {/* Interactive Health Filter Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            role="group"
            aria-label="Filtrar por saúde operacional"
            className="inline-flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100/90 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {(
              [
                { id: 'ALL', label: 'Todos', count: deptClients.length },
                { id: 'critical', label: 'Crítico', count: portfolioTotals.critical_clients },
                { id: 'attention', label: 'Atenção', count: portfolioTotals.attention_clients },
                { id: 'healthy', label: 'Em dia', count: portfolioTotals.healthy_clients },
                { id: 'with_pending', label: 'Com Pendências', count: withPendingCount },
              ] as const
            ).map((opt) => {
              const active = healthFilter === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setHealthFilter(opt.id)}
                  className={`px-2.5 py-1 rounded-md text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <span>{opt.label}</span>{' '}
                  <span className="font-mono tabular-nums opacity-85">({opt.count})</span>
                </button>
              );
            })}
          </div>

          <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            Exibindo <strong className="text-slate-900 dark:text-white">{filteredClients.length}</strong>{' '}
            de {deptClients.length} cliente(s)
          </div>
        </div>
      </div>

      {/* Clients Grid + Ficha 360 Split Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div
          className={
            selectedClient
              ? 'lg:col-span-5 space-y-3'
              : 'lg:col-span-12 grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4'
          }
        >
          {filteredClients.length === 0 ? (
            <div className="col-span-full p-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-2">
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Nenhum cliente encontrado com os filtros aplicados.
              </p>
              <button
                type="button"
                onClick={() => {
                  setSearch('');
                  setRegimeFilter('ALL');
                  setHealthFilter('ALL');
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
              >
                Limpar Filtros
              </button>
            </div>
          ) : (
            filteredClients.map((client) => {
              const active = selectedClient?.id === client.id;
              const h = healthByClientId[client.id];
              const level = h?.level || 'healthy';
              const healthTextClass =
                level === 'critical'
                  ? 'text-rose-600 dark:text-rose-400'
                  : level === 'attention'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-700 dark:text-emerald-400';

              return (
                <button
                  key={client.id}
                  type="button"
                  data-testid={`client-card-${client.id}`}
                  onClick={() => void loadClientOverview(client)}
                  className={`w-full text-left p-4 rounded-xl border transition-all cursor-pointer space-y-3 ${
                    active
                      ? 'bg-emerald-500/8 dark:bg-emerald-500/10 border-emerald-500 ring-1 ring-emerald-500/30'
                      : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-lg bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 flex items-center justify-center shrink-0">
                        <Building2 className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                          {client.trade_name || client.legal_name}
                        </h3>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {client.legal_name}
                        </div>
                      </div>
                    </div>

                    <span
                      className={`inline-flex items-center gap-1 text-[11px] font-bold whitespace-nowrap shrink-0 ${healthTextClass}`}
                    >
                      {level === 'healthy' ? (
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      ) : (
                        <AlertTriangle className="w-3.5 h-3.5" />
                      )}
                      <span>{h?.label || 'Em dia'}</span>
                    </span>
                  </div>

                  {/* Clean unboxed metadata row */}
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-slate-700 dark:text-slate-300">
                      {TAX_REGIME_LABELS[client.tax_regime] || client.tax_regime}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{formatDocument(client.document)}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {client.address?.cidade || 'Curitiba'}/{client.address?.uf || 'PR'}
                    </span>
                  </div>

                  {/* Operational Counters Row */}
                  {h && (
                    <div className="pt-2.5 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                        <span className="whitespace-nowrap">
                          {h.open_requests} solic.
                          {h.late_requests > 0 ? ` (${h.late_requests} venc.)` : ''}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="whitespace-nowrap">
                          {h.pending_obligations + h.late_obligations} obrig.
                          {h.late_obligations > 0 ? ` (${h.late_obligations} atr.)` : ''}
                        </span>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-700">
                          ·
                        </span>
                        <span className="whitespace-nowrap">
                          {h.notes_count} {h.notes_count === 1 ? 'nota' : 'notas'}
                        </span>
                      </div>
                      {h.risk_flags.length > 0 && (
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          {h.summary}
                        </div>
                      )}
                    </div>
                  )}
                </button>
              );
            })
          )}
        </div>

        {/* Client 360 Consolidated Panel */}
        {selectedClient && (
          <div className="lg:col-span-7">
            <Client360Panel
              user={user}
              client={selectedClient}
              overview={overview360}
              loading={loadingOverview}
              departments={departments}
              employees={employees}
              requestTypes={requestTypes}
              onClose={() => {
                setSelectedClient(null);
                setOverview360(null);
              }}
              onEditClient={openEditModal}
              onDeleteClient={(c) => void handleDeleteClient(c)}
              onRefreshOverview={async () => {
                if (selectedClient) {
                  await Promise.all([loadClientOverview(selectedClient), loadPortfolioHealth()]);
                }
              }}
              onRefreshClients={onRefresh}
              onOpenRequest={onOpenRequest}
              onOpenVault={onOpenVault}
              onOpenCalendar={onOpenCalendar}
              onToast={onToast}
            />
          </div>
        )}
      </div>
        </>
      )}

      {/* Create / Edit Client Modal */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveClient}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-xl w-full p-6 space-y-4 shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {editingClient ? 'Editar Cliente' : 'Novo Cliente Contábil'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="text-slate-400 hover:text-slate-600"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {formError && (
              <div
                role="alert"
                className="flex items-start gap-2 px-3 py-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300 text-xs font-medium"
              >
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{formError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Tipo de Documento
                </label>
                <select
                  value={docType}
                  onChange={(e) => {
                    const nextType = e.target.value as DocumentType;
                    setDocType(nextType);
                    setDocNumber((prev) => maskDocumentByType(nextType, prev));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="CNPJ">CNPJ (Numérico ou Alfanumérico)</option>
                  <option value="CPF">CPF</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Número do Documento *
                </label>
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    value={docNumber}
                    onChange={(e) => setDocNumber(maskDocumentByType(docType, e.target.value))}
                    maxLength={docType === 'CNPJ' ? 18 : 14}
                    placeholder={docType === 'CNPJ' ? '11.222.333/0001-81 ou 12.ABC.345/01DE-35' : '529.982.247-25'}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                  />
                  {docType === 'CNPJ' && (
                    <button
                      type="button"
                      onClick={() => void handleLookupCnpj()}
                      disabled={lookingUpCnpj || !docNumber.trim()}
                      className="px-3 py-2 rounded-lg border border-indigo-200 dark:border-indigo-800 bg-indigo-50 dark:bg-indigo-950/50 text-indigo-700 dark:text-indigo-300 text-xs font-semibold hover:bg-indigo-100 dark:hover:bg-indigo-900/50 disabled:opacity-50 whitespace-nowrap"
                    >
                      {lookingUpCnpj ? 'Consultando...' : 'Buscar CNPJ'}
                    </button>
                  )}
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Razão Social / Nome Completo *
                </label>
                <input
                  type="text"
                  required
                  value={legalName}
                  onChange={(e) => setLegalName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nome Fantasia
                </label>
                <input
                  type="text"
                  value={tradeName}
                  onChange={(e) => setTradeName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Regime Tributário
                </label>
                <select
                  value={taxRegime}
                  onChange={(e) => setTaxRegime(e.target.value as TaxRegime)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {REGIMES.map((r) => (
                    <option key={r} value={r}>
                      {TAX_REGIME_LABELS[r]}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  E-mail Principal (Portal) *
                </label>
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Telefone / WhatsApp
                </label>
                <input
                  type="text"
                  value={phone}
                  onChange={(e) => setPhone(maskBrazilianPhone(e.target.value))}
                  maxLength={15}
                  placeholder="(11) 99999-9999"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={notifyWhatsappGuides}
                    onChange={(e) => setNotifyWhatsappGuides(e.target.checked)}
                    className="h-3.5 w-3.5 rounded accent-emerald-600 cursor-pointer"
                  />
                  <span>
                    Preferência: enviar guias e entregas pontuais por WhatsApp (pré-seleciona o checkbox ao baixar obrigações deste cliente)
                  </span>
                </label>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  CNAE Principal
                </label>
                <input
                  type="text"
                  value={mainCnae}
                  onChange={(e) => setMainCnae(maskCnae(e.target.value))}
                  placeholder="6920-6/01"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Cidade
                </label>
                <input
                  type="text"
                  value={cidade}
                  onChange={(e) => setCidade(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  UF
                </label>
                <input
                  type="text"
                  maxLength={2}
                  value={uf}
                  onChange={(e) => setUf(maskUf(e.target.value))}
                  placeholder="SP"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono uppercase text-slate-900 dark:text-white"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
              >
                {saving ? 'Salvando...' : 'Salvar Cliente'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
