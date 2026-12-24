# Documentação Oficial — ContaCRM (Remix ContaCRM)

Bem-vindo à base documental técnica, funcional, arquitetural e histórica do **ContaCRM** — plataforma integrada de **Gestão Operacional para Escritórios de Contabilidade**, **Automação Fiscal & Leitura de Documentos** e **Portal do Cliente (Desktop + Mobile PWA)**, construída sob uma arquitetura **100% Nativa e Autossuficiente**.

---

## Índice da Documentação Ativa

- **[Manual do Usuário e Roteiro de Validação por Rotinas Reais (`docs/manual-usuario/`)](./manual-usuario/README.md)**
  - Guia prático em 4 jornadas (**Gestor**, **Fechamento Fiscal & DP**, **Atendimento/Cofre/Mobile PWA** e **Portal do Cliente/Segurança**) com **8 cenários reais** passo a passo e checkboxes para aprender e homologar todo o sistema.

1. **[01 — Documentação Técnica e Arquitetural](./01-DOCUMENTACAO-TECNICA.md)**
   - Arquitetura Full-Stack TypeScript (`Express 4` + `React 19` + `Vite 8` + `better-sqlite3` WAL + `ws`), modelo de dados (**38 tabelas SQLite**), segurança (Scrypt, JWT, TOTP RFC 6238, AES-256-GCM, RBAC e Multi-Tenant), protocolo tempo real (`/ws` + WebRTC), motores nativos (PDF 1.4, `pdfjs-dist`, iCalendar RFC 5545, SMTP/Gmail com anexos, WhatsApp Evolution/Meta Cloud com guardrails anti-ban, Scheduler, Web Push VAPID) e catálogo de endpoints REST (`/api/v1`).
2. **[02 — Documentação Funcional e Regras de Negócio](./02-DOCUMENTACAO-FUNCIONAL.md)**
   - Perfis de acesso, tela inicial parametrizável por colaborador, mapa completo dos módulos do escritório (agrupados em **Operação Diária**, **Comunicação** e **Gestão & Configurações**), **Portal do Cliente unificado** (sem poluição interna), rotas públicas (`/s/:token` e `/f/:slug`) e algoritmos críticos de domínio.
3. **[03 — Evolução Histórica, Análise Crítica e Roadmap](./03-ANALISE-CRITICA-E-MELHORIAS.md)**
   - **Linha do Tempo de Decisões (*O que era → Por que mudou → O que virou*)**, diagnóstico atual de dívidas técnicas remanescentes e roadmap futuro (PostgreSQL multi-nó, OCR para imagens escaneadas, decomposição de god-files e conectores externos).
4. **[04 — Manual Passo a Passo de Testes Funcionais e Técnicos](./04-MANUAL-DE-TESTES-PASSO-A-PASSO.md)**
   - Roteiro prático com checkboxes cobrindo boot limpo vs. seed, 2FA/sessões, SLA pause, WebRTC, Cofre do Cliente vs. Triagem do Escritório, Agenda Fiscal (3 níveis + filtro `due_month`), Modelos de Documentos com PDF real, Caixa de Entrada em Lote (SHA-256), Mobile PWA e checklist de produção.
5. **[05 — Agenda Fiscal (3 Níveis), Modelos de Documentos e Caixa de Entrada](./05-AGENDA-FISCAL-MODELOS-E-CAIXA-DE-ENTRADA.md)**
   - Guia aprofundado da nova arquitetura fiscal: separação `100% Interno` × `Guia de Imposto` × `Doc / Relatório`, régua em 2 estágios, `competence_offset`, `due_month`, execução manual/retificação, bloqueio dos 4 vazamentos ao cliente, motor `pdfjs-dist`, regras item a item (CNPJ Raiz 8 dígitos, meses por extenso, valores sem R$) e aprovação em lote na Caixa de Entrada.
6. **[06 — Versão Mobile-First PWA, Identidade Visual Enterprise e Deploy Render](./06-MOBILE-PWA-E-DEPLOY-RENDER.md)**
   - Arquitetura responsiva Mobile-First (`useIsMobile`, `MobileRequestsInbox`, `MobileRequestChat`, respostas rápidas, `manifest.webmanifest`, `push-sw.js`), Brand Kit Enterprise (`ContaCrmLogo` Camadas Ledger + 12 ícones SVG duotone) e guia de hospedagem gratuita no Render (`render.yaml`, `DEMO_AUTO_SEED`).

---

## Memória Histórica (`docs/legacy/`)

Documentos antigos que não refletem mais o estado atual do código são preservados em **[docs/legacy/README.md](./legacy/README.md)** com contexto explícito de **o que era, por que mudou e qual documento os substituiu**:
- [00 — Especificação Inicial AI Studio (pré-nativo)](./legacy/00-ESPECIFICACAO-INICIAL-AISTUDIO.md)
- [03 — Auditoria Pré-Hardening (Snapshot 19/12/2026)](./legacy/03-AUDITORIA-PRE-HARDENING-2026-12-19.md)

---

## Resumo Executivo do Projeto (Atualizado em Dez/2026)

| Dimensão | Estado Atual no Código |
| :--- | :--- |
| **Propósito** | CRM operacional contábil multi-departamento com automação fiscal/documental e Portal do Cliente Desktop + Mobile PWA |
| **Arquitetura** | Monólito Modular Full-Stack TypeScript (`Express 4` + `React 19` + `Vite 8` + `better-sqlite3` WAL + `ws`) |
| **Persistência** | SQLite local (`data/contacrm.db`, **38 tabelas**) + Storage plugável (`local` ou S3/R2/MinIO SigV4) |
| **Leitura de PDFs** | `pdfjs-dist` (Mozilla, JS puro, suporte completo a CID/ToUnicode) + anti-duplicidade **SHA-256** + matcher fiscal puro |
| **Autenticação & Segurança** | `scrypt` + 2FA TOTP RFC 6238 + JWT 15 min + Refresh rotativo 7d + `AES-256-GCM` em repouso + `audit_logs` imutável + RBAC estrito |
| **Comunicação Externa** | SMTP/Gmail (Wizard 3 passos + anexos PDF) + WhatsApp plugável (**Evolution API v2** / **Meta Cloud API** / `wa.me`) com proteção anti-ban |
| **Hospedagem Demo** | Blueprint `render.yaml` pronto para Render Free com `DEMO_AUTO_SEED=true` e suporte a **Secret Files (`.env`)** |

---

## Contas de Demonstração (`npm run db:seed`)

Por padrão, o banco nasce **100% limpo** (`0 usuários`, `demo_mode = 0`), exibindo a tela de **Configuração Inicial**. Para testes locais com dados prontos, rode `npm run db:seed` (senha `ContaCRM@2026`, PIN 2FA `123456`):

| Perfil | Nome | E-mail | Tela Inicial Padrão (`auto`) |
| :--- | :--- | :--- | :--- |
| **Admin + Gerente Fiscal** | Marina Souza | `marina@escritorio.com` | Painel Operacional (`dash`) |
| **Analista Fiscal** | Carlos Lima | `carlos@escritorio.com` | Agenda Fiscal → Calendário (`cal`) |
| **Gerente Contábil** | Paula Reis | `paula@escritorio.com` | Painel Operacional (`dash`) |
| **Gerente DP** | João Alves | `joao@escritorio.com` | Painel Operacional (`dash`) |
| **Cliente (Simples)** | Padaria Pão Quente | `contato@paoquente.com` | Início do Portal (`dash`) |
| **Cliente (Presumido)** | Tech Soluções Digitais | `fin@techsd.com` | Início do Portal (`dash`) |
| **Cliente (MEI / CPF)** | Ana Beatriz Fontes | `ana@design.com` | Início do Portal (`dash`) |
