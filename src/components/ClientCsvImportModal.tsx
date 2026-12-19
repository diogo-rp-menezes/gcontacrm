import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Upload,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildClientCsvTemplate } from '../lib/clientOnboarding';
import { formatDocument } from '../lib/domain';
import {
  TAX_REGIME_LABELS,
  type CsvImportPreviewResponse,
  type CsvImportResult,
} from '../types/crm';

interface ClientCsvImportModalProps {
  onClose: () => void;
  onImported: () => Promise<void>;
  onToast: (msg: string) => void;
}

export const ClientCsvImportModal: React.FC<ClientCsvImportModalProps> = ({
  onClose,
  onImported,
  onToast,
}) => {
  const [csvText, setCsvText] = useState('');
  const [filename, setFilename] = useState('importacao-clientes.csv');
  const [generateOnboarding, setGenerateOnboarding] = useState(true);
  const [syncObligations, setSyncObligations] = useState(true);

  const [preview, setPreview] = useState<CsvImportPreviewResponse | null>(null);
  const [result, setResult] = useState<CsvImportResult | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleDownloadTemplate = () => {
    const content = buildClientCsvTemplate();
    const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'modelo-importacao-clientes-contacrm.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onToast('Modelo CSV baixado.');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 512_000) {
      setError('O arquivo CSV deve ter no máximo 512 KB.');
      return;
    }
    setFilename(file.name);
    setError(null);
    setPreview(null);
    setResult(null);
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      setCsvText(text);
    };
    reader.readAsText(file, 'UTF-8');
    e.target.value = '';
  };

  const handlePreview = async () => {
    if (!csvText.trim()) {
      setError('Envie um arquivo CSV ou cole os dados na área abaixo.');
      return;
    }
    setLoadingPreview(true);
    setError(null);
    setResult(null);
    try {
      const res = await api.previewClientCsvImport(csvText);
      if (res.summary.total_rows === 0) {
        setError(
          'Nenhuma linha de dados encontrada. Inclua o cabeçalho e ao menos 1 cliente.',
        );
        setPreview(null);
      } else {
        setPreview(res);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao validar CSV.');
    } finally {
      setLoadingPreview(false);
    }
  };

  const handleConfirmImport = async () => {
    if (!preview || preview.summary.valid_count === 0) return;
    setImporting(true);
    setError(null);
    try {
      const res = await api.importClientsCsv({
        csv_text: csvText,
        filename,
        generate_onboarding: generateOnboarding,
        sync_obligations: syncObligations,
      });
      setResult(res);
      await onImported();
      onToast(`${res.created_count} cliente(s) importado(s) com sucesso.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao importar CSV.');
    } finally {
      setImporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[1px]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Importar clientes via CSV"
    >
      <div
        className="w-full max-w-3xl max-h-[90vh] flex flex-col rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 bg-slate-50/70 dark:bg-slate-950/40">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileSpreadsheet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              Importar Clientes em Lote (CSV)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Valide CPF/CNPJ, evite duplicidades e gere automaticamente acesso ao portal, obrigações e checklist.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar importação"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-4">
          {error && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {result ? (
            <div className="space-y-4">
              <div className="p-5 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-center space-y-2">
                <CheckCircle2 className="w-9 h-9 text-emerald-600 dark:text-emerald-400 mx-auto" />
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Importação concluída
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
                  {result.created_count} criado(s) · {result.skipped_count}{' '}
                  duplicado(s) ignorado(s) · {result.error_count} erro(s)
                </p>
              </div>

              {result.created_clients.length > 0 && (
                <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
                  <div className="px-4 py-2 bg-slate-50 dark:bg-slate-950/60 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    Clientes criados neste lote
                  </div>
                  <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-56 overflow-y-auto">
                    {result.created_clients.map((c) => (
                      <div
                        key={c.id}
                        className="px-4 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {c.legal_name}
                        </span>
                        <div className="flex items-center gap-3 shrink-0 text-slate-500 dark:text-slate-400">
                          <span className="font-mono tabular-nums">
                            {formatDocument(c.document)}
                          </span>
                          <span>{TAX_REGIME_LABELS[c.tax_regime]}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="flex justify-end">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
                >
                  Concluir e voltar
                </button>
              </div>
            </div>
          ) : (
            <>
              {/* Step 1: Upload / Paste */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="px-3.5 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-slate-800 dark:hover:bg-slate-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                    <Upload className="w-3.5 h-3.5" />
                    Selecionar arquivo CSV
                    <input
                      type="file"
                      accept=".csv,text/csv"
                      className="hidden"
                      onChange={handleFileChange}
                    />
                  </label>
                  <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                    {filename}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={handleDownloadTemplate}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  Baixar modelo CSV
                </button>
              </div>

              <div>
                <label
                  htmlFor="csv-import-textarea"
                  className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1"
                >
                  Conteúdo CSV (separado por ponto e vírgula ou vírgula)
                </label>
                <textarea
                  id="csv-import-textarea"
                  rows={5}
                  value={csvText}
                  onChange={(e) => {
                    setCsvText(e.target.value);
                    setPreview(null);
                  }}
                  placeholder={`documento;razao_social;nome_fantasia;regime_tributario;email;telefone;cidade;uf\n11.222.333/0001-81;Alfa Ltda;Alfa;SIMPLES;contato@alfa.com;(41) 3333-4444;Curitiba;PR`}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-xs font-mono text-slate-900 dark:text-white"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-700 dark:text-slate-300">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={generateOnboarding}
                      onChange={(e) => setGenerateOnboarding(e.target.checked)}
                    />
                    Gerar checklist de onboarding
                  </label>
                  <label className="inline-flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={syncObligations}
                      onChange={(e) => setSyncObligations(e.target.checked)}
                    />
                    Gerar obrigações fiscais do mês
                  </label>
                </div>

                <button
                  type="button"
                  disabled={loadingPreview || !csvText.trim()}
                  onClick={handlePreview}
                  className="px-3.5 py-2 rounded-lg border border-emerald-500/50 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {loadingPreview ? 'Validando...' : 'Pré-visualizar validação'}
                </button>
              </div>

              {/* Preview Table */}
              {preview && (
                <div className="space-y-3 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-3 text-xs font-mono tabular-nums">
                    <span className="px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                      Total: {preview.summary.total_rows}
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold">
                      Válidos: {preview.summary.valid_count}
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-amber-500/10 text-amber-700 dark:text-amber-300 font-semibold">
                      Duplicados: {preview.summary.duplicate_count}
                    </span>
                    <span className="px-2.5 py-1 rounded-md bg-rose-500/10 text-rose-700 dark:text-rose-300 font-semibold">
                      Erros: {preview.summary.error_count}
                    </span>
                  </div>

                  <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-x-auto max-h-64">
                    <table className="w-full text-xs">
                      <thead className="bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500">
                        <tr>
                          <th className="px-3 py-2 text-left">Linha</th>
                          <th className="px-3 py-2 text-left">Cliente</th>
                          <th className="px-3 py-2 text-left">Documento</th>
                          <th className="px-3 py-2 text-left">Regime</th>
                          <th className="px-3 py-2 text-left">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {preview.rows.map((r) => (
                          <tr key={`${r.row_number}-${r.document}`}>
                            <td className="px-3 py-2 font-mono text-slate-400">
                              #{r.row_number}
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                {r.legal_name || '—'}
                              </div>
                              <div className="text-[11px] text-slate-500">
                                {r.email || 'Sem e-mail'}
                              </div>
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums text-slate-600 dark:text-slate-300">
                              {r.document || '—'}
                            </td>
                            <td className="px-3 py-2 text-slate-600 dark:text-slate-300">
                              {TAX_REGIME_LABELS[r.tax_regime] || r.tax_regime}
                            </td>
                            <td className="px-3 py-2">
                              <span
                                className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-semibold ${
                                  r.status === 'VALID'
                                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                                    : r.status === 'DUPLICATE'
                                      ? 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/30'
                                      : 'bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/30'
                                }`}
                              >
                                {r.status === 'VALID'
                                  ? 'Válido'
                                  : r.status === 'DUPLICATE'
                                    ? 'Duplicado'
                                    : 'Erro'}
                              </span>
                              {r.errors.length > 0 && (
                                <div
                                  className={`text-[11px] mt-0.5 ${
                                    r.status === 'DUPLICATE'
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-rose-600 dark:text-rose-400'
                                  }`}
                                >
                                  {r.errors.join(' ')}
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={
                    importing || !preview || preview.summary.valid_count === 0
                  }
                  onClick={handleConfirmImport}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                >
                  {importing
                    ? 'Importando...'
                    : `Importar ${preview?.summary.valid_count ?? 0} cliente(s)`}
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
