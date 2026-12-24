import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardList,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  FileCheck2,
  FileText,
  Folder,
  FolderPlus,
  Link2,
  Lock,
  Minimize2,
  Search,
  Share2,
  Trash2,
  Upload,
} from 'lucide-react';
import { api, ApiError } from '../lib/api';
import { formatBytes, formatDocument, formatIsoDateBr } from '../lib/domain';
import {
  DOCUMENT_CATEGORY_LABELS,
  DOCUMENT_REVIEW_STATUS_LABELS,
  filterTriageDocuments,
  formatBulkReviewResult,
  groupClientDocumentReadiness,
  normalizeReviewStatus,
  pruneDocumentSelection,
  summarizeDocumentTriage,
  toggleAllDocumentsSelection,
  toggleDocumentSelection,
} from '../lib/documentTriage';
import { DocumentPendenciesPanel } from './DocumentPendenciesPanel';
import {
  DocumentPreviewModal,
  type DocumentPreviewTarget,
} from './DocumentPreviewModal';
import { DocumentReviewInspector } from './DocumentReviewInspector';
import { DocumentTriageBulkBar } from './DocumentTriageBulkBar';
import { SharesHubView } from './SharesHubView';
import type {
  AuditLog,
  Client,
  ClientPermissions,
  DocumentCategory,
  DocumentItem,
  DocumentPendency,
  DocumentPendencyStatus,
  DocumentReviewPayload,
  DocumentReviewStatus,
  DocumentShare,
  Me,
} from '../types/crm';

interface DocumentsViewProps {
  user: Me;
  clients: Client[];
  initialClientId?: string | null;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  onToast: (msg: string) => void;
  onOpenPublicShare?: (token: string) => void;
}

type DocumentsWorkspaceTab = 'triage' | 'pendencies' | 'vault' | 'shares';

const CATEGORIES: DocumentCategory[] = [
  'FISCAL',
  'CONTABIL',
  'DP',
  'SOCIETARIO',
  'FINANCEIRO',
  'GERAL',
];

export const DocumentsView: React.FC<DocumentsViewProps> = ({
  user,
  clients,
  initialClientId,
  focusMode = false,
  onToggleFocusMode,
  onToast,
  onOpenPublicShare,
}) => {
  const isOfficeStaff = user.role !== 'client_user';
  const todayIso = useMemo(() => new Date().toISOString().slice(0, 10), []);

  const [activeTab, setActiveTab] = useState<DocumentsWorkspaceTab>(() =>
    isOfficeStaff ? 'triage' : 'vault',
  );

  // Client scope: 'ALL' allowed in Triage/Pendencies for office staff; vault uses specific clientId
  const [clientScope, setClientScope] = useState<string>(
    !isOfficeStaff ? user.client_id || clients[0]?.id || '' : initialClientId || 'ALL',
  );
  const [vaultClientId, setVaultClientId] = useState<string>(
    initialClientId || user.client_id || clients[0]?.id || '',
  );

  // Triage & Pendencies state
  const [triageDocs, setTriageDocs] = useState<DocumentItem[]>([]);
  const [pendencies, setPendencies] = useState<DocumentPendency[]>([]);
  const [triageLoading, setTriageLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | DocumentReviewStatus>('ALL');
  const [categoryFilter, setCategoryFilter] = useState<'ALL' | DocumentCategory>('ALL');
  const [selectedDocIds, setSelectedDocIds] = useState<Set<string>>(new Set());
  const [inspectedDocId, setInspectedDocId] = useState<string | null>(null);
  const [previewTarget, setPreviewTarget] = useState<DocumentPreviewTarget | null>(null);
  const [reviewBusyId, setReviewBusyId] = useState<string | null>(null);

  const openDocumentPreview = useCallback((doc: DocumentItem) => {
    if (doc.is_folder) return;
    setPreviewTarget({
      id: doc.id,
      name: doc.name,
      mime: doc.mime_type,
      size: doc.size,
      uploadedByName: doc.uploaded_by_name,
      modifiedAt: doc.modified_at,
      fetchBlob: () => api.fetchDocumentBlob(doc.id, doc.name),
    });
  }, []);
  const [bulkBusyStatus, setBulkBusyStatus] = useState<DocumentReviewStatus | null>(null);

  // Vault folder explorer state
  const [currentFolderId, setCurrentFolderId] = useState<string | null>(null);
  const [breadcrumbs, setBreadcrumbs] = useState<{ id: string | null; name: string }[]>([
    { id: null, name: 'Raiz do Cofre' },
  ]);
  const [vaultDocuments, setVaultDocuments] = useState<DocumentItem[]>([]);
  const [permissions, setPermissions] = useState<ClientPermissions | null>(null);
  const [shares, setShares] = useState<DocumentShare[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>([]);
  const [vaultLoading, setVaultLoading] = useState(false);

  const [newFolderName, setNewFolderName] = useState('');
  const [newFolderClientVisible, setNewFolderClientVisible] = useState(true);
  const [creatingFolder, setCreatingFolder] = useState(false);

  const [uploadClientVisible, setUploadClientVisible] = useState(true);
  const [uploadCategory, setUploadCategory] = useState<DocumentCategory>('FISCAL');
  const [uploading, setUploading] = useState(false);

  // Share link modal
  const [showShareModal, setShowShareModal] = useState(false);
  const [shareRecipientEmail, setShareRecipientEmail] = useState('');
  const [shareRole, setShareRole] = useState<'reader' | 'writer'>('reader');
  const [shareExpiresDays, setShareExpiresDays] = useState(30);
  const [creatingShare, setCreatingShare] = useState(false);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  useEffect(() => {
    if (initialClientId && isOfficeStaff) {
      setClientScope(initialClientId);
      setVaultClientId(initialClientId);
      setCurrentFolderId(null);
      setBreadcrumbs([{ id: null, name: 'Raiz do Cofre' }]);
      return;
    }
    if (!isOfficeStaff) {
      if (activeTab !== 'vault') setActiveTab('vault');
      if (user.client_id) {
        if (clientScope !== user.client_id) setClientScope(user.client_id);
        if (vaultClientId !== user.client_id) {
          setVaultClientId(user.client_id);
          setCurrentFolderId(null);
          setBreadcrumbs([{ id: null, name: 'Raiz do Cofre' }]);
        }
      }
      return;
    }
    if (!vaultClientId && clients.length > 0) {
      setVaultClientId(user.client_id || clients[0].id);
    }
  }, [initialClientId, clients, user.client_id, isOfficeStaff, vaultClientId, clientScope, activeTab]);

  const loadTriageWorkspace = async () => {
    setTriageLoading(true);
    try {
      const [docsRes, pendRes] = await Promise.all([
        api.listTriageDocuments(),
        api.listDocumentPendencies(),
      ]);
      setTriageDocs(docsRes);
      setPendencies(pendRes);
      setInspectedDocId((prev) => {
        if (prev && docsRes.some((d) => d.id === prev)) return prev;
        const firstPending = docsRes.find(
          (d) => normalizeReviewStatus(d.review_status) === 'PENDING_REVIEW',
        );
        return firstPending?.id || docsRes[0]?.id || null;
      });
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao carregar fila de triagem documental.');
    } finally {
      setTriageLoading(false);
    }
  };

  const loadClientVault = async (clientId: string, folderId: string | null) => {
    if (!clientId) return;
    setVaultLoading(true);
    try {
      const [docsRes, permsRes, sharesRes, auditRes] = await Promise.all([
        api.getClientDocuments(clientId, folderId),
        api.getClientPermissions(clientId).catch(() => null),
        api.getClientShares(clientId).catch(() => []),
        api.getClientDocumentAudit(clientId).catch(() => []),
      ]);
      setVaultDocuments(docsRes);
      setPermissions(permsRes);
      setShares(sharesRes);
      setAuditLogs(auditRes);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao carregar Cofre de Documentos.');
    } finally {
      setVaultLoading(false);
    }
  };

  useEffect(() => {
    loadTriageWorkspace();
  }, [user.user_id]);

  useEffect(() => {
    if (vaultClientId) {
      loadClientVault(vaultClientId, currentFolderId);
    }
  }, [vaultClientId, currentFolderId]);

  const scopedTriageDocs = useMemo(
    () =>
      clientScope === 'ALL'
        ? triageDocs
        : triageDocs.filter((d) => d.client_id === clientScope),
    [triageDocs, clientScope],
  );

  const scopedPendencies = useMemo(
    () =>
      clientScope === 'ALL'
        ? pendencies
        : pendencies.filter((p) => p.client_id === clientScope),
    [pendencies, clientScope],
  );

  const summary = useMemo(
    () => summarizeDocumentTriage(scopedTriageDocs, scopedPendencies, todayIso),
    [scopedTriageDocs, scopedPendencies, todayIso],
  );

  const filteredTriageDocs = useMemo(
    () =>
      filterTriageDocuments(triageDocs, {
        search: searchQuery,
        clientId: clientScope,
        reviewStatus: statusFilter,
        category: categoryFilter,
      }),
    [triageDocs, searchQuery, clientScope, statusFilter, categoryFilter],
  );

  const readinessRows = useMemo(
    () => groupClientDocumentReadiness(clients, triageDocs, pendencies, todayIso),
    [clients, triageDocs, pendencies, todayIso],
  );

  useEffect(() => {
    setSelectedDocIds((prev) =>
      pruneDocumentSelection(
        prev,
        filteredTriageDocs.map((d) => d.id),
      ),
    );
  }, [filteredTriageDocs]);

  const inspectedDoc = useMemo(
    () => triageDocs.find((d) => d.id === inspectedDocId) || null,
    [triageDocs, inspectedDocId],
  );

  const handleClientScopeChange = (nextScope: string) => {
    setClientScope(nextScope);
    if (nextScope !== 'ALL') {
      setVaultClientId(nextScope);
      setCurrentFolderId(null);
      setBreadcrumbs([{ id: null, name: 'Raiz do Cofre' }]);
    }
  };

  const handleOpenFolder = (folder: DocumentItem) => {
    setCurrentFolderId(folder.id);
    setBreadcrumbs((prev) => [...prev, { id: folder.id, name: folder.name }]);
  };

  const handleBreadcrumbClick = (index: number) => {
    const target = breadcrumbs[index];
    setCurrentFolderId(target.id);
    setBreadcrumbs((prev) => prev.slice(0, index + 1));
  };

  const handleReviewDocument = async (docId: string, payload: DocumentReviewPayload) => {
    setReviewBusyId(docId);
    try {
      const updated = await api.reviewDocument(docId, payload);
      const nextDocs = triageDocs.map((d) => (d.id === updated.id ? updated : d));
      setTriageDocs(nextDocs);
      setVaultDocuments((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      // Advance side inspector to the next pending file when completing a review
      if (
        inspectedDocId === updated.id &&
        (payload.review_status === 'APPROVED' || payload.review_status === 'REJECTED')
      ) {
        const nextPending = nextDocs.find(
          (d) => d.id !== updated.id && normalizeReviewStatus(d.review_status) === 'PENDING_REVIEW',
        );
        if (nextPending) {
          setInspectedDocId(nextPending.id);
        }
      }
      // Refresh pendencies because approving/rejecting may auto-resolve or reopen linked pendencies
      const freshPendencies = await api.listDocumentPendencies().catch(() => pendencies);
      setPendencies(freshPendencies);
      const statusText = DOCUMENT_REVIEW_STATUS_LABELS[normalizeReviewStatus(updated.review_status)];
      onToast(`"${updated.name}" atualizado para ${statusText}.`);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao salvar revisão do documento.');
    } finally {
      setReviewBusyId(null);
    }
  };

  const handleBulkReview = async (status: DocumentReviewStatus, note?: string | null) => {
    if (selectedDocIds.size === 0) return;
    setBulkBusyStatus(status);
    try {
      const res = await api.bulkReviewDocuments({
        document_ids: Array.from(selectedDocIds),
        review_status: status,
        review_note: note ?? null,
      });
      if (res.updated.length > 0) {
        const byId = new Map(res.updated.map((d) => [d.id, d]));
        setTriageDocs((prev) => prev.map((d) => byId.get(d.id) || d));
        setVaultDocuments((prev) => prev.map((d) => byId.get(d.id) || d));
      }
      const freshPendencies = await api.listDocumentPendencies().catch(() => pendencies);
      setPendencies(freshPendencies);
      setSelectedDocIds(new Set());
      onToast(formatBulkReviewResult(res));
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao executar revisão em lote.');
    } finally {
      setBulkBusyStatus(null);
    }
  };

  const handleCreatePendency = async (payload: {
    client_id: string;
    title: string;
    category: DocumentCategory;
    competence: string | null;
    due_date: string | null;
    note: string | null;
  }) => {
    try {
      const created = await api.createDocumentPendency(payload);
      setPendencies((prev) => [created, ...prev]);
      onToast(`Pendência "${created.title}" registrada para ${created.client_name || 'o cliente'}.`);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao registrar solicitação de documento.');
    }
  };

  const handleUpdatePendencyStatus = async (
    pendencyId: string,
    status: DocumentPendencyStatus,
  ) => {
    try {
      const updated = await api.updateDocumentPendency(pendencyId, { status });
      setPendencies((prev) => prev.map((p) => (p.id === updated.id ? updated : p)));
      onToast(
        status === 'RESOLVED'
          ? `Pendência "${updated.title}" marcada como concluída.`
          : `Pendência "${updated.title}" reaberta.`,
      );
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao atualizar pendência.');
    }
  };

  const handleDeletePendency = async (pendencyId: string) => {
    try {
      await api.deleteDocumentPendency(pendencyId);
      setPendencies((prev) => prev.filter((p) => p.id !== pendencyId));
      onToast('Pendência documental removida.');
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao excluir pendência.');
    }
  };

  const handleUploadForPendency = async (pendency: DocumentPendency, file: File) => {
    try {
      await api.uploadDocument(pendency.client_id, file, {
        client_visible: true,
        category: pendency.category,
        competence: pendency.competence,
        pendency_id: pendency.id,
      });
      onToast(`Arquivo "${file.name}" vinculado à pendência "${pendency.title}".`);
      await Promise.all([
        loadTriageWorkspace(),
        vaultClientId ? loadClientVault(vaultClientId, currentFolderId) : Promise.resolve(),
      ]);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Falha ao enviar arquivo para a pendência.');
    }
  };

  const handleCreateFolder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFolderName.trim() || !vaultClientId) return;
    setCreatingFolder(true);
    try {
      await api.createFolder(vaultClientId, {
        name: newFolderName.trim(),
        parent_folder_id: currentFolderId,
        client_visible: !isOfficeStaff ? true : newFolderClientVisible,
      });
      setNewFolderName('');
      onToast('Pasta criada com sucesso!');
      await loadClientVault(vaultClientId, currentFolderId);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao criar pasta.');
    } finally {
      setCreatingFolder(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const targetClientId =
      clientScope !== 'ALL' ? clientScope : vaultClientId || clients[0]?.id || '';
    if (!file || !targetClientId) return;
    setUploading(true);
    try {
      const uploaded = await api.uploadDocument(targetClientId, file, {
        parent_folder_id: activeTab === 'vault' ? currentFolderId : null,
        client_visible: !isOfficeStaff ? true : uploadClientVisible,
        category: uploadCategory,
        competence: todayIso.slice(0, 7),
      });
      onToast(`Documento "${uploaded.name}" enviado para o cofre!`);
      await Promise.all([
        loadTriageWorkspace(),
        targetClientId === vaultClientId
          ? loadClientVault(vaultClientId, currentFolderId)
          : Promise.resolve(),
      ]);
      setInspectedDocId(uploaded.id);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Falha no upload do arquivo.');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const handleToggleVisibility = async (doc: DocumentItem) => {
    try {
      await api.updateDocumentVisibility(doc.client_id, doc.id, !doc.client_visible);
      onToast(
        !doc.client_visible
          ? `"${doc.name}" agora está visível para o cliente.`
          : `"${doc.name}" marcado como Uso Interno do Escritório.`,
      );
      await Promise.all([
        loadTriageWorkspace(),
        vaultClientId ? loadClientVault(vaultClientId, currentFolderId) : Promise.resolve(),
      ]);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao alterar visibilidade.');
    }
  };

  const handleDeleteDocument = async (doc: DocumentItem) => {
    try {
      await api.deleteDocument(doc.id);
      onToast(`"${doc.name}" removido do cofre.`);
      await Promise.all([
        loadTriageWorkspace(),
        vaultClientId ? loadClientVault(vaultClientId, currentFolderId) : Promise.resolve(),
      ]);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Sem permissão para excluir item.');
    }
  };

  const handleOpenShareModal = () => {
    const targetId = clientScope !== 'ALL' ? clientScope : vaultClientId;
    const currentClient = clients.find((c) => c.id === targetId);
    setShareRecipientEmail(currentClient?.email || '');
    setShareRole(
      permissions?.can_upload || permissions?.can_create_folder ? 'writer' : 'reader',
    );
    setShowShareModal(true);
  };

  const handleCreateShareLink = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetId = clientScope !== 'ALL' ? clientScope : vaultClientId;
    if (!targetId) return;
    setCreatingShare(true);
    try {
      await api.createClientShare(targetId, {
        folder_id: activeTab === 'vault' ? currentFolderId : null,
        recipient_email: shareRecipientEmail.trim() || undefined,
        role: shareRole,
        expires_days: shareExpiresDays,
      });
      setShowShareModal(false);
      onToast('Link de compartilhamento gerado com sucesso!');
      await loadClientVault(targetId, currentFolderId);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao gerar link de compartilhamento.');
    } finally {
      setCreatingShare(false);
    }
  };

  const handleRevokeShare = async (shareId: string) => {
    try {
      await api.revokeClientShare(vaultClientId, shareId);
      onToast('Link de compartilhamento revogado.');
      await loadClientVault(vaultClientId, currentFolderId);
    } catch (err) {
      onToast(err instanceof ApiError ? err.detail : 'Erro ao revogar link.');
    }
  };

  const copyShareLink = (token: string) => {
    const url = `${window.location.origin}/s/${token}`;
    navigator.clipboard.writeText(url);
    setCopiedToken(token);
    setTimeout(() => setCopiedToken(null), 2000);
    onToast('Link público do Cofre copiado!');
  };

  const canUpload = isOfficeStaff || Boolean(permissions?.can_upload);
  const canCreateFolder = isOfficeStaff || Boolean(permissions?.can_create_folder);
  const canDelete = isOfficeStaff || Boolean(permissions?.can_delete);

  const allVisibleSelected =
    filteredTriageDocs.length > 0 &&
    filteredTriageDocs.every((d) => selectedDocIds.has(d.id));

  const renderStatusText = (statusRaw?: DocumentReviewStatus) => {
    const st = normalizeReviewStatus(statusRaw);
    if (st === 'PENDING_REVIEW') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-amber-700 dark:text-amber-400 whitespace-nowrap">
          <Clock className="w-3.5 h-3.5 shrink-0" />
          <span>Aguardando</span>
        </span>
      );
    }
    if (st === 'REJECTED') {
      return (
        <span className="inline-flex items-center gap-1 text-xs font-semibold text-rose-700 dark:text-rose-400 whitespace-nowrap">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
          <span>Reenvio</span>
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
        <span>Aprovado</span>
      </span>
    );
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3.5 min-w-0">
          <img
            src="/brand/vault-3d.jpg"
            alt="Cofre Digital ContaCRM"
            className="w-12 h-12 rounded-2xl object-cover border border-slate-200 dark:border-slate-700/80 shadow-md shrink-0"
          />
          <div className="min-w-0">
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white leading-tight">
              {isOfficeStaff ? 'Cofre de Documentos e Triagem' : 'Cofre de Documentos'}
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {isOfficeStaff
                ? 'Valide arquivos recebidos, acompanhe pendências por cliente e organize pastas do cofre.'
                : 'Acesse suas guias, relatórios e arquivos organizados por pasta ou envie novos documentos.'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap xl:flex-nowrap items-center lg:justify-end gap-2 shrink-0">
          {isOfficeStaff && (
            <select
              aria-label="Filtrar cofre de documentos por cliente"
              value={activeTab === 'vault' ? vaultClientId : clientScope}
              onChange={(e) => handleClientScopeChange(e.target.value)}
              className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-semibold text-slate-900 dark:text-white max-w-[210px] truncate"
            >
              {activeTab !== 'vault' && <option value="ALL">Todos os Clientes</option>}
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.trade_name || c.legal_name}
                </option>
              ))}
            </select>
          )}

          {onToggleFocusMode && focusMode && (
            <button
              type="button"
              onClick={onToggleFocusMode}
              title="Restaurar barra lateral e barra superior (Esc)"
              className="px-2.5 py-2 rounded-lg border border-amber-500 bg-amber-500/15 text-amber-700 dark:text-amber-300 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors"
            >
              <Minimize2 className="w-3.5 h-3.5 text-amber-500" />
              <span>Sair do Foco</span>
            </button>
          )}

          {isOfficeStaff && (
            <button
              type="button"
              onClick={handleOpenShareModal}
              className="px-2.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Share2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Compartilhar</span>
            </button>
          )}

          {canUpload && (
            <label className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{uploading ? 'Enviando...' : 'Enviar Arquivo'}</span>
              <input
                type="file"
                className="hidden"
                disabled={uploading}
                onChange={handleFileUpload}
              />
            </label>
          )}
        </div>
      </div>

      {/* 4-Metric KPI Strip (Office Staff only) */}
      {isOfficeStaff && (
      <div
        data-testid="documents-kpi-strip"
        className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200 dark:divide-slate-800"
      >
        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Aguardando triagem</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-amber-600 dark:text-amber-400">
              {summary.pending_review}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {summary.clients_pending} conta(s)
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Reenvio solicitado</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-rose-600 dark:text-rose-400">
              {summary.rejected}
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              em correção
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Pendências em aberto</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
              {summary.open_pendencies}
            </span>
            <span className="text-xs font-mono tabular-nums text-rose-600 dark:text-rose-400">
              {summary.overdue_pendencies > 0
                ? `${summary.overdue_pendencies} atraso`
                : 'no prazo'}
            </span>
          </div>
        </div>

        <div className="p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Taxa de aprovação</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {summary.approval_rate_pct}%
            </span>
            <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
              {summary.approved}/{summary.total_files} validado(s)
            </span>
          </div>
        </div>
      </div>
      )}

      {/* Workspace Tabs (Office Staff only; clients go straight to Pastas do Cofre) */}
      {isOfficeStaff && (
      <div
        role="tablist"
        aria-label="Abas do Cofre de Documentos"
        className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-5 text-xs font-semibold"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'triage'}
          onClick={() => setActiveTab('triage')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'triage'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <FileCheck2 className="w-4 h-4" />
          <span>Fila de Triagem ({summary.total_files})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'pendencies'}
          onClick={() => setActiveTab('pendencies')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'pendencies'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <ClipboardList className="w-4 h-4" />
          <span>Pendências por Cliente ({summary.open_pendencies})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'vault'}
          onClick={() => {
            if (!vaultClientId && clients.length > 0) {
              setVaultClientId(clients[0].id);
            }
            setActiveTab('vault');
          }}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
            activeTab === 'vault'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Folder className="w-4 h-4" />
          <span>Pastas do Cofre</span>
        </button>

        {isOfficeStaff && (
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'shares'}
            onClick={() => setActiveTab('shares')}
            className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors ${
              activeTab === 'shares'
                ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Link2 className="w-4 h-4" />
            <span>Links Compartilhados</span>
          </button>
        )}
      </div>
      )}

      {/* TAB 1: FILA DE TRIAGEM */}
      {isOfficeStaff && activeTab === 'triage' && (
        <div className="space-y-4">
          {/* Filter Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div
              role="group"
              aria-label="Filtrar fila por status de triagem"
              className="flex flex-wrap items-center gap-1.5"
            >
              {(
                [
                  { id: 'ALL', label: `Todos (${summary.total_files})` },
                  { id: 'PENDING_REVIEW', label: `Aguardando (${summary.pending_review})` },
                  { id: 'REJECTED', label: `Reenvio (${summary.rejected})` },
                  { id: 'APPROVED', label: `Aprovados (${summary.approved})` },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setStatusFilter(opt.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap cursor-pointer transition-colors ${
                    statusFilter === opt.id
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 flex-1 justify-end min-w-[240px]">
              <div className="relative flex-1 max-w-xs min-w-[180px]">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  aria-label="Buscar arquivo ou cliente na triagem"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar arquivo, cliente, competência..."
                  className="w-full pl-8 pr-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs text-slate-900 dark:text-white"
                />
              </div>

              <select
                aria-label="Filtrar por categoria documental"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as 'ALL' | DocumentCategory)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-medium text-slate-800 dark:text-slate-200"
              >
                <option value="ALL">Todas as Categorias</option>
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {DOCUMENT_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Bulk Action Bar */}
          {isOfficeStaff && (
            <DocumentTriageBulkBar
              selectedCount={selectedDocIds.size}
              busyStatus={bulkBusyStatus}
              onExecute={handleBulkReview}
              onClear={() => setSelectedDocIds(new Set())}
            />
          )}

          {/* Split Triage Table + Side Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
            <div
              className={`${
                focusMode ? 'xl:col-span-12' : 'xl:col-span-8'
              } rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-hidden`}
            >
              {triageLoading ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Carregando fila de triagem documental...
                </div>
              ) : filteredTriageDocs.length === 0 ? (
                <div className="p-10 flex flex-col items-center justify-center text-center gap-3">
                  <img
                    src="/brand/vault-3d.jpg"
                    alt="Cofre Digital vazio"
                    className="w-28 h-20 rounded-2xl object-cover border border-slate-200 dark:border-slate-800 shadow-sm opacity-90"
                  />
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    Nenhum documento encontrado para os filtros aplicados.
                  </div>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table
                    data-testid="documents-triage-table"
                    className="w-full text-left border-collapse text-xs"
                  >
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        {isOfficeStaff && (
                          <th className="py-2.5 pl-4 pr-2 w-8">
                            <input
                              type="checkbox"
                              aria-label="Selecionar todos os documentos visíveis"
                              checked={allVisibleSelected}
                              className="h-3.5 w-3.5 rounded accent-emerald-600 dark:accent-emerald-500 cursor-pointer"
                              onChange={() =>
                                setSelectedDocIds((prev) =>
                                  toggleAllDocumentsSelection(
                                    prev,
                                    filteredTriageDocs.map((d) => d.id),
                                  ),
                                )
                              }
                            />
                          </th>
                        )}
                        <th className="py-2.5 px-3 font-semibold">Documento & Cliente</th>
                        <th className="py-2.5 px-3 font-semibold">Categoria</th>
                        <th className="py-2.5 px-3 font-semibold">Status</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Ações</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                      {filteredTriageDocs.map((doc) => {
                        const status = normalizeReviewStatus(doc.review_status);
                        const isSelected = selectedDocIds.has(doc.id);
                        const isInspected = inspectedDocId === doc.id;
                        const isBusy = reviewBusyId === doc.id;

                        return (
                          <tr
                            key={doc.id}
                            onClick={() => setInspectedDocId(doc.id)}
                            className={`transition-colors cursor-pointer ${
                              isInspected
                                ? 'bg-emerald-50/70 dark:bg-emerald-950/25'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            {isOfficeStaff && (
                              <td
                                className="py-3 pl-4 pr-2 align-top"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  aria-label={`Selecionar ${doc.name}`}
                                  checked={isSelected}
                                  className="h-3.5 w-3.5 rounded accent-emerald-600 dark:accent-emerald-500 cursor-pointer"
                                  onChange={() =>
                                    setSelectedDocIds((prev) =>
                                      toggleDocumentSelection(prev, doc.id),
                                    )
                                  }
                                />
                              </td>
                            )}

                            <td className="py-3 px-3 align-top">
                              <button
                                type="button"
                                onClick={() => setInspectedDocId(doc.id)}
                                className="text-left group cursor-pointer w-full"
                              >
                                <div className="flex items-center gap-1.5">
                                  <span className="font-semibold text-slate-900 dark:text-white group-hover:text-emerald-700 dark:group-hover:text-emerald-400 truncate max-w-[260px]">
                                    {doc.name}
                                  </span>
                                  {!doc.client_visible && (
                                    <Lock
                                      className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0"
                                      aria-label="Uso interno do escritório"
                                    />
                                  )}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                                  <span className="font-medium text-slate-700 dark:text-slate-300">
                                    {doc.client_name || 'Cliente'}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{doc.uploaded_by_name || 'Equipe'}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {formatBytes(doc.size)}
                                  </span>
                                </div>
                                {doc.review_note && status === 'REJECTED' && (
                                  <p className="mt-1 text-[11px] text-rose-700 dark:text-rose-400 line-clamp-1">
                                    Motivo: {doc.review_note}
                                  </p>
                                )}
                              </button>
                            </td>

                            <td className="py-3 px-3 align-top whitespace-nowrap">
                              <div className="text-slate-800 dark:text-slate-200 font-medium">
                                {DOCUMENT_CATEGORY_LABELS[doc.category || 'GERAL']}
                              </div>
                              <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                {doc.competence || formatIsoDateBr(doc.modified_at)}
                              </div>
                            </td>

                            <td className="py-3 px-3 align-top">
                              {renderStatusText(status)}
                            </td>

                            <td
                              className="py-3 px-4 align-top text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center justify-end gap-1.5">
                                {isOfficeStaff && status !== 'APPROVED' && (
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() =>
                                      handleReviewDocument(doc.id, {
                                        review_status: 'APPROVED',
                                        review_note: doc.review_note || null,
                                        category: doc.category || 'GERAL',
                                        competence: doc.competence || null,
                                      })
                                    }
                                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold cursor-pointer"
                                  >
                                    {isBusy ? '...' : 'Aprovar'}
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setInspectedDocId(doc.id)}
                                  className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
                                >
                                  Inspecionar
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {!focusMode && (
              <div className="xl:col-span-4 xl:sticky xl:top-6">
                <DocumentReviewInspector
                  document={inspectedDoc}
                  isOfficeStaff={isOfficeStaff}
                  busy={Boolean(inspectedDoc && reviewBusyId === inspectedDoc.id)}
                  onReview={handleReviewDocument}
                  onPreview={openDocumentPreview}
                  onToggleVisibility={isOfficeStaff ? handleToggleVisibility : undefined}
                  onClose={() => setInspectedDocId(null)}
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: PENDÊNCIAS POR CLIENTE */}
      {isOfficeStaff && activeTab === 'pendencies' && (
        <DocumentPendenciesPanel
          isOfficeStaff={isOfficeStaff}
          clients={clients}
          selectedClientFilter={clientScope}
          readinessRows={readinessRows}
          pendencies={pendencies}
          todayIso={todayIso}
          onCreatePendency={handleCreatePendency}
          onUpdateStatus={handleUpdatePendencyStatus}
          onDeletePendency={handleDeletePendency}
          onUploadForPendency={handleUploadForPendency}
          onJumpToClientTriage={(targetClientId) => {
            handleClientScopeChange(targetClientId);
            setStatusFilter('ALL');
            setActiveTab('triage');
          }}
        />
      )}

      {/* TAB 3: PASTAS DO COFRE (Classic Explorer Preserved + Enhanced) */}
      {activeTab === 'vault' && (
        <div className="space-y-5">
          {/* Breadcrumbs & Create Folder Bar */}
          <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-center gap-2 text-xs">
              {breadcrumbs.map((bc, idx) => (
                <React.Fragment key={bc.id || 'root'}>
                  {idx > 0 && <span className="text-slate-400">/</span>}
                  <button
                    type="button"
                    onClick={() => handleBreadcrumbClick(idx)}
                    className={`font-semibold cursor-pointer ${
                      idx === breadcrumbs.length - 1
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-600 dark:text-slate-300 hover:underline'
                    }`}
                  >
                    {bc.name}
                  </button>
                </React.Fragment>
              ))}
            </div>

            {canCreateFolder && (
              <form onSubmit={handleCreateFolder} className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  aria-label="Nome da nova pasta"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Nome da nova pasta..."
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                />
                {isOfficeStaff && (
                  <label className="flex items-center gap-1 text-xs text-slate-600 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={newFolderClientVisible}
                      onChange={(e) => setNewFolderClientVisible(e.target.checked)}
                    />
                    <span>Visível ao cliente</span>
                  </label>
                )}
                <button
                  type="submit"
                  disabled={creatingFolder || !newFolderName.trim()}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <FolderPlus className="w-3.5 h-3.5" />
                  <span>Criar Pasta</span>
                </button>
              </form>
            )}
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Folder/Files List */}
            <div
              className={`${
                focusMode ? 'lg:col-span-12' : 'lg:col-span-8'
              } bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Arquivos e Pastas ({vaultDocuments.length})
                </h2>

                {isOfficeStaff && (
                  <div className="flex flex-wrap items-center gap-3">
                    <select
                      aria-label="Categoria para novos uploads"
                      value={uploadCategory}
                      onChange={(e) => setUploadCategory(e.target.value as DocumentCategory)}
                      className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-700 dark:text-slate-200"
                    >
                      {CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          Upload: {DOCUMENT_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-1.5 text-xs text-slate-500 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={uploadClientVisible}
                        onChange={(e) => setUploadClientVisible(e.target.checked)}
                      />
                      <span>Visível ao cliente</span>
                    </label>
                  </div>
                )}
              </div>

              {vaultLoading ? (
                <div className="p-12 text-center text-xs text-slate-500">
                  Carregando cofre de documentos...
                </div>
              ) : vaultDocuments.length === 0 ? (
                <div className="p-12 text-center text-xs text-slate-500">
                  Esta pasta está vazia.
                </div>
              ) : (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {vaultDocuments.map((doc) => (
                    <div
                      key={doc.id}
                      className="p-4 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/40"
                    >
                      {doc.is_folder ? (
                        <button
                          type="button"
                          onClick={() => handleOpenFolder(doc)}
                          className="flex items-center gap-3 min-w-0 text-left cursor-pointer"
                        >
                          <Folder className="w-5 h-5 text-amber-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {doc.name}
                              </span>
                              {!doc.client_visible && (
                                <span className="text-xs font-medium text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                                  <Lock className="w-3 h-3" />
                                  <span>Interno</span>
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500">
                              Diretório · Modificado em {formatIsoDateBr(doc.modified_at)} por{' '}
                              {doc.uploaded_by_name || 'Equipe'}
                            </div>
                          </div>
                        </button>
                      ) : (
                        <div className="flex items-center gap-3 min-w-0">
                          <FileText className="w-5 h-5 text-emerald-500 shrink-0" />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-semibold text-slate-900 dark:text-white truncate">
                                {doc.name}
                              </span>
                              {renderStatusText(doc.review_status)}
                              {!doc.client_visible && (
                                <span className="text-xs font-medium text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                                  <Lock className="w-3 h-3" />
                                  <span>Interno</span>
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 font-mono tabular-nums">
                              {formatBytes(doc.size)} · {DOCUMENT_CATEGORY_LABELS[doc.category || 'GERAL']} ·{' '}
                              {formatIsoDateBr(doc.modified_at)} · {doc.uploaded_by_name || 'Equipe'}
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center gap-1.5">
                        {isOfficeStaff && (
                          <button
                            type="button"
                            onClick={() => handleToggleVisibility(doc)}
                            title={
                              doc.client_visible
                                ? 'Ocultar do cliente (tornar interno)'
                                : 'Tornar visível ao cliente'
                            }
                            aria-label={
                              doc.client_visible
                                ? `Ocultar ${doc.name} do cliente`
                                : `Tornar ${doc.name} visível ao cliente`
                            }
                            className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {doc.client_visible ? (
                              <Eye className="w-3.5 h-3.5 text-emerald-500" />
                            ) : (
                              <EyeOff className="w-3.5 h-3.5 text-amber-500" />
                            )}
                          </button>
                        )}

                        {!doc.is_folder && (
                          <>
                            <button
                              type="button"
                              onClick={() => openDocumentPreview(doc)}
                              className="px-2.5 py-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Eye className="w-3.5 h-3.5" />
                              <span>Visualizar</span>
                            </button>
                            <a
                              href={api.getDocumentDownloadUrl(doc.id)}
                              className="px-2.5 py-1.5 rounded-lg border border-emerald-600/40 bg-emerald-600/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600/20 text-xs font-semibold inline-flex items-center gap-1"
                            >
                              <Download className="w-3.5 h-3.5" />
                              <span>Baixar</span>
                            </a>
                          </>
                        )}

                        {canDelete && (
                          <button
                            type="button"
                            onClick={() => handleDeleteDocument(doc)}
                            className="p-1.5 rounded-lg text-rose-500 hover:bg-rose-500/10 cursor-pointer"
                            title="Excluir"
                            aria-label={`Excluir ${doc.name}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Right Column: Share Links & Audit Trail */}
            {!focusMode && (
              <div className="lg:col-span-4 space-y-5">
                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Link2 className="w-4 h-4 text-emerald-500" />
                    <span>Links Compartilhados Ativos</span>
                  </h3>

                  {shares.filter((s) => !s.revoked).length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Nenhum link externo ativo para este cliente.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800">
                      {shares
                        .filter((s) => !s.revoked)
                        .map((s) => (
                          <div key={s.id} className="py-3 first:pt-0 last:pb-0 space-y-2">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                                {s.folder_name || s.label}
                              </span>
                              <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 shrink-0">
                                {s.role === 'writer' ? 'Leitura+Upload' : 'Leitura'}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500">
                              {s.recipient_email || 'Qualquer portador'} · {s.access_count} acesso(s)
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => copyShareLink(s.token)}
                                  className="px-2 py-1 rounded bg-slate-100 dark:bg-slate-800 text-[11px] font-semibold text-slate-800 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
                                >
                                  {copiedToken === s.token ? (
                                    <Check className="w-3 h-3 text-emerald-500" />
                                  ) : (
                                    <Copy className="w-3 h-3" />
                                  )}
                                  <span>Copiar</span>
                                </button>
                                {onOpenPublicShare && (
                                  <button
                                    type="button"
                                    onClick={() => onOpenPublicShare(s.token)}
                                    className="px-2 py-1 rounded border border-emerald-600/40 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                  >
                                    <ExternalLink className="w-3 h-3" />
                                    <span>Abrir Sala</span>
                                  </button>
                                )}
                              </div>

                              {isOfficeStaff && (
                                <button
                                  type="button"
                                  onClick={() => handleRevokeShare(s.id)}
                                  className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                                >
                                  Revogar
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>

                <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Trilha de Auditoria do Cofre
                  </h3>
                  {auditLogs.length === 0 ? (
                    <p className="text-xs text-slate-500">Sem eventos recentes.</p>
                  ) : (
                    <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-64 overflow-y-auto">
                      {auditLogs.slice(0, 10).map((log) => (
                        <div key={log.id} className="py-2 first:pt-0 last:pb-0 text-xs">
                          <div className="font-semibold text-slate-800 dark:text-slate-200">
                            {log.action}
                          </div>
                          <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {log.actor_name} · {formatIsoDateBr(log.created_at)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB 4: LINKS COMPARTILHADOS (Office Staff Only) */}
      {activeTab === 'shares' && isOfficeStaff && (
        <SharesHubView
          clients={clients}
          selectedClientId={clientScope}
          onToast={onToast}
          onOpenPublicShare={onOpenPublicShare}
        />
      )}

      {/* Share Link Creation Modal */}
      {showShareModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Compartilhar Pasta ou Documentos"
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <form
            onSubmit={handleCreateShareLink}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-md w-full p-6 space-y-4 shadow-2xl"
          >
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Compartilhar Pasta ou Documentos
            </h3>
            <p className="text-xs text-slate-500">
              Gera um link com prazo de validade para que o destinatário visualize ou envie arquivos
              (arquivos enviados entram automaticamente na fila de triagem).
            </p>

            <div>
              <label
                htmlFor="share-recipient-email"
                className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
              >
                E-mail do Destinatário
              </label>
              <input
                id="share-recipient-email"
                type="email"
                required
                value={shareRecipientEmail}
                onChange={(e) => setShareRecipientEmail(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label
                  htmlFor="share-role"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Permissão da Sala
                </label>
                <select
                  id="share-role"
                  value={shareRole}
                  onChange={(e) => setShareRole(e.target.value as 'reader' | 'writer')}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white"
                >
                  <option value="reader">Somente Leitura</option>
                  <option value="writer">Leitura e Upload</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="share-expires-days"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Validade (dias)
                </label>
                <input
                  id="share-expires-days"
                  type="number"
                  min={1}
                  max={365}
                  value={shareExpiresDays}
                  onChange={(e) => setShareExpiresDays(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs text-slate-900 dark:text-white font-mono"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={creatingShare}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
              >
                {creatingShare ? 'Gerando...' : 'Criar Link Seguro'}
              </button>
            </div>
          </form>
        </div>
      )}
      <DocumentPreviewModal
        target={previewTarget}
        onClose={() => setPreviewTarget(null)}
      />
    </div>
  );
};
