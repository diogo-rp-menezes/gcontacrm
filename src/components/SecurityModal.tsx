import React, { useEffect, useState } from 'react';
import {
  Bell,
  Calendar,
  Check,
  Clock,
  Copy,
  KeyRound,
  MonitorSmartphone,
  Moon,
  QrCode,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Sun,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { resolveThemeIsDark, type ThemePreference } from '../lib/domain';
import type { SecurityProfile } from '../types/crm';
import { PushNotificationsPanel } from './PushNotificationsPanel';
import { SecuritySessionsPanel } from './SecuritySessionsPanel';

interface SecurityModalProps {
  themePreference?: ThemePreference;
  onChangeThemePreference?: (pref: ThemePreference) => void;
  onClose: () => void;
  onToast: (msg: string) => void;
}

export const SecurityModal: React.FC<SecurityModalProps> = ({
  themePreference = 'light',
  onChangeThemePreference,
  onClose,
  onToast,
}) => {
  const [profile, setProfile] = useState<SecurityProfile | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'sessions' | '2fa' | 'password' | 'ical' | 'theme' | 'push'>('sessions');

  const [rotatedEnrollment, setRotatedEnrollment] = useState<{
    manual_secret: string;
    otpauth_uri: string;
    qr_data_url: string;
  } | null>(null);
  const [totpConfirmCode, setTotpConfirmCode] = useState('');
  const [confirming2fa, setConfirming2fa] = useState(false);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [savingPassword, setSavingPassword] = useState(false);

  const [copiedField, setCopiedField] = useState<string | null>(null);

  const loadSecurity = async () => {
    setLoading(true);
    try {
      const data = await api.getMySecurity();
      setProfile(data);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao carregar perfil de segurança');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadSecurity();
  }, []);

  const copyText = (value: string, label: string) => {
    navigator.clipboard.writeText(value);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 2000);
    onToast(`${label} copiado para a área de transferência`);
  };

  const handleRotate2fa = async () => {
    try {
      const res: any = await api.rotate2fa();
      setRotatedEnrollment({
        manual_secret: res.manual_secret || res.secret || '',
        otpauth_uri: res.otpauth_uri || '',
        qr_data_url: res.qr_data_url || '',
      });
      setTotpConfirmCode('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao gerar novo código de configuração');
    }
  };

  const handleConfirm2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    setConfirming2fa(true);
    try {
      await api.confirm2fa(totpConfirmCode.trim());
      onToast('Verificação em duas etapas confirmada e ativada com sucesso!');
      setRotatedEnrollment(null);
      setTotpConfirmCode('');
      await loadSecurity();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Código de verificação inválido');
    } finally {
      setConfirming2fa(false);
    }
  };

  const handleToggle2fa = async (enabled: boolean) => {
    try {
      await api.toggle2fa(enabled);
      onToast(
        enabled
          ? 'Verificação em duas etapas ativada na sua conta'
          : 'Verificação em duas etapas desativada na sua conta'
      );
      await loadSecurity();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Falha ao atualizar status da verificação');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingPassword(true);
    try {
      const res = await api.changePassword(currentPassword, newPassword);
      onToast(
        res.revoked_other_sessions && res.revoked_other_sessions > 0
          ? `Senha alterada! ${res.revoked_other_sessions} outra(s) sessão(ões) desconectada(s).`
          : 'Senha alterada com sucesso!'
      );
      setCurrentPassword('');
      setNewPassword('');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao alterar senha');
    } finally {
      setSavingPassword(false);
    }
  };

  const handleRotateIcal = async () => {
    try {
      const res: any = await api.rotateIcalToken();
      if (profile) {
        setProfile({
          ...profile,
          ical_token: res.ical_token,
          ical_feed_path: res.ical_feed_path || `/api/v1/public/calendar/${res.ical_token}.ics`,
        });
      }
      onToast('Novo link de sincronização da agenda gerado com sucesso!');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Erro ao gerar novo link da agenda');
    }
  };

  const fullIcalUrl = profile
    ? `${window.location.origin}${profile.ical_feed_path}`
    : '';

  const activeQrUrl = rotatedEnrollment?.qr_data_url || profile?.qr_data_url || '';
  const activeManualSecret = rotatedEnrollment?.manual_secret || profile?.manual_secret || '';

  return (
    <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl max-w-5xl w-full max-h-[90vh] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">
                Segurança da Conta e Preferências
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Gerencie sessões ativas, histórico de acessos, verificação em duas etapas, senha, agenda e tema
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Tabs */}
        <div className="px-6 pt-3 border-b border-slate-200 dark:border-slate-800 flex items-center gap-5 overflow-x-auto shrink-0">
          <button
            type="button"
            onClick={() => setActiveTab('sessions')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'sessions'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <MonitorSmartphone className="w-4 h-4 shrink-0" />
            Sessões & Acessos
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('2fa')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === '2fa'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Smartphone className="w-4 h-4 shrink-0" />
            Verificação em 2 Etapas
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('password')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'password'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <KeyRound className="w-4 h-4 shrink-0" />
            Alterar Senha
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('ical')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'ical'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Calendar className="w-4 h-4 shrink-0" />
            Sincronizar Agenda
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('theme')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'theme'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Clock className="w-4 h-4 shrink-0" />
            Tema e Horário
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('push')}
            className={`pb-3 text-xs font-semibold border-b-2 transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer ${
              activeTab === 'push'
                ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
            }`}
          >
            <Bell className="w-4 h-4 shrink-0" />
            Notificações Push
          </button>
        </div>

        <div className="p-6 flex-1 overflow-y-auto">
          {activeTab === 'sessions' ? (
            <SecuritySessionsPanel
              onToast={onToast}
              onOpen2faTab={() => setActiveTab('2fa')}
            />
          ) : loading || !profile ? (
            <div className="py-12 text-center text-sm text-slate-500">
              Carregando configurações de segurança...
            </div>
          ) : activeTab === '2fa' ? (
            <div className="space-y-5">
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/70 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold text-slate-900 dark:text-white">
                      Verificação em Duas Etapas
                    </span>
                    <span
                      className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                        profile.totp_enabled
                          ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                      }`}
                    >
                      {profile.totp_enabled ? 'Ativa' : 'Desativada'}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    Chave configurada:{' '}
                    <code className="font-mono text-slate-700 dark:text-slate-200">
                      {profile.totp_secret_masked}
                    </code>
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleRotate2fa}
                    className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    Reconfigurar Autenticador
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggle2fa(!profile.totp_enabled)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                  >
                    {profile.totp_enabled ? 'Desativar' : 'Ativar'}
                  </button>
                </div>
              </div>

              <div className="p-5 rounded-xl border border-emerald-500/40 bg-emerald-500/5 space-y-4">
                <div className="flex flex-col sm:flex-row gap-5 items-center">
                  {activeQrUrl && (
                    <img
                      src={activeQrUrl}
                      alt="QR Code do aplicativo autenticador"
                      className="w-44 h-44 rounded-lg border border-slate-200 bg-white p-2 shrink-0"
                    />
                  )}
                  <div className="space-y-2.5 flex-1">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Vincular Aplicativo Autenticador
                    </h3>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Abra o aplicativo autenticador no seu celular e escaneie o QR Code ao lado,
                      ou digite o código de configuração manual abaixo.
                    </p>
                    <div>
                      <div className="text-[11px] font-semibold uppercase text-slate-500">
                        Código de Configuração Manual
                      </div>
                      <div className="mt-1 flex items-center gap-2">
                        <code className="px-2.5 py-1.5 rounded bg-slate-900 text-emerald-300 font-mono text-xs select-all">
                          {activeManualSecret}
                        </code>
                        <button
                          type="button"
                          onClick={() => copyText(activeManualSecret, 'Código de configuração')}
                          className="p-1.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                        >
                          {copiedField === 'Código de configuração' ? (
                            <Check className="w-3.5 h-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                <form
                  onSubmit={handleConfirm2fa}
                  className="pt-3 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center gap-3"
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpConfirmCode}
                    onChange={(e) => setTotpConfirmCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="Código de 6 dígitos"
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-sm text-slate-900 dark:text-white w-48"
                  />
                  <button
                    type="submit"
                    disabled={confirming2fa || totpConfirmCode.length < 6}
                    className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
                  >
                    {confirming2fa ? 'Validando...' : 'Confirmar Código'}
                  </button>
                </form>
              </div>
            </div>
          ) : activeTab === 'password' ? (
            <form onSubmit={handleChangePassword} className="space-y-4 max-w-md">
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Senha Atual
                </label>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Nova Senha (mínimo de 8 caracteres)
                </label>
                <input
                  type="password"
                  required
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-sm text-slate-900 dark:text-white"
                />
              </div>
              <button
                type="submit"
                disabled={savingPassword}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-xs font-semibold cursor-pointer"
              >
                {savingPassword ? 'Atualizando senha...' : 'Atualizar Senha'}
              </button>
            </form>
          ) : activeTab === 'ical' ? (
            <div className="space-y-4">
              <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  Link de Sincronização da Agenda Fiscal
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Adicione este link no seu aplicativo de calendário (Outlook, Apple Calendar,
                  Thunderbird ou celular) para acompanhar automaticamente os prazos fiscais.
                </p>

                <div className="mt-3 flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={fullIcalUrl}
                    className="flex-1 px-3 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono text-xs text-slate-800 dark:text-slate-200"
                  />
                  <button
                    type="button"
                    onClick={() => copyText(fullIcalUrl, 'Link da agenda')}
                    className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copiar Link
                  </button>
                </div>

                <div className="mt-4 flex items-center justify-between pt-3 border-t border-slate-200 dark:border-slate-700/70">
                  <span className="text-xs text-slate-500">
                    Caso queira revogar o acesso anterior, gere um novo link a qualquer momento.
                  </span>
                  <button
                    type="button"
                    onClick={handleRotateIcal}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    Gerar Novo Link
                  </button>
                </div>
              </div>
            </div>
          ) : activeTab === 'push' ? (
            <PushNotificationsPanel compact onToast={onToast} />
          ) : (
            <div className="space-y-4">
              <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Alternância Automática de Tema por Horário
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Altera automaticamente entre claro (06h às 18h) e escuro (18h às 06h) usando o
                      relógio do seu sistema operacional.
                    </p>
                  </div>
                  <span className="px-2.5 py-1 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-xs font-mono font-semibold">
                    {new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}
                  </span>
                </div>

                <label className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between gap-3 cursor-pointer">
                  <span className="text-xs font-semibold text-slate-900 dark:text-white">
                    Alternar automaticamente entre claro e escuro pelo horário do sistema
                  </span>
                  <input
                    type="checkbox"
                    checked={themePreference === 'auto_time'}
                    onChange={(e) => {
                      const nextPref: ThemePreference = e.target.checked
                        ? 'auto_time'
                        : resolveThemeIsDark(themePreference, new Date())
                          ? 'dark'
                          : 'light';
                      onChangeThemePreference?.(nextPref);
                      onToast(
                        nextPref === 'auto_time'
                          ? 'Tema automático por horário do sistema ativado!'
                          : 'Tema automático desativado.',
                      );
                    }}
                    className="w-4 h-4 accent-emerald-600 cursor-pointer"
                  />
                </label>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => {
                      onChangeThemePreference?.('light');
                      onToast('Tema Claro selecionado.');
                    }}
                    className={`p-3 rounded-lg border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                      themePreference === 'light'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <Sun className="w-4 h-4 text-amber-500" />
                    <span>Claro</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onChangeThemePreference?.('dark');
                      onToast('Tema Escuro selecionado.');
                    }}
                    className={`p-3 rounded-lg border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                      themePreference === 'dark'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <Moon className="w-4 h-4 text-sky-400" />
                    <span>Escuro</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onChangeThemePreference?.('auto_time');
                      onToast('Tema Automático por horário ativado!');
                    }}
                    className={`p-3 rounded-lg border text-xs font-semibold flex items-center gap-2 cursor-pointer ${
                      themePreference === 'auto_time'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900'
                    }`}
                  >
                    <Clock className="w-4 h-4 text-emerald-500" />
                    <span>Automático (Horário)</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
