import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Building2,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  ExternalLink,
  FileText,
  FolderPlus,
  Mail,
  MessageCircle,
  Moon,
  Send,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
} from 'lucide-react';
import { api } from '../lib/api';
import { resolveThemeIsDark, type ThemePreference } from '../lib/domain';
import type {
  Client,
  EmailTemplate,
  EmailTemplatePayload,
  NativeDiagnosticsResult,
  NativeHubOverview,
  OfficeConfig,
  SmtpTestResult,
  UserProfile,
  VaultProvisionPreview,
  WhatsAppProviderType,
  WhatsAppTestResult,
} from '../types/crm';
import { EmailTemplatesPanel } from './EmailTemplatesPanel';

interface OfficeSettingsViewProps {
  currentUser: UserProfile;
  clients: Client[];
  themePreference?: ThemePreference;
  onChangeThemePreference?: (pref: ThemePreference) => void;
  onNavigate?: (view: string) => void;
  onToast: (msg: string) => void;
  onDataReset?: () => void;
}

type SettingsTab = 'email' | 'whatsapp' | 'templates' | 'office';

export const OfficeSettingsView: React.FC<OfficeSettingsViewProps> = ({
  currentUser,
  clients,
  themePreference = 'light',
  onChangeThemePreference,
  onNavigate,
  onToast,
  onDataReset,
}) => {
  const isAdmin = currentUser.role === 'admin';
  const [activeTab, setActiveTab] = useState<SettingsTab>('email');
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<NativeHubOverview | null>(null);
  const [diagnostics, setDiagnostics] = useState<NativeDiagnosticsResult | null>(null);
  const [templates, setTemplates] = useState<EmailTemplate[]>([]);
  const [vaultPreview, setVaultPreview] = useState<VaultProvisionPreview | null>(null);

  const [cfgForm, setCfgForm] = useState<
    Partial<OfficeConfig> & {
      smtp_pass?: string;
      whatsapp_api_key?: string;
      whatsapp_access_token?: string;
    }
  >({});
  const [savingConfig, setSavingConfig] = useState(false);

  // Gmail Wizard & SMTP Test
  const [showGmailWizard, setShowGmailWizard] = useState(false);
  const [testEmailTo, setTestEmailTo] = useState(currentUser.email || '');
  const [testingSmtp, setTestingSmtp] = useState(false);
  const [smtpTestResult, setSmtpTestResult] = useState<SmtpTestResult | null>(null);

  // WhatsApp Test
  const [testWaPhone, setTestWaPhone] = useState('');
  const [testWaIncludePdf, setTestWaIncludePdf] = useState(true);
  const [testingWa, setTestingWa] = useState(false);
  const [waTestResult, setWaTestResult] = useState<WhatsAppTestResult | null>(null);

  // Templates & Office actions
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [provisioning, setProvisioning] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [copiedIcal, setCopiedIcal] = useState(false);

  const loadSettings = async () => {
    setLoading(true);
    try {
      const [ov, diag, tpls, vp] = await Promise.all([
        api.getNativeHubOverview(),
        api.runNativeDiagnostics(),
        api.listEmailTemplates(),
        api.previewVaultProvision(),
      ]);
      setOverview(ov);
      setDiagnostics(diag);
      setTemplates(tpls);
      setVaultPreview(vp);
      setCfgForm(ov.config);
      if (ov.config.smtp_host?.toLowerCase().includes('gmail.com')) {
        setShowGmailWizard(true);
      }
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao carregar configurações.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadSettings();
  }, []);

  const applySmtpPreset = (preset: 'gmail' | 'outlook' | 'custom') => {
    setSmtpTestResult(null);
    if (preset === 'gmail') {
      setShowGmailWizard(true);
      setCfgForm((prev) => ({
        ...prev,
        smtp_host: 'smtp.gmail.com',
        smtp_port: 587,
        smtp_secure: false,
      }));
      onToast('Preset Gmail aplicado (smtp.gmail.com:587). Siga o guia de 3 passos abaixo.');
    } else if (preset === 'outlook') {
      setShowGmailWizard(false);
      setCfgForm((prev) => ({
        ...prev,
        smtp_host: 'smtp.office365.com',
        smtp_port: 587,
        smtp_secure: false,
      }));
      onToast('Preset Outlook / Microsoft 365 aplicado (smtp.office365.com:587).');
    } else {
      setShowGmailWizard(false);
    }
  };

  const handleSaveConfig = async (e?: React.FormEvent) => {
    e?.preventDefault();
    setSavingConfig(true);
    try {
      const updated = await api.updateOfficeConfig(cfgForm);
      setCfgForm({
        ...updated,
        smtp_pass: '',
        whatsapp_api_key: '',
        whatsapp_access_token: '',
      });
      if (overview) setOverview({ ...overview, config: updated });
      onToast('Configurações do escritório salvas com sucesso!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setSavingConfig(false);
    }
  };

  const handleTestSmtp = async () => {
    if (!testEmailTo.trim()) {
      onToast('Informe o e-mail de destino para o teste.');
      return;
    }
    setTestingSmtp(true);
    setSmtpTestResult(null);
    try {
      const res = await api.testSmtpConfig({
        to_email: testEmailTo.trim(),
        smtp_host: cfgForm.smtp_host,
        smtp_port: cfgForm.smtp_port,
        smtp_secure: cfgForm.smtp_secure,
        smtp_user: cfgForm.smtp_user,
        smtp_pass: cfgForm.smtp_pass || undefined,
        smtp_from: cfgForm.smtp_from || cfgForm.office_email,
      });
      setSmtpTestResult(res);
      onToast(res.ok ? 'E-mail de teste enviado com sucesso!' : 'Falha no teste SMTP — veja o diagnóstico.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao testar SMTP.';
      setSmtpTestResult({ ok: false, host: cfgForm.smtp_host || '', port: cfgForm.smtp_port || 587, detail: msg });
      onToast(msg);
    } finally {
      setTestingSmtp(false);
    }
  };

  const handleTestWhatsApp = async () => {
    if (!testWaPhone.trim()) {
      onToast('Informe um número de WhatsApp com DDD para o teste.');
      return;
    }
    setTestingWa(true);
    setWaTestResult(null);
    try {
      const res = await api.testWhatsAppConfig({
        to_phone: testWaPhone.trim(),
        include_test_pdf: testWaIncludePdf,
        whatsapp_provider: cfgForm.whatsapp_provider,
        whatsapp_base_url: cfgForm.whatsapp_base_url,
        whatsapp_instance: cfgForm.whatsapp_instance,
        whatsapp_api_key: cfgForm.whatsapp_api_key || undefined,
        whatsapp_phone_number_id: cfgForm.whatsapp_phone_number_id,
        whatsapp_access_token: cfgForm.whatsapp_access_token || undefined,
      });
      setWaTestResult(res);
      onToast(res.ok ? 'Teste de WhatsApp enviado com sucesso!' : res.detail);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Erro ao testar WhatsApp.';
      setWaTestResult({
        ok: false,
        provider: cfgForm.whatsapp_provider || 'off',
        message_id: null,
        wa_me_url: null,
        normalized_phone: null,
        detail: msg,
      });
      onToast(msg);
    } finally {
      setTestingWa(false);
    }
  };

  const handleCreateTemplate = async (payload: EmailTemplatePayload): Promise<EmailTemplate | null> => {
    setSavingTemplate(true);
    try {
      const created = await api.createEmailTemplate(payload);
      setTemplates((prev) => [created, ...prev]);
      onToast(`Modelo "${created.name}" criado!`);
      return created;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao criar modelo.');
      return null;
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleUpdateTemplate = async (
    id: string,
    payload: EmailTemplatePayload,
  ): Promise<EmailTemplate | null> => {
    setSavingTemplate(true);
    try {
      const updated = await api.updateEmailTemplate(id, payload);
      setTemplates((prev) => prev.map((t) => (t.id === id ? updated : t)));
      onToast(`Modelo "${updated.name}" atualizado!`);
      return updated;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao atualizar modelo.');
      return null;
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleDeleteTemplate = async (id: string) => {
    setSavingTemplate(true);
    try {
      await api.deleteEmailTemplate(id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
      onToast('Modelo removido.');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao excluir modelo.');
    } finally {
      setSavingTemplate(false);
    }
  };

  const handleProvisionVault = async () => {
    setProvisioning(true);
    try {
      const res = await api.executeVaultProvision();
      setVaultPreview(res.preview);
      onToast(`${res.folders_created} pasta(s) padrão criada(s) no cofre!`);
      await loadSettings();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao criar pastas padrão.');
    } finally {
      setProvisioning(false);
    }
  };

  const handleResetDemo = async () => {
    setResettingDemo(true);
    try {
      await api.resetDemoDatabase();
      onToast('Dados de demonstração restaurados com sucesso!');
      await loadSettings();
      onDataReset?.();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao restaurar dados de demonstração.');
    } finally {
      setResettingDemo(false);
    }
  };

  const copyIcalFeed = () => {
    if (!overview) return;
    const path = overview.ical_feed_path || overview.config.ical_feed_path;
    const url = `${window.location.origin}${path}`;
    navigator.clipboard.writeText(url);
    setCopiedIcal(true);
    setTimeout(() => setCopiedIcal(false), 2000);
    onToast('Link iCal da agenda copiado!');
  };

  if (loading || !overview) {
    return (
      <div className="p-12 text-center text-sm text-slate-500">
        Carregando Configurações do Escritório...
      </div>
    );
  }

  const icalUrl = `${window.location.origin}${overview.ical_feed_path || overview.config.ical_feed_path}`;
  const isGmailHost = String(cfgForm.smtp_host || '').toLowerCase().includes('gmail.com');
  const waProvider: WhatsAppProviderType = cfgForm.whatsapp_provider || 'off';

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
            <Settings className="w-5 h-5 text-amber-500" />
            <span>Configurações do Escritório</span>
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Integrações de E-mail (Gmail/SMTP), WhatsApp (Evolution API / Meta Cloud), modelos de mensagem e parâmetros institucionais.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
              overview.config.smtp_configured
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            E-mail: {overview.config.smtp_configured ? 'SMTP Ativo' : 'Caixa Local'}
          </span>
          <span
            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border ${
              overview.config.whatsapp_configured
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'
            }`}
          >
            WhatsApp:{' '}
            {overview.config.whatsapp_configured
              ? overview.config.whatsapp_provider === 'evolution_api'
                ? 'Evolution API'
                : 'Meta Cloud'
              : 'Manual (wa.me)'}
          </span>
        </div>
      </div>

      {/* Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Seções de Configurações do Escritório"
        className="border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-5"
      >
        {(
          [
            { id: 'email' as const, label: 'E-mail & SMTP (Gmail)', icon: <Mail className="w-3.5 h-3.5" /> },
            { id: 'whatsapp' as const, label: 'WhatsApp (Evolution / Meta)', icon: <MessageCircle className="w-3.5 h-3.5" /> },
            { id: 'templates' as const, label: `Modelos de Mensagem (${templates.length})`, icon: <FileText className="w-3.5 h-3.5" /> },
            { id: 'office' as const, label: 'Escritório, Pastas & Sistema', icon: <Building2 className="w-3.5 h-3.5" /> },
          ]
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            aria-selected={activeTab === tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`pb-2.5 text-xs font-bold border-b-2 inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
              activeTab === tab.id
                ? 'border-amber-500 text-amber-700 dark:text-amber-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            {tab.icon}
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* TAB 1: E-MAIL & SMTP (WITH GMAIL 3-STEP WIZARD) */}
      {activeTab === 'email' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-7 space-y-4">
            {/* Quick Provider Presets */}
            <div className="p-4 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Assistente Rápido de Provedor
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Escolha seu provedor para preencher automaticamente servidor e porta.
                  </p>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <button
                  type="button"
                  onClick={() => applySmtpPreset('gmail')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    isGmailHost
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-900 dark:text-white">Gmail / Google</span>
                    <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  </div>
                  <p className="text-[11px] text-slate-500 mt-1">
                    Wizard guiado com Senha de App (16 letras)
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => applySmtpPreset('outlook')}
                  className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    String(cfgForm.smtp_host || '').toLowerCase().includes('office365')
                      ? 'border-amber-500 bg-amber-500/10'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">Outlook / 365</div>
                  <p className="text-[11px] text-slate-500 mt-1">smtp.office365.com · Porta 587</p>
                </button>

                <button
                  type="button"
                  onClick={() => applySmtpPreset('custom')}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50 text-left transition-all cursor-pointer"
                >
                  <div className="text-xs font-bold text-slate-900 dark:text-white">SMTP Próprio</div>
                  <p className="text-[11px] text-slate-500 mt-1">Locaweb, KingHost, Zoho, AWS SES...</p>
                </button>
              </div>

              {/* 3-Step Gmail Wizard */}
              {showGmailWizard && (
                <div className="p-4 rounded-xl bg-amber-500/5 border border-amber-500/30 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-amber-800 dark:text-amber-300">
                    <ShieldCheck className="w-4 h-4" />
                    <span>Passo a Passo — Como conectar seu Gmail sem erro</span>
                  </div>
                  <ol className="space-y-2 text-xs text-slate-700 dark:text-slate-300 list-decimal list-inside">
                    <li>
                      Ative a <strong>Verificação em 2 etapas</strong> na sua Conta Google:{' '}
                      <a
                        href="https://myaccount.google.com/security"
                        target="_blank"
                        rel="noreferrer"
                        className="text-amber-700 dark:text-amber-400 underline inline-flex items-center gap-0.5 font-semibold"
                      >
                        Abrir Segurança Google <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                    <li>
                      Gere uma <strong>Senha de App</strong> chamada <code className="px-1 py-0.5 rounded bg-slate-200/70 dark:bg-slate-800">ContaCRM</code>:{' '}
                      <a
                        href="https://myaccount.google.com/apppasswords"
                        target="_blank"
                        rel="noreferrer"
                        className="text-amber-700 dark:text-amber-400 underline inline-flex items-center gap-0.5 font-semibold"
                      >
                        Abrir Senhas de App <ExternalLink className="w-3 h-3" />
                      </a>
                    </li>
                    <li>
                      Cole o código de <strong>16 letras</strong> (ex.: <code className="font-mono">abcd efgh ijkl mnop</code>) no campo <strong>Senha SMTP</strong> abaixo — os espaços são removidos automaticamente — e clique em <strong>Salvar</strong> e depois em <strong>Testar Envio</strong>.
                    </li>
                  </ol>
                </div>
              )}
            </div>

            {/* SMTP Credentials Form */}
            <form
              onSubmit={handleSaveConfig}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Credenciais do Servidor SMTP
                </h2>
                {overview.config.smtp_password_configured && (
                  <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Senha criptografada salva
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Servidor SMTP (Host)
                  </label>
                  <input
                    type="text"
                    value={cfgForm.smtp_host || ''}
                    onChange={(e) => setCfgForm({ ...cfgForm, smtp_host: e.target.value })}
                    placeholder="smtp.gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Porta
                  </label>
                  <input
                    type="number"
                    value={cfgForm.smtp_port ?? 587}
                    onChange={(e) => setCfgForm({ ...cfgForm, smtp_port: Number(e.target.value) })}
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>
                <div className="sm:col-span-3 flex items-end pb-2">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={Boolean(cfgForm.smtp_secure)}
                      onChange={(e) => setCfgForm({ ...cfgForm, smtp_secure: e.target.checked })}
                      className="h-3.5 w-3.5 rounded accent-emerald-600"
                    />
                    <span>SSL/TLS (465)</span>
                  </label>
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Usuário / E-mail de Login
                  </label>
                  <input
                    type="text"
                    value={cfgForm.smtp_user || ''}
                    onChange={(e) => setCfgForm({ ...cfgForm, smtp_user: e.target.value })}
                    placeholder="seuemail@gmail.com"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {isGmailHost ? 'Senha de App do Gmail (16 letras)' : 'Senha SMTP'}
                  </label>
                  <input
                    type="password"
                    value={cfgForm.smtp_pass || ''}
                    onChange={(e) => setCfgForm({ ...cfgForm, smtp_pass: e.target.value })}
                    placeholder={
                      overview.config.smtp_password_configured
                        ? '•••••••• (deixe em branco para manter)'
                        : isGmailHost
                          ? 'xxxx xxxx xxxx xxxx'
                          : 'Senha do servidor'
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                  />
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    E-mail Remetente (From)
                  </label>
                  <input
                    type="email"
                    value={cfgForm.smtp_from || ''}
                    onChange={(e) => setCfgForm({ ...cfgForm, smtp_from: e.target.value })}
                    placeholder="contato@seuescritorio.com.br"
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>

                <div className="sm:col-span-6">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Assinatura Padrão
                  </label>
                  <input
                    type="text"
                    value={cfgForm.default_email_signature || ''}
                    onChange={(e) =>
                      setCfgForm({ ...cfgForm, default_email_signature: e.target.value })
                    }
                    className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {savingConfig ? 'Salvando...' : 'Salvar Configuração de E-mail'}
                </button>
              </div>
            </form>
          </div>

          {/* Right Column: Live SMTP Connection Tester */}
          <div className="xl:col-span-5">
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center gap-2">
                <Send className="w-4 h-4 text-emerald-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Testar Conexão & Enviar E-mail Real
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Valida autenticação no servidor SMTP e dispara um e-mail real de confirmação (usa os valores preenchidos ao lado).
              </p>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Enviar e-mail de teste para
                </label>
                <input
                  type="email"
                  value={testEmailTo}
                  onChange={(e) => setTestEmailTo(e.target.value)}
                  placeholder="seuemail@gmail.com"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>

              <button
                type="button"
                disabled={testingSmtp}
                onClick={handleTestSmtp}
                className="w-full py-2.5 px-4 rounded-lg bg-slate-900 dark:bg-amber-600 hover:bg-slate-800 dark:hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Mail className="w-3.5 h-3.5" />
                <span>{testingSmtp ? 'Autenticando e enviando...' : 'Testar Conexão & Enviar E-mail'}</span>
              </button>

              {smtpTestResult && (
                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-1 ${
                    smtpTestResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                      : 'bg-rose-500/10 border-rose-500/30 text-rose-700 dark:text-rose-300'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    {smtpTestResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{smtpTestResult.ok ? 'Conexão SMTP confirmada!' : 'Falha na autenticação SMTP'}</span>
                  </div>
                  <p className="leading-relaxed">{smtpTestResult.detail}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: WHATSAPP (EVOLUTION API + META CLOUD API) */}
      {activeTab === 'whatsapp' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          <div className="xl:col-span-7 space-y-4">
            <form
              onSubmit={handleSaveConfig}
              className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
            >
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Provedor de WhatsApp (Envio de Avisos e PDFs)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Escolha entre Evolution API (QR Code, ideal para testes e operação ágil) ou Meta WhatsApp Cloud API (Oficial).
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {(
                  [
                    {
                      id: 'off' as const,
                      title: 'Manual (wa.me)',
                      desc: 'Sem servidor externo. Abre link pronto no WhatsApp Web.',
                    },
                    {
                      id: 'evolution_api' as const,
                      title: 'Evolution API',
                      desc: 'QR Code + envio automático de texto e guias PDF.',
                    },
                    {
                      id: 'meta_cloud' as const,
                      title: 'Meta Cloud API',
                      desc: 'API Oficial Meta Graph v21.0 (sem risco de bloqueio).',
                    },
                  ]
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => {
                      setWaTestResult(null);
                      setCfgForm({ ...cfgForm, whatsapp_provider: opt.id });
                    }}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${
                      waProvider === opt.id
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900 dark:text-white">{opt.title}</div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">{opt.desc}</p>
                  </button>
                ))}
              </div>

              {waProvider === 'evolution_api' && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400">
                      Credenciais Evolution API (v2)
                    </span>
                    {overview.config.whatsapp_api_key_configured && (
                      <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        API Key salva ✓
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        URL Base da Evolution API *
                      </label>
                      <input
                        type="url"
                        value={cfgForm.whatsapp_base_url || ''}
                        onChange={(e) => setCfgForm({ ...cfgForm, whatsapp_base_url: e.target.value })}
                        placeholder="https://evolution.seuescritorio.com.br"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Nome da Instância *
                      </label>
                      <input
                        type="text"
                        value={cfgForm.whatsapp_instance || ''}
                        onChange={(e) => setCfgForm({ ...cfgForm, whatsapp_instance: e.target.value })}
                        placeholder="contacrm-escritorio"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Global / Instance API Key *
                      </label>
                      <input
                        type="password"
                        value={cfgForm.whatsapp_api_key || ''}
                        onChange={(e) => setCfgForm({ ...cfgForm, whatsapp_api_key: e.target.value })}
                        placeholder={
                          overview.config.whatsapp_api_key_configured
                            ? '•••••••• (deixe em branco para manter)'
                            : 'Cole sua apikey da Evolution'
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    O ContaCRM dispara via <code className="font-mono">POST /message/sendText/{'{instancia}'}</code> e envia guias/relatórios em anexo via <code className="font-mono">POST /message/sendMedia/{'{instancia}'}</code> (Base64).
                  </p>
                </div>
              )}

              {waProvider === 'meta_cloud' && (
                <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-sky-700 dark:text-sky-400">
                      Credenciais Meta WhatsApp Cloud API (Graph v21.0)
                    </span>
                    {overview.config.whatsapp_access_token_configured && (
                      <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                        Access Token salvo ✓
                      </span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Phone Number ID *
                      </label>
                      <input
                        type="text"
                        value={cfgForm.whatsapp_phone_number_id || ''}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, whatsapp_phone_number_id: e.target.value })
                        }
                        placeholder="Ex.: 104298374651234"
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                        Access Token Permanente (System User) *
                      </label>
                      <input
                        type="password"
                        value={cfgForm.whatsapp_access_token || ''}
                        onChange={(e) =>
                          setCfgForm({ ...cfgForm, whatsapp_access_token: e.target.value })
                        }
                        placeholder={
                          overview.config.whatsapp_access_token_configured
                            ? '•••••••• (deixe em branco para manter)'
                            : 'EAAG...'
                        }
                        className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-xs font-mono"
                      />
                    </div>
                  </div>
                </div>
              )}

              <div className="flex justify-end pt-2 border-t border-slate-200 dark:border-slate-800">
                <button
                  type="submit"
                  disabled={savingConfig}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
                >
                  {savingConfig ? 'Salvando...' : 'Salvar Configuração de WhatsApp'}
                </button>
              </div>
            </form>
          </div>

          {/* Right Column: Live WhatsApp Tester */}
          <div className="xl:col-span-5">
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4">
              <div className="flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-emerald-500" />
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  Testar Envio de WhatsApp & PDF
                </h2>
              </div>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Valide o disparo direto para o seu número (incluindo envio real de arquivo PDF em anexo).
              </p>

              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Número WhatsApp com DDD
                </label>
                <input
                  type="text"
                  value={testWaPhone}
                  onChange={(e) => setTestWaPhone(e.target.value)}
                  placeholder="Ex.: 11999998888"
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs font-mono"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={testWaIncludePdf}
                  onChange={(e) => setTestWaIncludePdf(e.target.checked)}
                  className="h-3.5 w-3.5 rounded accent-emerald-600"
                />
                <span>Anexar PDF de teste (valida envio de guias e relatórios)</span>
              </label>

              <button
                type="button"
                disabled={testingWa}
                onClick={handleTestWhatsApp}
                className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{testingWa ? 'Disparando teste...' : 'Enviar Mensagem de Teste'}</span>
              </button>

              {waTestResult && (
                <div
                  className={`p-3.5 rounded-xl border text-xs space-y-2 ${
                    waTestResult.ok
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-800 dark:text-emerald-300'
                      : 'bg-amber-500/10 border-amber-500/30 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <div className="font-bold flex items-center gap-1.5">
                    {waTestResult.ok ? (
                      <CheckCircle2 className="w-4 h-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 shrink-0" />
                    )}
                    <span>{waTestResult.ok ? 'WhatsApp entregue!' : 'Resultado do teste'}</span>
                  </div>
                  <p className="leading-relaxed">{waTestResult.detail}</p>
                  {waTestResult.wa_me_url && !waTestResult.ok && (
                    <a
                      href={waTestResult.wa_me_url}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-bold underline text-emerald-700 dark:text-emerald-300"
                    >
                      Abrir conversa manual via wa.me <ExternalLink className="w-3 h-3" />
                    </a>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: MODELOS DE MENSAGEM */}
      {activeTab === 'templates' && (
        <EmailTemplatesPanel
          templates={templates}
          clients={clients}
          officeName={overview.config.office_name}
          saving={savingTemplate}
          onCreate={handleCreateTemplate}
          onUpdate={handleUpdateTemplate}
          onDelete={handleDeleteTemplate}
          onUseTemplate={() => {
            onToast('Abra a tela Comunicados para disparar este modelo.');
            onNavigate?.('native-hub');
          }}
        />
      )}

      {/* TAB 4: ESCRITÓRIO, PASTAS & SISTEMA */}
      {activeTab === 'office' && (
        <div className="space-y-5 max-w-4xl">
          {/* Institutional Identity */}
          <form
            onSubmit={handleSaveConfig}
            className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-4"
          >
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              Dados Institucionais do Escritório
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nome do Escritório Contábil
                </label>
                <input
                  type="text"
                  value={cfgForm.office_name || ''}
                  onChange={(e) => setCfgForm({ ...cfgForm, office_name: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  E-mail Institucional
                </label>
                <input
                  type="email"
                  value={cfgForm.office_email || ''}
                  onChange={(e) => setCfgForm({ ...cfgForm, office_email: e.target.value })}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end">
              <button
                type="submit"
                disabled={savingConfig}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-bold cursor-pointer"
              >
                {savingConfig ? 'Salvando...' : 'Salvar Dados Institucionais'}
              </button>
            </div>
          </form>

          {/* Appearance */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Clock className="w-4 h-4 text-emerald-500" />
                <span>Aparência do Sistema</span>
              </h2>
              <span className="px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-mono font-semibold text-slate-700 dark:text-slate-200">
                {resolveThemeIsDark(themePreference, new Date()) ? 'Modo Escuro' : 'Modo Claro'}
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {(
                [
                  { id: 'light' as const, label: 'Tema Claro', icon: <Sun className="w-4 h-4 text-amber-500" /> },
                  { id: 'dark' as const, label: 'Tema Escuro', icon: <Moon className="w-4 h-4 text-sky-400" /> },
                  { id: 'auto_time' as const, label: 'Automático (06h–18h)', icon: <Clock className="w-4 h-4 text-emerald-500" /> },
                ]
              ).map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => {
                    onChangeThemePreference?.(t.id);
                    onToast(`Tema alterado para ${t.label}.`);
                  }}
                  className={`p-3 rounded-xl border text-left flex items-center gap-2 text-xs font-bold cursor-pointer ${
                    themePreference === t.id
                      ? 'border-emerald-500 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  {t.icon}
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Global iCal */}
          <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-emerald-500" />
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Feed Global da Agenda Fiscal (iCal .ics)
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                readOnly
                value={icalUrl}
                className="flex-1 min-w-[260px] px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-xs"
              />
              <button
                type="button"
                onClick={copyIcalFeed}
                className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                {copiedIcal ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedIcal ? 'Copiado' : 'Copiar Link'}</span>
              </button>
            </div>
          </div>

          {/* Standard Vault Folders */}
          {vaultPreview && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Padronização de Pastas do Cofre
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Cria pastas padrão ({vaultPreview.standard_folders.join(', ')}) em todos os clientes ativos.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={handleProvisionVault}
                  disabled={provisioning}
                  className="px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <FolderPlus className="w-4 h-4" />
                  <span>
                    {provisioning
                      ? 'Criando...'
                      : `Criar Pastas Faltantes (${vaultPreview.total_to_create})`}
                  </span>
                </button>
              </div>
            </div>
          )}

          {/* Diagnostics */}
          {diagnostics && (
            <div className="p-5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-500" />
                  <span>Saúde dos Subserviços Nativos</span>
                </h2>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await api.runNativeDiagnostics();
                    setDiagnostics(res);
                    onToast('Diagnóstico atualizado!');
                  }}
                  className="px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Revalidar
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {diagnostics.services.map((svc) => (
                  <div
                    key={svc.key}
                    className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950/50 border border-slate-200 dark:border-slate-800 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white">{svc.name}</span>
                      <span
                        className={`text-[11px] font-semibold ${
                          svc.status === 'ok'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}
                      >
                        {svc.status === 'ok' ? 'Ativo' : svc.status}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">{svc.detail}</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Admin-only Demo Reset Zone */}
          {isAdmin && (
            <div className="p-5 rounded-xl bg-amber-500/5 border border-amber-500/30 flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-sm font-bold text-amber-800 dark:text-amber-300 flex items-center gap-2">
                  <Database className="w-4 h-4" />
                  <span>Ambiente de Demonstração (Somente Administrador)</span>
                </h2>
                <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5">
                  Restaura o banco de demonstração para o estado inicial de fábrica (bloqueado em produção).
                </p>
              </div>
              <button
                type="button"
                onClick={handleResetDemo}
                disabled={resettingDemo}
                className="px-3.5 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Database className="w-3.5 h-3.5" />
                <span>{resettingDemo ? 'Restaurando...' : 'Restaurar Dados Demo'}</span>
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
