import React, { useCallback, useEffect, useState } from 'react';
import { Clock, FileCode2, Pencil, Plus, Settings2, Trash2 } from 'lucide-react';
import type {
  Client,
  Department,
  DocumentModel,
  ObligationTemplate,
  UserProfile,
} from '../../types/crm';
import { api } from '../../lib/api';
import { DocumentModelsPanel } from './DocumentModelsPanel';
import { ObligationRuleModal } from './ObligationRuleModal';

interface FiscalRulesSettingsViewProps {
  currentUser: UserProfile;
  clients: Client[];
  departments: Department[];
  onToast?: (msg: string) => void;
}

export const FiscalRulesSettingsView: React.FC<FiscalRulesSettingsViewProps> = ({
  currentUser,
  clients: propClients,
  departments: propDepartments,
  onToast,
}) => {
  const [activeTab, setActiveTab] = useState<'rules' | 'models'>('rules');
  const [templates, setTemplates] = useState<ObligationTemplate[]>([]);
  const [models, setModels] = useState<DocumentModel[]>([]);
  const [clients, setClients] = useState<Client[]>(propClients);
  const [departments, setDepartments] = useState<Department[]>(propDepartments);
  const [loading, setLoading] = useState(true);
  const [showRuleModal, setShowRuleModal] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<ObligationTemplate | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const canDelete = currentUser.role === 'admin' || currentUser.is_manager;

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [tplList, modelList, clRes, deptList] = await Promise.all([
        api.listObligationTemplates(),
        api.listDocumentModels(),
        propClients.length > 0 ? Promise.resolve({ data: propClients }) : api.listClients(),
        propDepartments.length > 0 ? Promise.resolve(propDepartments) : api.listDepartments(),
      ]);
      setTemplates(tplList);
      setModels(modelList);
      setClients(clRes.data || propClients);
      setDepartments(deptList || propDepartments);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao carregar configurações fiscais.',
      });
    } finally {
      setLoading(false);
    }
  }, [propClients, propDepartments]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleDeleteTemplate = async (tpl: ObligationTemplate) => {
    if (!window.confirm(`Excluir a regra ${tpl.code} (${tpl.name})?`)) return;
    try {
      await api.deleteObligationTemplate(tpl.id);
      const msg = `Regra ${tpl.code} excluída.`;
      setFeedback({ type: 'success', message: msg });
      onToast?.(msg);
      await loadData();
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao excluir regra.',
      });
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <Settings2 className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white leading-tight">
              Regras Fiscais & Modelos
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Configure o motor de obrigações recorrentes (Interno × Cliente) e os modelos de leitura automática de PDFs.
            </p>
          </div>
        </div>

        {activeTab === 'rules' && (
          <button
            type="button"
            onClick={() => {
              setEditingTemplate(null);
              setShowRuleModal(true);
            }}
            className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Nova Regra Recorrente</span>
          </button>
        )}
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

      {/* 2 Clean Configuration Tabs */}
      <div
        role="tablist"
        aria-label="Configurações Fiscais"
        className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-5 text-xs font-semibold"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'rules'}
          onClick={() => setActiveTab('rules')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            activeTab === 'rules'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <Clock className="w-4 h-4" />
          <span>Regras de Obrigações ({templates.length})</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'models'}
          onClick={() => setActiveTab('models')}
          className={`pb-3 border-b-2 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer ${
            activeTab === 'models'
              ? 'border-emerald-600 text-emerald-700 dark:text-emerald-400'
              : 'border-transparent text-slate-500 hover:text-slate-900 dark:hover:text-slate-200'
          }`}
        >
          <FileCode2 className="w-4 h-4" />
          <span>Modelos de Documentos ({models.length})</span>
        </button>
      </div>

      {loading ? (
        <div className="p-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
          Carregando configurações...
        </div>
      ) : activeTab === 'rules' ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl divide-y divide-slate-200 dark:divide-slate-800">
          {templates.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">
              Nenhuma regra de obrigação cadastrada ainda.
            </div>
          ) : (
            templates.map((tpl) => (
              <div key={tpl.id} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono font-bold text-amber-600 dark:text-amber-400">
                      {tpl.code}
                    </span>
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

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingTemplate(tpl);
                      setShowRuleModal(true);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    Editar
                  </button>
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => void handleDeleteTemplate(tpl)}
                      className="p-1.5 rounded-lg border border-rose-500/30 text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 cursor-pointer"
                      title="Excluir regra"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))
          )}
        </div>
      ) : (
        <DocumentModelsPanel
          models={models}
          templates={templates}
          departments={departments}
          canDelete={canDelete}
          onRefresh={loadData}
          onNotify={(type, message) => {
            setFeedback({ type, message });
            onToast?.(message);
          }}
        />
      )}

      {showRuleModal && (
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
            void loadData();
          }}
        />
      )}
    </div>
  );
};
