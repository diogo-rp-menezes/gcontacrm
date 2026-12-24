# 03 — Evolução Histórica, Análise Crítica e Roadmap

Este documento registra a **memória evolutiva do ContaCRM** (*O que era → Por que mudou → O que virou*), os **pontos fortes atuais** e o **roadmap real de próximos passos**.

> Para consultar o diagnóstico técnico original anterior ao ciclo de hardening (19/12/2026), veja o arquivo preservado em [docs/legacy/03-AUDITORIA-PRE-HARDENING-2026-12-19.md](./legacy/03-AUDITORIA-PRE-HARDENING-2026-12-19.md).

---

## 1. Linha do Tempo de Evolução (O que era → Por que mudou → O que virou)

### Marco 0 — Da Especificação AI Studio para Arquitetura 100% Nativa
- **O que era**: Proposta inicial ([docs/legacy/00-ESPECIFICACAO-INICIAL-AISTUDIO.md](./legacy/00-ESPECIFICACAO-INICIAL-AISTUDIO.md)) prevendo NestJS + PostgreSQL + Redis/BullMQ + Google Workspace (OIDC, Drive Proxy, Chat, Meet).
- **Por que mudou**: Dependência de APIs pagas/externas e complexidade de provisionamento dificultavam a operação autônoma de escritórios contábeis.
- **O que virou**: Monólito modular 100% nativo em TypeScript (`Express 4` + `React 19` + `SQLite WAL` + `ws`/WebRTC + Cofre próprio + TOTP RFC 6238 + PDF 1.4 + iCalendar RFC 5545).

### Marco 1 — Hardening de Produção e Confiabilidade (Fases P0 a P3 — 19/12/2026)
- **O que era**: Protótipo funcional com falhas de sinalização WebRTC, SLA sem pausa real, `demo_mode = 1` padrão, sem `helmet`/rate-limit, consultas N+1 e bundle único de `1,67 MB`.
- **Por que mudou**: Necessidade de prontidão para produção, segurança LGPD e performance.
- **O que virou**:
  - **P0**: WebRTC corrigido, exclusão/visibilidade recursiva no Cofre, `JWT_SECRET` fail-fast, `access_token` 15 min, `helmet`, `express-rate-limit`, `server/upload.ts`, `nextProtocol()` atômico.
  - **P1**: Pausa real de SLA (`WAITING_CLIENT`), feriados nacionais brasileiros, índices SQLite + fim de N+1, `AES-256-GCM` em repouso (`server/crypto.ts`) e `audit_logs` imutável via triggers.
  - **P2**: Validação `zod`, roteamento por URL (`src/lib/router.ts`), `React.lazy()` (-80% no bundle inicial) e CI GitHub Actions.
  - **P3**: Scheduler em background (`server/scheduler.ts`), Web Push real VAPID (`server/webPush.ts`), Storage plugável Local/S3 (`server/storage.ts`) e isolamento Multi-Tenant (`office_id`).

### Marco 2 — Mobile-First PWA, Identidade Enterprise e Demo na Nuvem (22–23/12/2026)
- **O que era**: Interface puramente desktop sem fluxo rápido no celular, ícone genérico e execução apenas local.
- **Por que mudou**: A interação diária escritório ↔ cliente nas solicitações acontece majoritariamente pelo celular, e havia necessidade de demonstração online gratuita sem cartão de crédito.
- **O que virou**:
  - **Mobile PWA** (`manifest.webmanifest`, `push-sw.js`, `MobileRequestsInbox`, `MobileRequestChat`, respostas rápidas).
  - **Identidade Visual Enterprise** (logo vetorial *Camadas Ledger*, 12 ícones SVG duotone em `EnterpriseIcons.tsx`, ilustrações exclusivas de Login e Cofre).
  - **Blueprint Render Free** (`render.yaml` com `DEMO_AUTO_SEED=true`).

### Marco 3 — Reestruturação Fiscal, Modelos de Documentos & Caixa de Entrada (23/12/2026)
- **O que era**:
  - Obrigações internas do escritório (`eSocial`, `DCTF`, `PGDAS`) vazavam na visão do cliente junto com impostos.
  - O Cofre do Cliente exibia `Fila de Triagem`, `Pendências por Cliente` e KPIs internos da equipe.
  - A Agenda Fiscal acumulava 6 abas (obrigações, tarefas, alertas, regras, caixa de entrada, modelos) e filtrava por `competence` (mostrando Janeiro quando o usuário escolhia Dezembro).
  - Analistas abriam no Painel Operacional em vez de abrir direto no Calendário de trabalho.
  - Botões duplicados `+ Gerar Competência` e `Executar Régua`.
- **Por que mudou**: Alinhamento rigoroso com a operação real de um escritório contábil (separação estrita escritório × cliente, automação de leitura de guias/folha/holerites reais e eliminação de redundâncias de UX).
- **O que virou**:
  - **Visibilidade em 3 níveis** (`100% Interno`, `Guia de Imposto`, `Doc / Relatório`), recorrência real + `competence_offset`, tarefas únicas com anexo e **bloqueio dos 4 vazamentos ao cliente**.
  - **Régua em 2 estágios**: cliente só recebe lembrete de imposto **após** publicação e enquanto não pago.
  - **Navegação limpa**:
    - Agenda Fiscal sem abas redundantes, filtrada por **Mês de Vencimento (`due_month`)** e botão único idempotente **`Sincronizar Mês`**.
    - **Caixa de Entrada Inteligente** (`/caixa-entrada`) como rotina própria em *Operação Diária* (lote de até 30 arquivos + `pdfjs-dist` + SHA-256 + aprovação em lote).
    - **Regras Fiscais & Modelos** (`/regras-fiscais`) em *Gestão & Configurações* (modal em 2 colunas com visualizador de PDF salvo + construtor de identificadores item a item cobrindo **CNPJ Raiz 8 dígitos**, **meses por extenso** e **valores sem R$**).
    - **Notificações** sempre em lista cronológica acessível pelo sino `🔔` no topo.
    - **Cofre do Cliente** abrindo direto nas Pastas do Cofre; **Portal do Cliente** unificado com *Impostos & Guias* (`Baixar PDF`, `Marcar Pago`, `Comprovante`) e *Documentos Entregues*.
    - **Tela Inicial e Visualização da Agenda parametrizáveis** por colaborador em *Equipe e CRC* (padrão automático: Analista → Agenda Fiscal/Calendário; Gestor → Painel Operacional/Matriz).

---

## 2. Dívidas Técnicas Remanescentes (Estado Real Atual)

| Prioridade | Tema | Diagnóstico Atual | Caminho Recomendado |
| :--- | :--- | :--- | :--- |
| **Média** | **Modularização de "God Files"** | `server/routes/office.ts` (~6.000 linhas) e `server/routes/clients.ts` (~4.000 linhas) concentram múltiplos domínios. | Extrair sub-roteadores temáticos seguindo o padrão já iniciado em `server/routes/office/audit.ts` (ex.: `office/fiscal.ts`, `office/smartInbox.ts`, `office/team.ts`). |
| **Média** | **OCR para PDFs Escaneados (Imagem)** | `pdfjs-dist` lê 100% dos PDFs digitais (texto/CID/ToUnicode), mas PDFs digitalizados como imagem pura (foto/scanner sem camada de texto) retornam texto vazio. | Integrar OCR opcional (`tesseract.js` ou serviço externo opt-in) quando `extractedText.length === 0`. |
| **Baixa** | **Estado Servidor no Frontend** | Chamadas `api.*` gerenciadas por componente com cache leve (`queryCache.ts`). | Evoluir gradualmente para `@tanstack/react-query` conforme o volume de telas crescer. |
| **Baixa** | **Escala Horizontal Multi-Nó** | SQLite WAL atende com folga um escritório inteiro (até dezenas de milhares de registros), mas limita réplicas horizontais simultâneas. | Ativar adaptador PostgreSQL usando o DDL já exportável via `npm run db:pg-schema`. |

---

## 3. Roadmap Futuro Sugerido

1. **Refatoração Modular das Rotas**: quebrar `office.ts` em `office/fiscal.ts`, `office/smartInbox.ts`, `office/team.ts` e `office/departments.ts`.
2. **OCR Fallback na Caixa de Entrada**: suporte automático para guias/comprovantes escaneados como imagem.
3. **Conectores Contábeis Externos (Opt-in)**: consulta automática de CNPJ/CNAE/QSA na Receita Federal e captura automática de certidões negativas (CND).
4. **PostgreSQL + S3/R2 em Produção Multi-Tenant**: para operação SaaS com múltiplos escritórios em escala horizontal.
