# ContaCRM — Gestão Contábil e Portal do Cliente

Sistema de CRM operacional para escritórios de contabilidade com **Portal do Cliente**, **Cofre Digital de Documentos** com controle granular de permissões e triagem, **Solicitações de Serviços com SLA**, **Chat e Videoconferência WebRTC em tempo real**, **Formulários Nativos** e **Calendário/Automação de Obrigações Fiscais**.

## Arquitetura 100% Nativa

- **Backend**: Node.js + Express 4 + WebSocket (`ws`) + SQLite (`better-sqlite3` em modo WAL, 36 tabelas).
- **Frontend**: React 19 + Vite + Tailwind CSS v4 + Recharts + Dedicated Web Worker + Service Worker.
- **Segurança**: Senhas `scrypt`, 2FA TOTP RFC 6238 com QR Code local, JWT HS256 (15 min) + Refresh Token rotativo (7 dias) com gestão de sessões, `helmet`, `express-rate-limit`, filtro de uploads Multer, criptografia `AES-256-GCM` em repouso (`totp_secret` e `smtp_pass`) e `audit_logs` imutável via triggers SQLite.
- **Subsistemas Nativos**: Relatórios PDF 1.4, feeds iCalendar RFC 5545 (`VEVENT`/`VTODO`), SMTP + Caixa de Saída local, Scheduler interno de rotinas fiscais/SLA e Web Push RFC 8030/8291 (VAPID).

## Documentação Completa

Consulte o índice detalhado em [docs/README.md](./docs/README.md):
- [01 — Documentação Técnica e Arquitetural](./docs/01-DOCUMENTACAO-TECNICA.md)
- [02 — Documentação Funcional e Regras de Negócio](./docs/02-DOCUMENTACAO-FUNCIONAL.md)
- [03 — Análise Crítica, Pontos Fortes e Roadmap](./docs/03-ANALISE-CRITICA-E-MELHORIAS.md)

## Execução Local

```bash
# 1. Instalar dependências
npm install --legacy-peer-deps

# 2. Copiar variáveis de ambiente
cp .env.example .env

# 3. Iniciar servidor unificado (API REST + WS /ws + Vite HMR)
#    O banco nasce 100% limpo (0 usuários, demo_mode=0) exibindo a tela de Configuração Inicial.
npm run dev

# (Opcional) Popular base com dados fictícios de demonstração para testes locais:
npm run db:seed

# (Opcional) Limpar completamente a base para deixá-la pronta para produção:
npm run db:reset
```

## Scripts Disponíveis

```bash
npm run dev          # Servidor de desenvolvimento (http://localhost:3000) — base limpa por padrão
npm run db:seed      # Popular dados fictícios de demonstração (bloqueado em produção sem --force)
npm run db:reset     # Limpar todos os dados e deixar o banco pronto para Configuração Inicial
npm run db:pg-schema # Exportar DDL PostgreSQL 15+ a partir do schema canônico
npm run lint         # Verificação de tipos TypeScript (tsc --noEmit)
npm test             # Suíte completa (domínio + E2E + hardening)
npm run build        # Build de produção do frontend em dist/
npm start            # Iniciar servidor (em produção defina NODE_ENV=production e JWT_SECRET)
npm run clean        # Remover artefatos de build (multiplataforma)
```
