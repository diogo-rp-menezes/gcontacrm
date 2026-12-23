import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileImage,
  FileText,
  Loader2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { formatBytes, formatIsoDateBr } from '../lib/domain';

export interface DocumentPreviewTarget {
  id: string;
  name: string;
  mime?: string;
  size?: number;
  uploadedByName?: string;
  modifiedAt?: string;
  fetchBlob: () => Promise<{ blob: Blob; contentType: string; filename: string }>;
}

interface DocumentPreviewModalProps {
  target: DocumentPreviewTarget | null;
  onClose: () => void;
}

type PreviewKind = 'pdf' | 'image' | 'text' | 'unsupported';

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.csv',
  '.xml',
  '.json',
  '.ofx',
  '.ret',
  '.rem',
  '.sped',
  '.log',
  '.md',
]);

const IMAGE_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif']);

function getExtension(filename: string): string {
  const dot = filename.lastIndexOf('.');
  return dot >= 0 ? filename.slice(dot).toLowerCase() : '';
}

function classifyPreviewKind(contentType: string, filename: string): PreviewKind {
  const ct = contentType.toLowerCase();
  const ext = getExtension(filename);

  if (ct.startsWith('image/') && ct !== 'image/svg+xml') return 'image';
  if (ct === 'application/pdf') return 'pdf';
  if (
    ct.startsWith('text/') ||
    ct === 'application/json' ||
    ct === 'application/xml' ||
    ct.endsWith('+xml') ||
    ct.endsWith('+json')
  ) {
    return 'text';
  }

  // Fallback by extension when server returned generic application/octet-stream
  if (ct === 'application/octet-stream' || !ct) {
    if (ext === '.pdf') return 'pdf';
    if (IMAGE_EXTENSIONS.has(ext)) return 'image';
    if (TEXT_EXTENSIONS.has(ext)) return 'text';
  }

  return 'unsupported';
}

export const DocumentPreviewModal: React.FC<DocumentPreviewModalProps> = ({
  target,
  onClose,
}) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [resolvedMime, setResolvedMime] = useState<string>('');
  const [resolvedFilename, setResolvedFilename] = useState<string>('');
  const [previewKind, setPreviewKind] = useState<PreviewKind>('unsupported');
  const [textContent, setTextContent] = useState<string>('');
  const [zoom, setZoom] = useState<number>(100);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!target) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [target, onClose]);

  useEffect(() => {
    if (!target) return;
    let active = true;
    let createdUrl: string | null = null;

    setLoading(true);
    setError(null);
    setBlobUrl(null);
    setTextContent('');
    setZoom(100);
    setCopied(false);

    target
      .fetchBlob()
      .then(async ({ blob, contentType, filename }) => {
        if (!active) return;
        const effectiveName = filename || target.name;
        const effectiveMime = contentType || target.mime || blob.type || 'application/octet-stream';
        const kind = classifyPreviewKind(effectiveMime, effectiveName);

        // Ensure PDF blob carries application/pdf type so browser iframe renders it natively
        const normalizedBlob =
          kind === 'pdf' && blob.type !== 'application/pdf'
            ? new Blob([blob], { type: 'application/pdf' })
            : blob;

        createdUrl = URL.createObjectURL(normalizedBlob);
        setBlobUrl(createdUrl);
        setResolvedMime(effectiveMime);
        setResolvedFilename(effectiveName);
        setPreviewKind(kind);

        if (kind === 'text') {
          const rawText = await normalizedBlob.text();
          if (!active) return;
          if (effectiveMime.includes('json') || getExtension(effectiveName) === '.json') {
            try {
              setTextContent(JSON.stringify(JSON.parse(rawText), null, 2));
            } catch {
              setTextContent(rawText);
            }
          } else {
            setTextContent(rawText);
          }
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Não foi possível carregar o arquivo.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [target]);

  if (!target) return null;

  const handleDownloadFromBlob = () => {
    if (!blobUrl) return;
    const a = document.createElement('a');
    a.href = blobUrl;
    a.download = resolvedFilename || target.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleCopyText = async () => {
    if (!textContent) return;
    try {
      await navigator.clipboard.writeText(textContent);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div
      className="fixed inset-0 z-[90] bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Visualização rápida: ${target.name}`}
    >
      <div
        className="w-full max-w-5xl h-[88vh] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 bg-slate-50/80 dark:bg-slate-950/60">
          <div className="min-w-0 flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-600 dark:text-emerald-400 shrink-0">
              {previewKind === 'image' ? (
                <FileImage className="w-4 h-4" />
              ) : previewKind === 'text' ? (
                <FileCode2 className="w-4 h-4" />
              ) : (
                <FileText className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white truncate">
                {target.name}
              </h3>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                {typeof target.size === 'number' && (
                  <span className="font-mono tabular-nums">{formatBytes(target.size)}</span>
                )}
                {resolvedMime && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{resolvedMime}</span>
                  </>
                )}
                {target.uploadedByName && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{target.uploadedByName}</span>
                  </>
                )}
                {target.modifiedAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span>{formatIsoDateBr(target.modifiedAt)}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {previewKind === 'image' && blobUrl && (
              <div className="hidden sm:flex items-center gap-1 mr-1 px-1.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(50, z - 25))}
                  title="Diminuir zoom"
                  className="p-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <span className="text-[11px] font-mono tabular-nums px-1 text-slate-700 dark:text-slate-200">
                  {zoom}%
                </span>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(250, z + 25))}
                  title="Aumentar zoom"
                  className="p-1 text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white cursor-pointer"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {previewKind === 'text' && textContent && (
              <button
                type="button"
                onClick={() => void handleCopyText()}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-500" />
                    <span>Copiado</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">Copiar</span>
                  </>
                )}
              </button>
            )}

            {blobUrl && (previewKind === 'pdf' || previewKind === 'image') && (
              <a
                href={blobUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Nova aba</span>
              </a>
            )}

            {blobUrl && (
              <button
                type="button"
                onClick={handleDownloadFromBlob}
                className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar visualização"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Preview Body */}
        <div className="flex-1 min-h-0 bg-slate-100 dark:bg-slate-950 overflow-auto flex items-center justify-center relative">
          {loading && (
            <div className="flex flex-col items-center gap-2.5 text-slate-500 dark:text-slate-400">
              <Loader2 className="w-7 h-7 animate-spin text-emerald-500" />
              <span className="text-xs font-medium">Carregando visualização segura...</span>
            </div>
          )}

          {!loading && error && (
            <div className="max-w-md p-6 rounded-xl bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-800 text-center space-y-2">
              <AlertTriangle className="w-7 h-7 text-rose-500 mx-auto" />
              <p className="text-sm font-semibold text-slate-900 dark:text-white">
                Falha ao carregar o arquivo
              </p>
              <p className="text-xs text-slate-500 dark:text-slate-400">{error}</p>
            </div>
          )}

          {!loading && !error && blobUrl && previewKind === 'pdf' && (
            <iframe
              src={blobUrl}
              title={target.name}
              className="w-full h-full border-0 bg-white"
            />
          )}

          {!loading && !error && blobUrl && previewKind === 'image' && (
            <div className="w-full h-full overflow-auto flex items-center justify-center p-6">
              <img
                src={blobUrl}
                alt={target.name}
                style={{ width: `${zoom}%`, maxWidth: 'none' }}
                className="max-h-none rounded-lg shadow-lg transition-all duration-150 bg-white dark:bg-slate-900"
              />
            </div>
          )}

          {!loading && !error && previewKind === 'text' && (
            <div className="w-full h-full overflow-auto p-4 sm:p-6">
              <pre className="w-full min-h-full p-4 sm:p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words leading-relaxed">
                {textContent || '(Arquivo vazio)'}
              </pre>
            </div>
          )}

          {!loading && !error && previewKind === 'unsupported' && (
            <div className="max-w-md p-6 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-center space-y-3">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-slate-900 dark:text-white">
                  Visualização inline indisponível para este formato
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Arquivos <span className="font-mono">{getExtension(target.name) || resolvedMime}</span> precisam ser abertos em aplicativo local.
                </p>
              </div>
              {blobUrl && (
                <button
                  type="button"
                  onClick={handleDownloadFromBlob}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Baixar {target.name}</span>
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
