import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ClipboardList,
  Download,
  FileText,
  KeyRound,
  Lock,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatBytes, formatIsoDateBr } from '../lib/domain';
import type { DocumentItem, NativeFormQuestion, PublicSharePayload } from '../types/crm';

/* ============================================================================
 * 1. PUBLIC DOCUMENT SHARE ROOM (/s/:token)
 * ============================================================================ */

interface PublicShareRoomProps {
  token: string;
  onExitPublic: () => void;
}

export const PublicShareRoomView: React.FC<PublicShareRoomProps> = ({ token, onExitPublic }) => {
  const [room, setRoom] = useState<PublicSharePayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null);

  const [passcodeInput, setPasscodeInput] = useState('');
  const [verifiedPasscode, setVerifiedPasscode] = useState<string | undefined>(undefined);
  const [pinError, setPinError] = useState<string | null>(null);
  const [verifyingPin, setVerifyingPin] = useState(false);

  const loadRoom = async (code?: string) => {
    setLoading(true);
    setError(null);
    setPinError(null);
    try {
      const data = await api.getPublicShare(token, code);
      setRoom(data);
      if (data.requires_passcode) {
        setVerifiedPasscode(undefined);
      } else if (code) {
        setVerifiedPasscode(code);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Link de compartilhamento inválido ou expirado.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    setPasscodeInput('');
    setVerifiedPasscode(undefined);
    setPinError(null);
    loadRoom();
  }, [token]);

  const handleUnlock = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = passcodeInput.trim();
    if (!code) {
      setPinError('Digite o código de acesso fornecido pelo escritório.');
      return;
    }
    setVerifyingPin(true);
    setPinError(null);
    try {
      const data = await api.getPublicShare(token, code);
      setRoom(data);
      setVerifiedPasscode(code);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Código de acesso incorreto.';
      if (/expirad|revogad|limite/i.test(msg)) {
        setError(msg);
      } else {
        setPinError(msg);
      }
    } finally {
      setVerifyingPin(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    setUploadSuccess(null);
    try {
      await api.uploadPublicShareFile(token, file, verifiedPasscode);
      setUploadSuccess(`Arquivo "${file.name}" enviado com sucesso ao cofre!`);
      await loadRoom(verifiedPasscode);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha ao enviar arquivo');
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 lg:p-12">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
            <ShieldCheck className="w-4 h-4" />
            Cofre de Documentos • Acesso Compartilhado
          </div>
          <button
            type="button"
            onClick={onExitPublic}
            className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Ir para o Portal ContaCRM
          </button>
        </div>

        {loading ? (
          <div className="p-12 rounded-xl bg-slate-900 border border-slate-800 text-center text-sm text-slate-400">
            Carregando documentos compartilhados...
          </div>
        ) : error || !room ? (
          <div className="p-8 rounded-xl bg-slate-900 border border-rose-500/40 text-center space-y-3">
            <Lock className="w-8 h-8 text-rose-400 mx-auto" />
            <h2 className="text-lg font-bold text-white">Acesso Indisponível</h2>
            <p className="text-sm text-slate-400">{error}</p>
          </div>
        ) : room.requires_passcode ? (
          <div className="max-w-md mx-auto bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl p-6 sm:p-8 space-y-5">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-full bg-indigo-500/15 border border-indigo-500/30 flex items-center justify-center mx-auto">
                <KeyRound className="w-5 h-5 text-indigo-300" />
              </div>
              <div className="text-xs text-slate-400">
                Cliente: <strong className="text-slate-200">{room.client_name}</strong>
              </div>
              <h1 className="text-lg font-bold text-white">{room.label}</h1>
              <p className="text-xs text-slate-400">
                Este link está protegido por código de acesso. Informe o PIN enviado pelo escritório para visualizar os documentos.
              </p>
            </div>

            {pinError && (
              <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs text-center">
                {pinError}
              </div>
            )}

            <form onSubmit={handleUnlock} className="space-y-3">
              <div>
                <label
                  htmlFor="share-passcode-input"
                  className="block text-xs font-semibold text-slate-300 mb-1"
                >
                  Código de acesso (PIN)
                </label>
                <input
                  id="share-passcode-input"
                  type="password"
                  autoFocus
                  value={passcodeInput}
                  onChange={(e) => setPasscodeInput(e.target.value)}
                  placeholder="Digite o código..."
                  className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-700 focus:border-emerald-500 focus:outline-none text-sm text-white font-mono tracking-widest text-center"
                />
              </div>
              <button
                type="submit"
                disabled={verifyingPin}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold cursor-pointer"
              >
                {verifyingPin ? 'Validando...' : 'Desbloquear documentos'}
              </button>
            </form>

            {room.expires_at && (
              <p className="text-[11px] text-center text-slate-500">
                Link válido até {formatIsoDateBr(room.expires_at)}
              </p>
            )}
          </div>
        ) : (
          <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl">
            <div className="p-6 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
              <div>
                <div className="text-xs text-slate-400">
                  Cliente: <strong className="text-slate-200">{room.client_name}</strong>
                </div>
                <h1 className="text-xl font-bold text-white mt-1">{room.label}</h1>
                <div className="mt-1.5 flex flex-wrap items-center gap-3 text-xs text-slate-400">
                  <span className="px-2 py-0.5 rounded bg-slate-800 text-emerald-300 font-mono">
                    Permissão: {room.role === 'writer' ? 'Leitura e Upload' : 'Somente Leitura'}
                  </span>
                  {room.expires_at && (
                    <span>Válido até {formatIsoDateBr(room.expires_at)}</span>
                  )}
                  {typeof room.max_accesses === 'number' && room.max_accesses > 0 && (
                    <span className="font-mono tabular-nums text-slate-300">
                      Acessos: {room.access_count ?? 0}/{room.max_accesses}
                    </span>
                  )}
                </div>
              </div>

              {room.role === 'writer' && (
                <label className="px-4 py-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-2 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  {uploading ? 'Enviando...' : 'Enviar Documento ao Cofre'}
                  <input
                    type="file"
                    className="hidden"
                    disabled={uploading}
                    onChange={handleFileUpload}
                  />
                </label>
              )}
            </div>

            {uploadSuccess && (
              <div className="mx-6 mt-4 p-3 rounded-lg bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 text-xs flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {uploadSuccess}
              </div>
            )}

            <div className="p-6">
              {room.documents.length === 0 ? (
                <div className="py-10 text-center text-sm text-slate-500">
                  Nenhum arquivo disponível neste compartilhamento.
                </div>
              ) : (
                <div className="divide-y divide-slate-800 border border-slate-800 rounded-lg overflow-hidden">
                  {room.documents.map((doc: DocumentItem) => (
                    <div
                      key={doc.id}
                      className="p-3.5 bg-slate-950/50 hover:bg-slate-800/50 flex items-center justify-between gap-4"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white truncate">{doc.name}</div>
                          <div className="text-xs text-slate-400">
                            {formatBytes(doc.size)} • {formatIsoDateBr(doc.modified_at)}
                          </div>
                        </div>
                      </div>
                      <a
                        href={api.getPublicShareDownloadUrl(token, doc.id, verifiedPasscode)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-emerald-300 flex items-center gap-1.5 shrink-0"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Baixar
                      </a>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

/* ============================================================================
 * 2. PUBLIC NATIVE FORM RUNNER (/f/:slug)
 * ============================================================================ */

interface PublicFormRunnerProps {
  slug: string;
  onExitPublic: () => void;
}

export const PublicFormRunnerView: React.FC<PublicFormRunnerProps> = ({ slug, onExitPublic }) => {
  const [form, setForm] = useState<{
    id: string;
    slug: string;
    title: string;
    description: string;
    questions: NativeFormQuestion[];
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [respondentName, setRespondentName] = useState('');
  const [respondentEmail, setRespondentEmail] = useState('');
  const [answers, setAnswers] = useState<Record<string, unknown>>({});
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setLoading(true);
    api
      .getPublicForm(slug)
      .then((data) => {
        setForm(data);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Formulário não encontrado.');
      })
      .finally(() => setLoading(false));
  }, [slug]);

  const toggleCheckboxOption = (qId: string, option: string) => {
    const current = Array.isArray(answers[qId]) ? (answers[qId] as string[]) : [];
    const next = current.includes(option)
      ? current.filter((item) => item !== option)
      : [...current, option];
    setAnswers({ ...answers, [qId]: next });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await api.submitPublicForm(slug, {
        respondent_name: respondentName,
        respondent_email: respondentEmail,
        answers,
      });
      setSubmitted(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao enviar respostas.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 p-6 lg:p-12">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-md bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
            <ClipboardList className="w-4 h-4" />
            Formulário de Atendimento ContaCRM
          </div>
          <button
            type="button"
            onClick={onExitPublic}
            className="text-xs font-semibold text-slate-400 hover:text-white flex items-center gap-1.5 cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            Voltar ao Portal ContaCRM
          </button>
        </div>

        {loading ? (
          <div className="p-12 rounded-xl bg-slate-900 border border-slate-800 text-center text-sm text-slate-400">
            Carregando formulário...
          </div>
        ) : !form ? (
          <div className="p-8 rounded-xl bg-slate-900 border border-rose-500/40 text-center">
            <p className="text-sm text-rose-300">{error || 'Formulário indisponível'}</p>
          </div>
        ) : submitted ? (
          <div className="p-8 rounded-xl bg-slate-900 border border-emerald-500/40 text-center space-y-3">
            <CheckCircle2 className="w-10 h-10 text-emerald-400 mx-auto" />
            <h2 className="text-xl font-bold text-white">Respostas Enviadas com Sucesso!</h2>
            <p className="text-sm text-slate-400">
              Suas informações foram recebidas pela equipe do escritório contábil.
            </p>
            <button
              type="button"
              onClick={onExitPublic}
              className="mt-4 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold cursor-pointer"
            >
              Acessar ContaCRM
            </button>
          </div>
        ) : (
          <form
            onSubmit={handleSubmit}
            className="bg-slate-900 border border-slate-800 rounded-xl p-6 lg:p-8 space-y-5 shadow-2xl"
          >
            <div className="border-b border-slate-800 pb-4">
              <h1 className="text-xl font-bold text-white">{form.title}</h1>
              {form.description && (
                <p className="text-sm text-slate-400 mt-1">{form.description}</p>
              )}
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">
                {error}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Seu Nome / Empresa *
                </label>
                <input
                  type="text"
                  required
                  value={respondentName}
                  onChange={(e) => setRespondentName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Seu E-mail
                </label>
                <input
                  type="email"
                  value={respondentEmail}
                  onChange={(e) => setRespondentEmail(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white"
                />
              </div>
            </div>

            <div className="space-y-4 pt-2">
              {form.questions.map((q) => (
                <div key={q.id} className="p-4 rounded-lg bg-slate-950/60 border border-slate-800/80">
                  <label className="block text-sm font-semibold text-white mb-2">
                    {q.title || q.label}
                    {q.required && <span className="text-rose-400 ml-1">*</span>}
                  </label>
                  {q.description && (
                    <p className="text-xs text-slate-400 mb-2">{q.description}</p>
                  )}

                  {q.type === 'PARAGRAPH' ? (
                    <textarea
                      rows={3}
                      required={q.required}
                      value={String(answers[q.id] || '')}
                      onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                    />
                  ) : q.type === 'DROPDOWN' || q.type === 'MULTIPLE_CHOICE' ? (
                    <select
                      required={q.required}
                      value={String(answers[q.id] || '')}
                      onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                    >
                      <option value="">Selecione...</option>
                      {(q.options || []).map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                    </select>
                  ) : q.type === 'CHECKBOX' ? (
                    <div className="space-y-1.5">
                      {(q.options || []).map((opt) => {
                        const checked =
                          Array.isArray(answers[q.id]) &&
                          (answers[q.id] as string[]).includes(opt);
                        return (
                          <label
                            key={opt}
                            className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() => toggleCheckboxOption(q.id, opt)}
                            />
                            {opt}
                          </label>
                        );
                      })}
                    </div>
                  ) : (
                    <input
                      type={q.type === 'DATE' ? 'date' : 'text'}
                      required={q.required}
                      value={String(answers[q.id] || '')}
                      onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })}
                      className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-800 text-sm text-white"
                    />
                  )}
                </div>
              ))}
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm cursor-pointer"
            >
              {submitting ? 'Enviando respostas...' : 'Enviar Formulário'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
