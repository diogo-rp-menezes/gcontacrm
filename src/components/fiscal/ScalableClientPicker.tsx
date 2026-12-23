import React, { useMemo, useState } from 'react';
import { Check, Search, Users, X } from 'lucide-react';
import type { Client, TaxRegime } from '../../types/crm';

interface ScalableClientPickerProps {
  clients: Client[];
  selectedIds: string[];
  onChange: (nextIds: string[]) => void;
  label?: string;
}

const REGIME_OPTIONS: Array<{ value: 'ALL' | TaxRegime; label: string }> = [
  { value: 'ALL', label: 'Todos regimes' },
  { value: 'SIMPLES', label: 'Simples' },
  { value: 'PRESUMIDO', label: 'Presumido' },
  { value: 'REAL', label: 'Lucro Real' },
  { value: 'MEI', label: 'MEI' },
];

export const ScalableClientPicker: React.FC<ScalableClientPickerProps> = ({
  clients,
  selectedIds,
  onChange,
  label = 'Quais clientes recebem esta rotina?',
}) => {
  const [query, setQuery] = useState('');
  const [regimeFilter, setRegimeFilter] = useState<'ALL' | TaxRegime>('ALL');
  const [showAllChips, setShowAllChips] = useState(false);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const activeClients = useMemo(
    () => clients.filter((c) => c.status !== 'inactive'),
    [clients],
  );

  const filteredClients = useMemo(() => {
    const q = query.trim().toLowerCase();
    return activeClients.filter((c) => {
      if (regimeFilter !== 'ALL' && c.tax_regime !== regimeFilter) return false;
      if (!q) return true;
      const name = (c.trade_name || c.legal_name || '').toLowerCase();
      const legal = (c.legal_name || '').toLowerCase();
      const doc = (c.document || '').toLowerCase();
      return name.includes(q) || legal.includes(q) || doc.includes(q);
    });
  }, [activeClients, query, regimeFilter]);

  const selectedClients = useMemo(
    () => activeClients.filter((c) => selectedSet.has(c.id)),
    [activeClients, selectedSet],
  );

  const toggleClient = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    onChange(Array.from(next));
  };

  const selectFiltered = () => {
    const next = new Set(selectedIds);
    for (const c of filteredClients) next.add(c.id);
    onChange(Array.from(next));
  };

  const clearSelection = () => {
    onChange([]);
  };

  const visibleChips = showAllChips ? selectedClients : selectedClients.slice(0, 6);

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-200 dark:border-slate-700/80 bg-slate-50/70 dark:bg-slate-900/50 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200">
          <Users className="w-3.5 h-3.5 text-amber-500" />
          <span>{label}</span>
          <span className="px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300 font-mono text-[10px]">
            {selectedIds.length} selecionado(s)
          </span>
        </div>
        <div className="flex items-center gap-2 text-[11px]">
          <button
            type="button"
            onClick={selectFiltered}
            disabled={filteredClients.length === 0}
            className="text-emerald-600 dark:text-emerald-400 hover:underline font-semibold disabled:opacity-40 cursor-pointer"
          >
            + Marcar filtrados ({filteredClients.length})
          </button>
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={clearSelection}
              className="text-slate-500 hover:text-rose-500 font-medium cursor-pointer"
            >
              Limpar
            </button>
          )}
        </div>
      </div>

      {/* Search + Regime quick filter */}
      <div className="flex flex-col sm:flex-row gap-2">
        <div className="relative flex-1">
          <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar cliente por nome, razão social ou CNPJ/CPF..."
            className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:border-amber-500"
          />
        </div>
        <select
          value={regimeFilter}
          onChange={(e) => setRegimeFilter(e.target.value as 'ALL' | TaxRegime)}
          className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-800 dark:text-slate-200 focus:outline-none focus:border-amber-500"
        >
          {REGIME_OPTIONS.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
      </div>

      {/* Scrollable Fixed-Height List (supports 1,000+ clients cleanly) */}
      <div className="max-h-44 overflow-y-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 divide-y divide-slate-100 dark:divide-slate-800/80">
        {filteredClients.length === 0 ? (
          <div className="py-5 text-center text-xs text-slate-400">
            Nenhum cliente encontrado para o filtro atual.
          </div>
        ) : (
          filteredClients.map((client) => {
            const checked = selectedSet.has(client.id);
            return (
              <button
                key={client.id}
                type="button"
                onClick={() => toggleClient(client.id)}
                className={`w-full px-3 py-2 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer ${
                  checked
                    ? 'bg-emerald-500/10 dark:bg-emerald-500/15'
                    : 'hover:bg-slate-50 dark:hover:bg-slate-900'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                      checked
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-transparent'
                    }`}
                  >
                    {checked && <Check className="w-3 h-3" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 truncate">
                      {client.trade_name || client.legal_name}
                    </div>
                    <div className="text-[10px] text-slate-500 font-mono truncate">
                      {client.document}
                    </div>
                  </div>
                </div>
                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-[10px] font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                  {client.tax_regime}
                </span>
              </button>
            );
          })
        )}
      </div>

      {/* Collapsible selected chips */}
      {selectedClients.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          {visibleChips.map((c) => (
            <span
              key={c.id}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium"
            >
              <span className="truncate max-w-[140px]">{c.trade_name || c.legal_name}</span>
              <button
                type="button"
                onClick={() => toggleClient(c.id)}
                className="hover:text-rose-500 cursor-pointer"
                aria-label={`Remover ${c.trade_name || c.legal_name}`}
              >
                <X className="w-3 h-3" />
              </button>
            </span>
          ))}
          {selectedClients.length > 6 && (
            <button
              type="button"
              onClick={() => setShowAllChips((v) => !v)}
              className="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-[11px] font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              {showAllChips ? 'Recolher' : `+${selectedClients.length - 6} mais`}
            </button>
          )}
        </div>
      )}
    </div>
  );
};
