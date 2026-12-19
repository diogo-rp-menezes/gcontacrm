import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Ban,
  Check,
  ChevronRight,
  Clock,
  Copy,
  ExternalLink,
  Folder,
  KeyRound,
  Link2,
  Lock,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  SHARE_STATUS_LABELS,
  computeShareStatus,
  filterShares,
  formatShareExpiryPt,
  summarizeSharesHub,
  validateMaxAccesses,
  validateSharePasscode,
  type SharesStatusFilter,
} from '../lib/sharesHub';
import { ShareDetailPanel } from './ShareDetailPanel';
import type {
  Client,
  DocumentItem,
  DocumentShare,
  DocumentShareStatus,
} from '../types/crm';

interface SharesHubViewProps {
  clients: Client[];
  selectedClientId?: string;
  onToast: (msg: string) => void;
  onOpenPublicShare?: (token: string) => void;
}

const STATUS_BADGE_CLASSES: Record<DocumentShareStatus, string> = {
  ACTIVE:
    'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
  EXPIRING_SOON:
    'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30',
  EXPIRED: 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  LIMIT_REACHED:
    'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30',
  REVOKED:
    'bg-slate-200/80 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border-slate-300 dark:border-slate-700',
};

export const SharesHubView: React.FC<SharesHubViewProps> = ({
  clients,
  selectedClientId = 'ALL',
  onToast,
  onOpenPublicShare,
}) => {
  const [shares, setShares] = useState<DocumentShare[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [statusFilter, setStatusFilter] = useState<SharesStatusFilter>('ALL');
  const [roleFilter, setRoleFilter] = useState<'ALL' | 'reader' | 'writer'>(
    'ALL',
  );
  const [protectedOnly, setProtectedOnly] = useState(false);
  const [clientFilter, setClientFilter] = useState<string>(
    selectedClientId || 'ALL',
  );
  const [searchQuery, setSearchQuery] = useState('');

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [confirmBulkRevoke, setConfirmBulkRevoke] = useState(false);
  const [bulkRevoking, setBulkRevoking] = useState(false);

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [activeShareId, setActiveShareId] = useState<string | null>(null);

  // Create modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [createClientId, setCreateClientId] = useState<string>(
    clients[0]?.id || '',
  );
  const [createFolderId, setCreateFolderId] = useState<string>('');
  const [createFolders, setCreateFolders] = useState<DocumentItem[]>([]);
  const [createLabel, setCreateLabel] = useState('');
  const [createEmail, setCreateEmail] = useState('');
  const [createRole, setCreateRole] = useState<'reader' | 'writer'>('reader');
  const [createExpiresDays, setCreateExpiresDays] = useState('30');
  const [createNoExpiry, setCreateNoExpiry] = useState(false);
  const [createPasscode, setCreatePasscode] = useState('');
  const [createMaxAccesses, setCreateMaxAccesses] = useState('');
  const [createNote, setCreateNote] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    setClientFilter(selectedClientId || 'ALL');
  }, [selectedClientId]);

  const loadShares = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await api.listAllShares();
      setShares(res.data || []);
      setSelectedIds((prev) =>
        prev.filter((id) => res.data.some((s) => s.id === id && !s.revoked)),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Erro ao carregar links compartilhados.',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadShares();
  }, []);

  useEffect(() => {
    if (!showCreateModal || !createClientId) return;
    api
      .listDocuments(createClientId)
      .then((docs) => {
        setCreateFolders(docs.filter((d) => d.is_folder));
      })
      .catch(() => setCreateFolders([]));
  }, [showCreateModal, createClientId]);

  const scopedShares = useMemo(
    () =>
      clientFilter === 'ALL'
        ? shares
        : shares.filter((s) => s.client_id === clientFilter),
    [shares, clientFilter],
  );

  const summary = useMemo(
    () => summarizeSharesHub(scopedShares),
    [scopedShares],
  );

  const filteredShares = useMemo(
    () =>
      filterShares(shares, {
        status: statusFilter,
        role: roleFilter,
        protectedOnly,
        clientId: clientFilter,
        query: searchQuery,
      }),
    [shares, statusFilter, roleFilter, protectedOnly, clientFilter, searchQuery],
  );

  const selectableVisibleIds = useMemo(
    () => filteredShares.filter((s) => !s.revoked).map((s) => s.id),
    [filteredShares],
  );

  const allVisibleSelected =
    selectableVisibleIds.length > 0 &&
    selectableVisibleIds.every((id) => selectedIds.includes(id));

  const toggleSelectAll = () => {
    if (allVisibleSelected) {
      setSelectedIds((prev) =>
        prev.filter((id) => !selectableVisibleIds.includes(id)),
      );
    } else {
      setSelectedIds((prev) =>
        Array.from(new Set([...prev, ...selectableVisibleIds])),
      );
    }
  };

  const toggleSelectOne = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
    setConfirmBulkRevoke(false);
  };

  const handleBulkRevoke = async () => {
    if (selectedIds.length === 0) return;
    setBulkRevoking(true);
    try {
      const res = await api.bulkRevokeShares(selectedIds);
      onToast(
        `${res.revoked_count} link(s) revogado(s)${
          res.skipped_count ? ` (${res.skipped_count} ignorado(s))` : ''
        }.`,
      );
      setSelectedIds([]);
      setConfirmBulkRevoke(false);
      await loadShares();
    } catch (err) {
      onToast(
        err instanceof Error
          ? err.message
          : 'Erro ao revogar links selecionados.',
      );
    } finally {
      setBulkRevoking(false);
    }
  };

  const handleCopy = async (share: DocumentShare) => {
    const url = `${window.location.origin}${share.share_path}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(share.id);
      onToast('Link copiado para a área de transferência.');
      setTimeout(() => setCopiedId(null), 1600);
    } catch {
      onToast('Não foi possível copiar automaticamente.');
    }
  };

  const openCreateModal = () => {
    const defaultClient =
      clientFilter !== 'ALL' ? clientFilter : clients[0]?.id || '';
    setCreateClientId(defaultClient);
    setCreateFolderId('');
    setCreateLabel('');
    setCreateEmail('');
    setCreateRole('reader');
    setCreateExpiresDays('30');
    setCreateNoExpiry(false);
    setCreatePasscode('');
    setCreateMaxAccesses('');
    setCreateNote('');
    setCreateError(null);
    setShowCreateModal(true);
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreateError(null);

    if (!createClientId) {
      setCreateError('Selecione um cliente.');
      return;
    }
    if (!createLabel.trim()) {
      setCreateError('Informe um título para o link.');
      return;
    }

    const pinCheck = validateSharePasscode(createPasscode);
    if (!pinCheck.valid) {
      setCreateError(pinCheck.error || 'Código de acesso inválido.');
      return;
    }

    const maxCheck = validateMaxAccesses(createMaxAccesses);
    if (!maxCheck.valid) {
      setCreateError(maxCheck.error || 'Limite de acessos inválido.');
      return;
    }

    setCreating(true);
    try {
      const payload: Record<string, any> = {
        label: createLabel.trim(),
        folder_id: createFolderId || null,
        recipient_email: createEmail.trim() || null,
        role: createRole,
        clear_expiry: createNoExpiry,
        expires_days: createNoExpiry ? undefined : Number(createExpiresDays) || 30,
        note: createNote.trim() || null,
      };
      if (createPasscode.trim()) {
        payload.passcode = createPasscode.trim();
      }
      if (createMaxAccesses.trim()) {
        payload.max_accesses = Number(createMaxAccesses);
      }

      const created = await api.createClientShare(createClientId, payload);
      setShowCreateModal(false);
      await loadShares();
      setActiveShareId(created.id);
      onToast('Link compartilhado criado com sucesso.');
    } catch (err) {
      setCreateError(
        err instanceof Error ? err.message : 'Erro ao criar link seguro.',
      );
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Link2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            Central de Links Compartilhados
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Controle validade, proteção por código, limites e auditoria de acessos externos.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadShares}
            aria-label="Atualizar lista de links"
            className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300 cursor-pointer"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openCreateModal}
            disabled={clients.length === 0}
            className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            Novo Link Compartilhado
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          type="button"
          onClick={() =>
            setStatusFilter(statusFilter === 'ACTIVE' ? 'ALL' : 'ACTIVE')
          }
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            statusFilter === 'ACTIVE'
              ? 'bg-emerald-50/70 dark:bg-emerald-500/10 border-emerald-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-emerald-400/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Links Ativos</span>
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.active}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {summary.protected_count} com código
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter(
              statusFilter === 'EXPIRING_SOON' ? 'ALL' : 'EXPIRING_SOON',
            )
          }
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            statusFilter === 'EXPIRING_SOON'
              ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-amber-400/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Expirando em breve</span>
            <Clock className="w-4 h-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {summary.expiring_soon}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              próximos 5 dias
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() =>
            setStatusFilter(statusFilter === 'EXPIRED' ? 'ALL' : 'EXPIRED')
          }
          className={`text-left p-4 rounded-xl border transition-colors cursor-pointer ${
            statusFilter === 'EXPIRED'
              ? 'bg-rose-50/70 dark:bg-rose-500/10 border-rose-500/50'
              : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-rose-400/60'
          }`}
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Expirados / Limite</span>
            <AlertTriangle className="w-4 h-4 text-rose-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
              {summary.expired_or_limit}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              {summary.revoked} revogado(s)
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setStatusFilter('ALL')}
          className="text-left p-4 rounded-xl border bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 hover:border-sky-400/60 transition-colors cursor-pointer"
        >
          <div className="flex items-center justify-between text-xs font-semibold text-slate-500 dark:text-slate-400">
            <span>Acessos Totais</span>
            <Activity className="w-4 h-4 text-sky-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.total_accesses}
            </span>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              em {summary.total} link(s)
            </span>
          </div>
        </button>
      </div>

      {/* Filter Bar */}
      <div className="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Status Pills */}
          <div
            role="group"
            aria-label="Filtrar links por status"
            className="flex flex-wrap items-center gap-1.5"
          >
            {(
              [
                ['ALL', 'Todos', summary.total],
                ['ACTIVE', 'Ativos', summary.active],
                ['EXPIRING_SOON', 'Expirando', summary.expiring_soon],
                ['EXPIRED', 'Expirados', summary.expired_or_limit],
                ['REVOKED', 'Revogados', summary.revoked],
              ] as Array<[SharesStatusFilter, string, number]>
            ).map(([key, label, count]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                  statusFilter === key
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                }`}
              >
                {label}{' '}
                <span className="font-mono tabular-nums opacity-80">
                  ({count})
                </span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setProtectedOnly((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              protectedOnly
                ? 'border-indigo-500/50 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            <Lock className="w-3.5 h-3.5" />
            Com código
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              aria-label="Buscar link compartilhado"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar por título, cliente, pasta ou destinatário..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
            />
          </div>

          <select
            aria-label="Filtrar por permissão"
            value={roleFilter}
            onChange={(e) =>
              setRoleFilter(e.target.value as 'ALL' | 'reader' | 'writer')
            }
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
          >
            <option value="ALL">Todas as permissões</option>
            <option value="reader">Somente Leitura</option>
            <option value="writer">Leitura e Upload</option>
          </select>

          <select
            aria-label="Filtrar por cliente"
            value={clientFilter}
            onChange={(e) => setClientFilter(e.target.value)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200 max-w-[220px]"
          >
            <option value="ALL">Todos os clientes</option>
            {clients.map((c) => (
              <option key={c.id} value={c.id}>
                {c.trade_name || c.legal_name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {selectedIds.length > 0 && (
        <div className="p-3 rounded-xl bg-slate-900 dark:bg-slate-800 text-white flex flex-wrap items-center justify-between gap-3 shadow-lg">
          <div className="text-xs font-semibold">
            {selectedIds.length} link(s) selecionado(s)
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {confirmBulkRevoke ? (
              <>
                <span className="text-xs text-rose-300">
                  Revogar todos os selecionados?
                </span>
                <button
                  type="button"
                  disabled={bulkRevoking}
                  onClick={handleBulkRevoke}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {bulkRevoking ? 'Revogando...' : 'Confirmar revogação'}
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmBulkRevoke(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold cursor-pointer"
                >
                  Cancelar
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setConfirmBulkRevoke(true)}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Ban className="w-3.5 h-3.5" />
                  Revogar selecionados
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="px-2.5 py-1.5 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-semibold cursor-pointer"
                >
                  Limpar seleção
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* List */}
      {error && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="p-12 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500 dark:text-slate-400">
          Carregando links compartilhados...
        </div>
      ) : filteredShares.length === 0 ? (
        <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
          <Link2 className="w-7 h-7 text-slate-400 mx-auto" />
          <div className="text-sm font-semibold text-slate-700 dark:text-slate-200">
            Nenhum link encontrado
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Ajuste os filtros ou crie um novo link compartilhado para enviar documentos externos com segurança.
          </p>
        </div>
      ) : (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          <div className="px-4 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <div className="flex items-center gap-3 min-w-0">
              <input
                type="checkbox"
                aria-label="Selecionar todos os links ativos visíveis"
                checked={allVisibleSelected}
                onChange={toggleSelectAll}
                disabled={selectableVisibleIds.length === 0}
                className="rounded border-slate-300 dark:border-slate-700 cursor-pointer"
              />
              <span>Link / Cliente</span>
            </div>
            <div className="hidden md:flex items-center gap-6 shrink-0">
              <span className="w-24 text-center">Acessos</span>
              <span className="w-36">Validade</span>
              <span className="w-24 text-center">Status</span>
              <span className="w-24 text-right">Ações</span>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {filteredShares.map((share) => {
              const status = share.status || computeShareStatus(share);
              const isSelected = selectedIds.includes(share.id);
              return (
                <div
                  key={share.id}
                  onClick={() => setActiveShareId(share.id)}
                  className="px-4 py-3.5 hover:bg-slate-50/90 dark:hover:bg-slate-800/40 transition-colors flex items-center justify-between gap-3 cursor-pointer"
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div
                      className="pt-0.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="checkbox"
                        aria-label={`Selecionar ${share.label}`}
                        checked={isSelected}
                        disabled={share.revoked}
                        onChange={() => toggleSelectOne(share.id)}
                        className="rounded border-slate-300 dark:border-slate-700 cursor-pointer disabled:opacity-40"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-white truncate max-w-full">
                          {share.label}
                        </span>
                        {share.has_passcode && (
                          <span
                            title="Protegido por código de acesso"
                            className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10px] font-semibold"
                          >
                            <KeyRound className="w-2.5 h-2.5" />
                            PIN
                          </span>
                        )}
                        {share.role === 'writer' && (
                          <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[10px] font-semibold">
                            <Upload className="w-2.5 h-2.5" />
                            Upload
                          </span>
                        )}
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          {share.client_name || 'Cliente'}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <Folder className="w-3 h-3" />
                          {share.folder_name || 'Raiz'}
                        </span>
                        {share.recipient_email && (
                          <span className="truncate">
                            {share.recipient_email}
                          </span>
                        )}
                      </div>

                      {/* Mobile meta */}
                      <div className="mt-2 flex flex-wrap items-center gap-2 md:hidden">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 rounded border text-[10px] font-semibold ${STATUS_BADGE_CLASSES[status]}`}
                        >
                          {SHARE_STATUS_LABELS[status]}
                        </span>
                        <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                          {share.access_count}
                          {share.max_accesses ? `/${share.max_accesses}` : ''}{' '}
                          acesso(s)
                        </span>
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">
                          {formatShareExpiryPt(share)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Desktop columns */}
                  <div className="hidden md:flex items-center gap-6 shrink-0">
                    <div className="w-24 text-center font-mono tabular-nums text-xs text-slate-700 dark:text-slate-300">
                      <span className="font-semibold">
                        {share.access_count}
                      </span>
                      {share.max_accesses ? (
                        <span className="text-slate-400">
                          /{share.max_accesses}
                        </span>
                      ) : null}
                    </div>

                    <div className="w-36 text-xs text-slate-600 dark:text-slate-300 truncate">
                      {formatShareExpiryPt(share)}
                    </div>

                    <div className="w-24 flex justify-center">
                      <span
                        className={`inline-flex items-center px-2 py-0.5 rounded border text-[11px] font-semibold whitespace-nowrap ${STATUS_BADGE_CLASSES[status]}`}
                      >
                        {SHARE_STATUS_LABELS[status]}
                      </span>
                    </div>

                    <div
                      className="w-24 flex items-center justify-end gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => handleCopy(share)}
                        aria-label={`Copiar link ${share.label}`}
                        title="Copiar link"
                        className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 cursor-pointer"
                      >
                        {copiedId === share.id ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                      {onOpenPublicShare && (
                        <button
                          type="button"
                          onClick={() => onOpenPublicShare(share.token)}
                          aria-label={`Abrir pré-visualização ${share.label}`}
                          title="Pré-visualizar"
                          className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-500 hover:text-sky-600 dark:hover:text-sky-400 cursor-pointer"
                        >
                          <ExternalLink className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setActiveShareId(share.id)}
                        aria-label={`Detalhes de ${share.label}`}
                        className="p-1.5 rounded-lg hover:bg-slate-200/70 dark:hover:bg-slate-700 text-slate-400 cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Detail Slide-Over */}
      {activeShareId && (
        <ShareDetailPanel
          shareId={activeShareId}
          onClose={() => setActiveShareId(null)}
          onUpdated={loadShares}
          onToast={onToast}
          onOpenPublicShare={onOpenPublicShare}
        />
      )}

      {/* Create Share Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]"
          onClick={() => setShowCreateModal(false)}
          role="dialog"
          aria-modal="true"
          aria-label="Novo link compartilhado"
        >
          <form
            onSubmit={handleCreateSubmit}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl p-6 space-y-4 max-h-[90vh] overflow-y-auto"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Novo Link Compartilhado
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Compartilhe documentos com validade, código opcional e limite de acessos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                aria-label="Fechar modal"
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {createError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300">
                {createError}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="new-share-client"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Cliente *
                </label>
                <select
                  id="new-share-client"
                  value={createClientId}
                  onChange={(e) => {
                    setCreateClientId(e.target.value);
                    setCreateFolderId('');
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.trade_name || c.legal_name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="new-share-folder"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Pasta (escopo)
                </label>
                <select
                  id="new-share-folder"
                  value={createFolderId}
                  onChange={(e) => setCreateFolderId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="">Raiz do cofre (visíveis)</option>
                  {createFolders.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label
                htmlFor="new-share-label"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Título do link *
              </label>
              <input
                id="new-share-label"
                type="text"
                required
                value={createLabel}
                onChange={(e) => setCreateLabel(e.target.value)}
                placeholder="Ex: Dossiê Contábil — Financiamento Banco"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="new-share-email"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  E-mail destinatário
                </label>
                <input
                  id="new-share-email"
                  type="email"
                  value={createEmail}
                  onChange={(e) => setCreateEmail(e.target.value)}
                  placeholder="opcional@empresa.com"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <div>
                <label
                  htmlFor="new-share-role"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Permissão
                </label>
                <select
                  id="new-share-role"
                  value={createRole}
                  onChange={(e) =>
                    setCreateRole(e.target.value as 'reader' | 'writer')
                  }
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="reader">Somente Leitura</option>
                  <option value="writer">Leitura e Upload</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="new-share-days"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Validade (dias)
                </label>
                <input
                  id="new-share-days"
                  type="number"
                  min={1}
                  max={365}
                  disabled={createNoExpiry}
                  value={createExpiresDays}
                  onChange={(e) => setCreateExpiresDays(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono disabled:opacity-50"
                />
                <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createNoExpiry}
                    onChange={(e) => setCreateNoExpiry(e.target.checked)}
                  />
                  Sem data de expiração
                </label>
              </div>

              <div>
                <label
                  htmlFor="new-share-max"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Limite de acessos
                </label>
                <input
                  id="new-share-max"
                  type="number"
                  min={1}
                  max={10000}
                  value={createMaxAccesses}
                  onChange={(e) => setCreateMaxAccesses(e.target.value)}
                  placeholder="Ilimitado"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="new-share-pin"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Código de acesso / PIN (opcional, 4 a 32 caracteres)
              </label>
              <input
                id="new-share-pin"
                type="password"
                value={createPasscode}
                onChange={(e) => setCreatePasscode(e.target.value)}
                placeholder="Deixe vazio para acesso direto pelo link"
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
              />
            </div>

            <div>
              <label
                htmlFor="new-share-note"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                Observação interna
              </label>
              <textarea
                id="new-share-note"
                rows={2}
                value={createNote}
                onChange={(e) => setCreateNote(e.target.value)}
                placeholder="Contexto para a equipe do escritório..."
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white resize-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creating}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {creating ? 'Gerando...' : 'Criar Link Seguro'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
