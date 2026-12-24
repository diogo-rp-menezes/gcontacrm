# ContaCRM — Gestão Contábil, Automação Fiscal e Portal do Cliente

Sistema de CRM operacional **Enterprise** para escritórios de contabilidade com **Portal do Cliente unificado**, **Cofre Digital de Documentos**, **Solicitações com SLA e Chat/Videoconferência WebRTC**, **Agenda Fiscal em 3 Níveis de Visibilidade**, **Caixa de Entrada Inteligente (PDF + SHA-256)**, **Modelos de Documentos configuráveis** e **Versão Mobile-First PWA** focada em interação rápida escritório ↔ cliente.

## Arquitetura 100% Nativa

- **Backend**: Node.js + Express 4 + WebSocket (`ws`) + SQLite (`better-sqlite3` em modo WAL, **38 tabelas**).
- **Frontend**: React 19 + Vite 8 + Tailwind CSS v4 + Recharts + Dedicated Web Worker + Service Worker (`public/push-sw.js`) + PWA (`public/manifest.webmanifest`).
- **Motor de Documentos & Automação Fiscal**: Leitura nativa de PDFs reais (fontes CID/ToUnicode da Caixa FGTS Digital, Receita Federal DARF/DAS e sistemas de folha) com **`pdfjs-dist`**, anti-duplicidade **SHA-256**, casamento por CNPJ completo/alfanumérico RFB 2026 e **CNPJ Raiz (8 dígitos)**, e régua preventiva em **2 estágios**.
- **Segurança**: Senhas `scrypt`, 2FA TOTP RFC 6238 com QR Code local, JWT HS256 (15 min) + Refresh Token rotativo (7 dias) com gestão de sessões, `helmet`, `express-rate-limit`, filtro de uploads Multer, criptografia `AES-256-GCM` em repouso (`totp_secret`, `smtp_pass`, `whatsapp_api_key` e `whatsapp_access_token`) e `audit_logs` imutável via triggers SQLite.
- **Comunicação & Subsistemas Nativos**: Relatórios PDF 1.4, feeds iCalendar RFC 5545 (`VEVENT`/`VTODO`), **SMTP com Wizard Gmail + anexos PDF**, **WhatsApp plugável (Evolution API v2 / Meta Cloud API / `wa.me`) com proteção anti-ban** (proibido em lote nos Comunicados; cadência 4–8s e máx. 10/lote na Caixa de Entrada), Scheduler interno de rotinas fiscais/SLA, Web Push RFC 8030/8291 (VAPID) e Blueprint de deploy gratuito no Render (`render.yaml`).

## Documentação Completa

Consulte o índice completo em [docs/README.md](./docs/README.md):
- **[Manual do Usuário e Roteiro de Validação (8 Cenários Reais)](./docs/manual-usuario/README.md)**
- [01 — Documentação Técnica e Arquitetural](./docs/01-DOCUMENTACAO-TECNICA.md)
- [02 — Documentação Funcional e Regras de Negócio](./docs/02-DOCUMENTACAO-FUNCIONAL.md)
- [03 — Evolução Histórica, Análise Crítica e Roadmap](./docs/03-ANALISE-CRITICA-E-MELHORIAS.md)
- [04 — Manual Passo a Passo de Testes Funcionais e Técnicos](./docs/04-MANUAL-DE-TESTES-PASSO-A-PASSO.md)
- [05 — Agenda Fiscal (3 Níveis), Modelos de Documentos e Caixa de Entrada](./docs/05-AGENDA-FISCAL-MODELOS-E-CAIXA-DE-ENTRADA.md)
- [06 — Versão Mobile-First PWA e Deploy Gratuito no Render](./docs/06-MOBILE-PWA-E-DEPLOY-RENDER.md)
- [Arquivo Histórico / Documentos Legados (`docs/legacy/`)](./docs/legacy/README.md)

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
npm test             # Suíte completa (domínio + fiscal + matcher + E2E + hardening)
npm run build        # Build de produção do frontend em dist/
npm start            # Iniciar servidor (em produção defina NODE_ENV=production e JWT_SECRET)
npm run clean        # Remover artefatos de build (multiplataforma)
```
