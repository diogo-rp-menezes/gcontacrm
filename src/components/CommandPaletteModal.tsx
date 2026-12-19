import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Calendar,
  Command,
  FolderOpen,
  Inbox,
  Keyboard,
  LayoutDashboard,
  Search,
  Server,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatDocument } from '../lib/domain';
import {
  REQUEST_STATUS_LABELS,
  type Client,
  type ServiceRequest,
} from '../types/crm';

interface CommandPaletteModalProps {
  isOpen: boolean;
  isClientUser: boolean;
  clients: Client[];
  onClose: () => void;
  onSelectRequest: (requestId: string) => void;
  onSelectClient: (clientId: string) => void;
  onNavigate: (view: string) => void;
}

interface PaletteItem {
  id: string;
  kind: 'request' | 'client' | 'nav';
  title: string;
  subtitle: string;
  badge?: string;
  badgeTone?: string;
  shortcut?: string;
  action: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  isClientUser,
  clients,
  onClose,
  onSelectRequest,
  onSelectClient,
  onNavigate,
}) => {
  const [query, setQuery] = useState('');
  const [requests, setRequests] = useState<ServiceRequest[]>([]);
  const [loadingRequests, setLoadingRequests] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) {
      setQuery('');
      setActiveIndex(0);
      return;
    }

    setLoadingRequests(true);
    api
      .getRequests()
      .then((list) => setRequests(list || []))
      .catch(() => {})
      .finally(() => setLoadingRequests(false));

    const timer = window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
    return () => window.clearTimeout(timer);
  }, [isOpen]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const list: PaletteItem[] = [];

    // 1. Matching Service Requests
    const matchedRequests = requests
      .filter((r) => {
        if (!q) return true;
        return (
          r.protocol.toLowerCase().includes(q) ||
          (r.request_type_name || '').toLowerCase().includes(q) ||
          (r.client_name || '').toLowerCase().includes(q) ||
          (r.department_name || '').toLowerCase().includes(q) ||
          (r.assignee_name || '').toLowerCase().includes(q)
        );
      })
      .slice(0, q ? 8 : 5);

    for (const req of matchedRequests) {
      list.push({
        id: `req:${req.id}`,
        kind: 'request',
        title: `#${req.protocol} — ${req.request_type_name || 'Solicitação'}`,
        subtitle: `${req.client_name} • ${req.department_name}${
          req.assignee_name ? ` • Resp.: ${req.assignee_name}` : ''
        }`,
        badge: REQUEST_STATUS_LABELS[req.status],
        badgeTone:
          req.sla_status === 'late'
            ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
            : req.sla_status === 'at_risk'
              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
              : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300',
        action: () => {
          onSelectRequest(req.id);
          onClose();
        },
      });
    }

    // 2. Matching Clients (internal users)
    if (!isClientUser) {
      const matchedClients = clients
        .filter((c) => {
          if (!q) return true;
          const docFormatted = formatDocument(c.document).toLowerCase();
          return (
            c.legal_name.toLowerCase().includes(q) ||
            (c.trade_name || '').toLowerCase().includes(q) ||
            c.document.toLowerCase().includes(q) ||
            docFormatted.includes(q) ||
            c.email.toLowerCase().includes(q)
          );
        })
        .slice(0, q ? 8 : 5);

      for (const cl of matchedClients) {
        list.push({
          id: `client:${cl.id}`,
          kind: 'client',
          title: cl.trade_name || cl.legal_name,
          subtitle: `${cl.legal_name} • ${cl.document_type}: ${formatDocument(cl.document)}`,
          badge: cl.tax_regime,
          badgeTone: 'bg-slate-500/15 text-slate-700 dark:text-slate-300',
          action: () => {
            onSelectClient(cl.id);
            onClose();
          },
        });
      }
    }

    // 3. Quick Navigation Shortcuts
    const navShortcuts: PaletteItem[] = [
      {
        id: 'nav:dash',
        kind: 'nav',
        title: 'Ir para Painel Operacional',
        subtitle: 'Indicadores de SLA, prazos e gráficos comparativos',
        shortcut: 'Alt+D',
        action: () => {
          onNavigate('dash');
          onClose();
        },
      },
      {
        id: 'nav:reqs',
        kind: 'nav',
        title: 'Ir para Solicitações e Atendimento',
        subtitle: 'Fila de protocolos, mensagens em tempo real e relatório PDF',
        shortcut: 'Alt+S',
        action: () => {
          onNavigate('reqs');
          onClose();
        },
      },
      ...(!isClientUser
        ? [
            {
              id: 'nav:clients',
              kind: 'nav' as const,
              title: 'Ir para Carteira de Clientes',
              subtitle: 'Cadastro de empresas, sócios, regimes e permissões',
              shortcut: 'Alt+C',
              action: () => {
                onNavigate('clients');
                onClose();
              },
            },
          ]
        : []),
      {
        id: 'nav:docs',
        kind: 'nav',
        title: 'Ir para Cofre de Documentos',
        subtitle: 'Pastas por cliente, uploads e links de compartilhamento',
        shortcut: 'Alt+O',
        action: () => {
          onNavigate('docs');
          onClose();
        },
      },
      {
        id: 'nav:cal',
        kind: 'nav',
        title: 'Ir para Agenda Fiscal',
        subtitle: 'Obrigações mensais, tarefas fiscais e lembretes',
        shortcut: 'Alt+A',
        action: () => {
          onNavigate('cal');
          onClose();
        },
      },
      ...(!isClientUser
        ? [
            {
              id: 'nav:hub',
              kind: 'nav' as const,
              title: 'Ir para Comunicação, Agenda e Configurações',
              subtitle: 'Caixa de saída de e-mails, tema automático e ajustes do sistema',
              shortcut: 'Alt+G',
              action: () => {
                onNavigate('native-hub');
                onClose();
              },
            },
          ]
        : []),
    ];

    const matchedNav = navShortcuts.filter((n) => {
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) || n.subtitle.toLowerCase().includes(q)
      );
    });

    return [...list, ...matchedNav];
  }, [query, requests, clients, isClientUser, onSelectRequest, onSelectClient, onNavigate, onClose]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query, items.length]);

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (items.length > 0 ? (prev + 1) % items.length : 0));
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        items.length > 0 ? (prev - 1 + items.length) % items.length : 0,
      );
      return;
    }
    if (e.key === 'Enter' && items[activeIndex]) {
      e.preventDefault();
      items[activeIndex].action();
    }
  };

  const renderIcon = (item: PaletteItem) => {
    if (item.kind === 'request') return <Inbox className="w-4 h-4 text-emerald-500 shrink-0" />;
    if (item.kind === 'client') return <Building2 className="w-4 h-4 text-amber-500 shrink-0" />;
    if (item.id === 'nav:dash') return <LayoutDashboard className="w-4 h-4 text-sky-500 shrink-0" />;
    if (item.id === 'nav:clients') return <Users className="w-4 h-4 text-sky-500 shrink-0" />;
    if (item.id === 'nav:docs') return <FolderOpen className="w-4 h-4 text-sky-500 shrink-0" />;
    if (item.id === 'nav:cal') return <Calendar className="w-4 h-4 text-sky-500 shrink-0" />;
    if (item.id === 'nav:hub') return <Server className="w-4 h-4 text-sky-500 shrink-0" />;
    return <Inbox className="w-4 h-4 text-sky-500 shrink-0" />;
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-sm flex items-start justify-center pt-[10vh] p-4"
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Busca rápida global"
        onKeyDown={handleKeyDown}
        className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
      >
        {/* Search Header */}
        <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-3">
          <Search className="w-4 h-4 text-emerald-500 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={
              isClientUser
                ? 'Buscar solicitações por protocolo, assunto ou navegar...'
                : 'Buscar solicitações, clientes (nome, CNPJ/CPF), protocolos ou telas...'
            }
            className="flex-1 bg-transparent text-sm text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none"
          />
          {loadingRequests && (
            <span className="text-[11px] text-slate-400 shrink-0">Atualizando...</span>
          )}
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[58vh] overflow-y-auto p-2 space-y-1">
          {items.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-500">
              Nenhum resultado encontrado para "{query}".
            </div>
          ) : (
            items.map((item, idx) => {
              const isSelected = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  onMouseEnter={() => setActiveIndex(idx)}
                  onClick={item.action}
                  className={`w-full px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-emerald-500/12 dark:bg-emerald-500/15 border border-emerald-500/30'
                      : 'border border-transparent hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    {renderIcon(item)}
                    <div className="min-w-0">
                      <div className="text-xs sm:text-sm font-semibold text-slate-900 dark:text-white truncate">
                        {item.title}
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {item.subtitle}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {item.badge && (
                      <span
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                          item.badgeTone || 'bg-slate-200 dark:bg-slate-800 text-slate-600'
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                    {item.shortcut && (
                      <kbd className="px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-[10px] font-semibold text-slate-600 dark:text-slate-300">
                        {item.shortcut}
                      </kbd>
                    )}
                    {isSelected && <ArrowRight className="w-3.5 h-3.5 text-emerald-500" />}
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer with Productivity Shortcuts Legend */}
        <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
          <div className="flex flex-wrap items-center gap-3">
            <span className="flex items-center gap-1">
              <Keyboard className="w-3.5 h-3.5 text-emerald-500" />
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">
                ↑↓
              </kbd>{' '}
              Navegar
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">
                Enter
              </kbd>{' '}
              Abrir
            </span>
            <span>
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">
                Esc
              </kbd>{' '}
              Fechar
            </span>
          </div>

          <div className="flex items-center gap-2">
            <span className="flex items-center gap-1">
              <Command className="w-3 h-3" />
              <kbd className="px-1.5 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 font-mono text-[10px]">
                Alt+F
              </kbd>{' '}
              Modo Foco
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
