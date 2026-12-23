import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  Smartphone,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import { api, setAuthTokens } from '../lib/api';
import type { DemoAccount, Me } from '../types/crm';
import {
  ContaCrmLogo,
  FiscalCalendarDuotoneIcon,
  QuickRequestDuotoneIcon,
  Security2faDuotoneIcon,
  VaultDuotoneIcon,
} from './icons/EnterpriseIcons';

interface LoginViewProps {
  onLoginSuccess: (user: Me) => void;
}

export const LoginView: React.FC<LoginViewProps> = ({ onLoginSuccess }) => {
  const [needsSetup, setNeedsSetup] = useState(false);
  const [setupOfficeName, setSetupOfficeName] = useState('');
  const [setupAdminName, setSetupAdminName] = useState('');
  const [setupAdminEmail, setSetupAdminEmail] = useState('');
  const [setupPassword, setSetupPassword] = useState('');

  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);
  const [demoPassword, setDemoPassword] = useState<string>('');
  const [demoTotpCode, setDemoTotpCode] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [preSessionToken, setPreSessionToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api
      .getSetupStatus()
      .then((status) => {
        setNeedsSetup(Boolean(status.needs_setup));
      })
      .catch(() => {});

    api
      .getDemoAccounts()
      .then((res) => {
        const accounts = res.accounts || [];
        setDemoAccounts(accounts);
        if (res.demo_mode && accounts.length > 0) {
          if (res.demo_password) {
            setDemoPassword(res.demo_password);
          }
          setDemoTotpCode(res.demo_totp_code ?? null);
        }
      })
      .catch(() => {});
  }, []);

  const handleInitialSetupSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await api.completeInitialSetup({
        office_name: setupOfficeName.trim(),
        admin_name: setupAdminName.trim(),
        admin_email: setupAdminEmail.trim(),
        password: setupPassword,
      });
      if (res.access_token && res.refresh_token) {
        setAuthTokens(res.access_token, res.refresh_token);
      }
      const me = res.user ? res.user : await api.getMe();
      onLoginSuccess(me);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na configuração inicial');
    } finally {
      setLoading(false);
    }
  };

  const handlePrimarySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res: any = await api.login(email.trim(), password, false);
      if (res.requires_2fa) {
        const token = res.pre_session_token || res.pre_auth_token || res.challenge_token || null;
        setPreSessionToken(token);
        if (demoTotpCode) setTotpCode(demoTotpCode);
      } else {
        if (res.access_token && res.refresh_token) {
          setAuthTokens(res.access_token, res.refresh_token);
        }
        const me = res.user ? (res.user as Me) : await api.getMe();
        onLoginSuccess(me);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Falha na autenticação');
    } finally {
      setLoading(false);
    }
  };

  const handleVerify2fa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!preSessionToken) return;
    setError(null);
    setLoading(true);
    try {
      const res: any = await api.verify2fa(preSessionToken, totpCode.trim());
      if (res.access_token && res.refresh_token) {
        setAuthTokens(res.access_token, res.refresh_token);
      }
      const me = res.user ? (res.user as Me) : await api.getMe();
      onLoginSuccess(me);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Código de verificação inválido');
    } finally {
      setLoading(false);
    }
  };

  const handleSelectDemoAccount = (acc: DemoAccount) => {
    setEmail(acc.email);
    setPassword(demoPassword);
    setPreSessionToken(null);
    setError(null);
  };

  return (
    <div className="min-h-screen bg-[#090E1A] text-slate-100 flex flex-col lg:flex-row">
      {/* Editorial & Security Architecture Column */}
      <div className="lg:w-5/12 xl:w-1/2 relative p-8 lg:p-14 flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-slate-800/80 overflow-hidden bg-[#090E1A]">
        <img
          src="/brand/login-hero.jpg"
          alt=""
          aria-hidden="true"
          className="absolute inset-0 w-full h-full object-cover opacity-75 pointer-events-none select-none"
        />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-br from-[#090E1A]/95 via-[#090E1A]/85 to-[#090E1A]/55 pointer-events-none"
        />

        <div className="relative z-10">
          <div className="flex items-center gap-3">
            <ContaCrmLogo className="w-11 h-11 rounded-2xl shadow-lg shrink-0" />
            <div>
              <div className="text-lg font-bold tracking-tight text-white leading-none">
                ContaCRM
              </div>
              <div className="text-xs text-emerald-400 font-medium mt-1">
                Enterprise Accounting OS
              </div>
            </div>
          </div>

          <div className="mt-7 inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold tracking-wide backdrop-blur-sm">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
            Plataforma de Gestão Contábil & Portal do Cliente
          </div>

          <h1 className="mt-5 text-3xl lg:text-4xl font-bold tracking-tight text-white leading-tight">
            Atendimento contábil em tempo real com{' '}
            <span className="text-amber-400">precisão executiva</span>.
          </h1>

          <p className="mt-4 text-slate-300 text-sm lg:text-base leading-relaxed max-w-xl">
            Centralize o atendimento aos clientes, o controle de prazos fiscais e o compartilhamento
            seguro de documentos do seu escritório em um único ambiente.
          </p>

          <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3.5 max-w-xl">
            <div className="p-3.5 rounded-2xl bg-slate-900/75 border border-white/10 backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-400 uppercase tracking-wider">
                <Security2faDuotoneIcon className="w-4 h-4" />
                Acesso Protegido
              </div>
              <div className="text-sm font-medium text-slate-100 mt-1.5">
                Verificação em Duas Etapas
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Proteja sua conta com código de segurança gerado no aplicativo autenticador do seu celular.
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-900/75 border border-white/10 backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs font-semibold text-sky-400 uppercase tracking-wider">
                <VaultDuotoneIcon className="w-4 h-4" />
                Cofre de Documentos
              </div>
              <div className="text-sm font-medium text-slate-100 mt-1.5">
                Compartilhamento com Clientes
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Organize pastas visíveis ao cliente ou exclusivas da equipe e envie links com validade definida.
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-900/75 border border-white/10 backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-400 uppercase tracking-wider">
                <QuickRequestDuotoneIcon className="w-4 h-4" />
                Atendimento Integrado
              </div>
              <div className="text-sm font-medium text-slate-100 mt-1.5">
                Reuniões por Vídeo e Chat
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Converse com o cliente dentro de cada solicitação e realize reuniões com áudio, vídeo e tela.
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-slate-900/75 border border-white/10 backdrop-blur-md">
              <div className="flex items-center gap-2 text-xs font-semibold text-purple-300 uppercase tracking-wider">
                <FiscalCalendarDuotoneIcon className="w-4 h-4" />
                Calendário Fiscal
              </div>
              <div className="text-sm font-medium text-slate-100 mt-1.5">
                Lembretes e Sincronização de Agenda
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Acompanhe vencimentos fiscais, dispare avisos por e-mail e sincronize com seu aplicativo de agenda.
              </p>
            </div>
          </div>
        </div>

        {/* Demo Quick Switcher */}
        {demoAccounts.length > 0 && (
          <div className="relative z-10 mt-8 pt-6 border-t border-white/10">
            <div className="flex items-center justify-between mb-3">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-400 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                Contas de Demonstração ( preenchimento rápido )
              </span>
              <span className="text-xs font-mono text-slate-400">
                Senha: <strong className="text-slate-200">{demoPassword}</strong>
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {demoAccounts.map((acc) => {
                const active = email.toLowerCase() === acc.email.toLowerCase();
                return (
                  <button
                    key={acc.id || acc.email}
                    type="button"
                    onClick={() => handleSelectDemoAccount(acc)}
                    className={`text-left p-2.5 rounded-lg border transition-all flex items-center justify-between ${
                      active
                        ? 'bg-emerald-500/15 border-emerald-500/50 text-white'
                        : 'bg-slate-900/60 border-slate-800/90 text-slate-300 hover:border-slate-700'
                    }`}
                  >
                    <div className="min-w-0 pr-2">
                      <div className="text-xs font-semibold truncate">{acc.name}</div>
                      <div className="text-[11px] text-slate-400 truncate">
                        {acc.label || acc.department || acc.email}
                      </div>
                    </div>
                    <span
                      className={`shrink-0 text-[10px] font-mono uppercase px-1.5 py-0.5 rounded ${
                        acc.role === 'admin'
                          ? 'bg-amber-500/20 text-amber-300'
                          : acc.role === 'client_user'
                            ? 'bg-sky-500/20 text-sky-300'
                            : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {acc.role === 'client_user'
                        ? 'Cliente'
                        : acc.is_manager
                          ? 'Gerente'
                          : acc.role}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Authentication Form Column */}
      <div className="flex-1 flex items-center justify-center p-6 lg:p-14">
        <div className="w-full max-w-md bg-slate-900/90 border border-slate-800 rounded-xl p-7 shadow-2xl">
          {needsSetup ? (
            <>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <ShieldCheck className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-white">Configuração Inicial</h2>
                  <p className="text-xs text-slate-400">
                    Base limpa pronta para produção — crie o administrador do escritório
                  </p>
                </div>
              </div>

              {error && (
                <div className="mb-4 p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs">
                  {error}
                </div>
              )}

              <form onSubmit={handleInitialSetupSubmit} className="space-y-3.5">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Nome do Escritório Contábil
                  </label>
                  <input
                    type="text"
                    required
                    value={setupOfficeName}
                    onChange={(e) => setSetupOfficeName(e.target.value)}
                    placeholder="Ex: Silva & Associados Contabilidade"
                    className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Nome do Administrador
                  </label>
                  <input
                    type="text"
                    required
                    value={setupAdminName}
                    onChange={(e) => setSetupAdminName(e.target.value)}
                    placeholder="Seu nome completo"
                    className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    E-mail do Administrador
                  </label>
                  <input
                    type="email"
                    required
                    value={setupAdminEmail}
                    onChange={(e) => setSetupAdminEmail(e.target.value)}
                    placeholder="admin@seuescritorio.com.br"
                    className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Senha Inicial (mín. 8 caracteres)
                  </label>
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={setupPassword}
                    onChange={(e) => setSetupPassword(e.target.value)}
                    placeholder="Defina uma senha forte"
                    className="w-full px-3 py-2.5 rounded-lg bg-slate-950 border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-sm font-semibold transition-colors"
                >
                  {loading ? 'Inicializando escritório...' : 'Criar Administrador e Iniciar'}
                </button>
              </form>
            </>
          ) : !preSessionToken ? (
            <>
              <div className="flex items-center gap-3 mb-6">
                <div className="w-10 h-10 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <Lock className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-white">Acesso ao ContaCRM</h2>
                  <p className="text-xs text-slate-400">
                    Entre com seu e-mail corporativo e senha cadastrada
                  </p>
                </div>
              </div>

              {error && (
                <div className="mb-4 p-3 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">
                  {error}
                </div>
              )}

              <form onSubmit={handlePrimarySubmit} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    E-mail de acesso
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="usuario@escritorio.com"
                      className="w-full pl-9 pr-3 py-2.5 bg-slate-950 border border-slate-800 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Senha
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••••••"
                      className="w-full pl-9 pr-10 py-2.5 bg-slate-950 border border-slate-800 rounded-lg text-sm text-white focus:outline-none focus:border-emerald-500 font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                >
                  <UserCheck className="w-4 h-4" />
                  {loading ? 'Validando credenciais...' : 'Entrar'}
                </button>
              </form>
            </>
          ) : (
            <>
              <div className="flex items-center gap-3 mb-5">
                <div className="w-10 h-10 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
                  <Smartphone className="w-5 h-5" />
                </div>
                <div>
                  <h2 className="text-lg font-bold text-white">Verificação em Duas Etapas</h2>
                  <p className="text-xs text-slate-400">{email}</p>
                </div>
              </div>

              {error && (
                <div className="mb-4 p-3 rounded-lg bg-rose-500/15 border border-rose-500/40 text-rose-200 text-xs">
                  {error}
                </div>
              )}

              <form onSubmit={handleVerify2fa} className="space-y-4">
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    Código de 6 dígitos do aplicativo autenticador
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="000000"
                    className="w-full px-4 py-3 bg-slate-950 border border-slate-800 rounded-lg text-center font-mono text-xl tracking-[0.35em] text-emerald-400 focus:outline-none focus:border-emerald-500"
                  />
                  <p className="mt-2 text-xs text-slate-400">
                    Digite o código temporário exibido no seu aplicativo autenticador ou utilize o
                    código de demonstração abaixo.
                  </p>
                </div>

                {demoTotpCode && (
                  <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-between">
                    <div className="text-xs text-emerald-200">
                      Modo Demo ativo — código rápido:{' '}
                      <strong className="font-mono">{demoTotpCode}</strong>
                    </div>
                    <button
                      type="button"
                      onClick={() => setTotpCode(demoTotpCode)}
                      className="text-xs font-semibold text-emerald-300 hover:text-white underline cursor-pointer"
                    >
                      Preencher
                    </button>
                  </div>
                )}

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setPreSessionToken(null);
                      setError(null);
                    }}
                    className="px-4 py-2.5 rounded-lg border border-slate-700 text-slate-300 hover:bg-slate-800 text-xs font-semibold cursor-pointer"
                  >
                    Voltar
                  </button>
                  <button
                    type="submit"
                    disabled={loading || totpCode.length < 6}
                    className="flex-1 py-2.5 px-4 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white font-semibold text-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {loading ? 'Verificando código...' : 'Confirmar e Entrar'}
                  </button>
                </div>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
