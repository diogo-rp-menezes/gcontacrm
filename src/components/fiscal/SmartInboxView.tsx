import React, { useCallback, useEffect, useState } from 'react';
import { Inbox, RefreshCw } from 'lucide-react';
import type { Client, DocumentModel, SmartInboxItem } from '../../types/crm';
import { api } from '../../lib/api';
import { SmartInboxPanel } from './SmartInboxPanel';

interface SmartInboxViewProps {
  clients: Client[];
  onToast?: (msg: string) => void;
}

export const SmartInboxView: React.FC<SmartInboxViewProps> = ({
  clients: propClients,
  onToast,
}) => {
  const [items, setItems] = useState<SmartInboxItem[]>([]);
  const [models, setModels] = useState<DocumentModel[]>([]);
  const [clients, setClients] = useState<Client[]>(propClients);
  const [loading, setLoading] = useState(true);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [inboxList, modelsList, clientsRes] = await Promise.all([
        api.listSmartInbox(),
        api.listDocumentModels(),
        propClients.length > 0 ? Promise.resolve({ data: propClients }) : api.listClients(),
      ]);
      setItems(inboxList);
      setModels(modelsList);
      setClients(clientsRes.data || propClients);
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Erro ao carregar Caixa de Entrada.',
      });
    } finally {
      setLoading(false);
    }
  }, [propClients]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
            <Inbox className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-white leading-tight">
              Caixa de Entrada Inteligente
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Suba guias e relatórios em lote para classificação automática, baixa na Agenda Fiscal e envio ao Cofre do Cliente.
            </p>
          </div>
        </div>

        <button
          type="button"
          disabled={loading}
          onClick={() => void loadData()}
          className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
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

      <SmartInboxPanel
        items={items}
        models={models}
        clients={clients}
        onRefresh={loadData}
        onNotify={(type, message) => {
          setFeedback({ type, message });
          onToast?.(message);
        }}
      />
    </div>
  );
};
