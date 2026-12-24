> **[DOCUMENTO LEGADO — SNAPSHOT DE 19/12/2026]**
> - **O que era**: Auditoria inicial identificando bugs de WebRTC, pausa de SLA, segurança (`demo_mode`, `helmet`, rate-limit, criptografia em repouso) e índices SQLite.
> - **Por que mudou**: **Todos os itens P0, P1, P2 e P3 descritos neste snapshot foram implementados e validados.** O arquivo foi preservado aqui para rastreabilidade histórica.
> - **O que virou**: Substituído pelo documento vivo [docs/03-ANALISE-CRITICA-E-MELHORIAS.md](../03-ANALISE-CRITICA-E-MELHORIAS.md).

# 03 — Análise Crítica, Pontos Fortes e Roadmap de Melhorias

Este documento consolida o diagnóstico técnico, arquitetural, funcional e de segurança realizado sobre o código-fonte atual do **ContaCRM**, servindo como guia de engenharia para os próximos ciclos de desenvolvimento.

---

## 1. Pontos Fortes do Projeto Atual

1. **Riqueza e Coerência do Domínio Contábil Brasileiro**:
   - O sistema não é um CRUD genérico: modela com precisão problemas reais de escritórios contábeis brasileiros — **carteira multi-departamental com titular e substituto** (`client_assignments`), **acesso temporário automático** durante cobertura de férias/demandas, suporte antecipado ao **CNPJ Alfanumérico padrão RFB 2026** (`src/lib/domain.ts:49-86`), controle de validade de **CRC** da equipe, **QSA** com mascaramento de CPF, **Score de Saúde 360°** da carteira, **Matriz Fiscal** por regime tributário e fluxo completo de **triagem documental e pendências**.
2. **Arquitetura 100% Autossuficiente (Zero Dependência Externa Obrigatória)**:
   - Toda a pilha roda localmente em um único processo (`tsx server.ts`) com zero configuração externa obrigatória: TOTP RFC 6238 com QR Code local, feeds iCalendar RFC 5545 (`VEVENT` e `VTODO`), geração nativa de relatórios PDF 1.4, salas de compartilhamento com PIN `scrypt`, formulários públicos e Caixa de Saída de e-mails com fallback transparente quando SMTP não está configurado.
3. **Excelente Separação das Regras Puras de Negócio em `src/lib/`**:
   - Os 22 módulos de regras de domínio (`domain.ts`, `clientHealth.ts`, `fiscalSchedule.ts`, `slaAnalytics.ts`, `auditHub.ts`, `securitySessions.ts`, `clientOnboarding.ts`, `documentTriage.ts`, `formTriage.ts`, `requestsBoard.ts`, etc.) foram escritos como funções puras e determinísticas, compartilhadas entre frontend e backend e acompanhadas por **22 arquivos de testes unitários** + **1 suíte E2E abrangente** (`server/flows.test.ts`).
4. **Segurança Aplicada na Camada de Dados (Defense-in-Depth no Escopo)**:
   - O isolamento entre `admin`, `manager`, `employee` (escopo restrito) e `client_user` é aplicado consistentemente no backend (`getAccessibleClientsScope`, `canAccessRequest`, `canAccessObligation`) **e** nos broadcasts WebSocket (`server/realtime.ts` filtra `is_internal`, presença da equipe e eventos de outros departamentos para usuários sem permissão).
5. **Governança Operacional e UX Corporativa Madura**:
   - Trilha de auditoria transversal com diff `Antes/Depois` e redação automática de chaves sensíveis (`redactSensitiveAuditData`), suporte a `Idempotency-Key`, erros padronizados em **RFC 7807 (`application/problem+json`)**, `Command Palette (Ctrl+K)`, atalhos de teclado, Modo Foco, ações em lote em quase todas as filas e gestão de sessões ativas com revogação remota.

---

## 2. Bugs Reais e Inconsistências Funcionais Identificadas

### 2.1 [CRÍTICO] Quebra de Contrato na Sinalização WebRTC da Sala de Reunião
- **Localização**: `src/components/MeetingRoomModal.tsx:44, 156-220` vs. `server/realtime.ts:342-423` e `server/routes/requests.ts:204-240`.
- **Causa Raiz**:
  1. `MeetingRoomModal.tsx:44` resolve o identificador da sala como `request.meeting_room_id || "sala-" + request.protocol.toLowerCase()`, mas `mapRequestRow()` (`server/routes/requests.ts:204-214`) expõe o código agendado em `request.meeting.room_code` (sem popular `meeting_room_id` na raiz). Com isso, `canJoinMeetingRoom()` (`server/realtime.ts:50`) falha na busca `WHERE meeting_room_code = ?`.
  2. Mesmo quando o código coincide, o servidor WebSocket (`server/realtime.ts`) emite payloads com a chave `room_code`, lista `peers` (`{ peer_id, user_id, name, role }`), eventos com **underscore** (`meeting:peer_joined`, `meeting:peer_left`) e remetente `from_name`; já o modal React (`MeetingRoomModal.tsx:165-218`) verifica `msg.room_id === roomId`, lê `msg.participants`, `peer.user_name`, `msg.from_user_name`, `msg.sender_name`, escuta eventos com **hífen** (`meeting:peer-joined`, `meeting:peer-left`) e não trata `meeting:error`.
  3. Além disso, `realtimeClient.send()` (`src/lib/realtime.ts:106-110`) descarta silenciosamente pacotes se o socket ainda estiver em `CONNECTING` no momento em que o modal abre.
- **Impacto**: Participantes não conseguem completar a negociação SDP/ICE P2P nem trocar mensagens no chat interno da videochamada.

### 2.2 [ALTO] Pausa de SLA (`WAITING_CLIENT`) Não Congela nem Estende o `due_at`
- **Localização**: `src/lib/domain.ts:157-170` e `server/routes/requests.ts:1836-2000`.
- **Causa Raiz**: Enquanto o chamado está em `WAITING_CLIENT`, `computeSlaStatus()` exibe visualmente `'paused'`. Contudo, o banco não registra `sla_paused_at` / `paused_ms` e, quando o chamado retorna para `IN_PROGRESS`, `due_at` permanece inalterado.
- **Impacto**: Se o cliente demorar 4 dias para responder uma solicitação cujo SLA era de 3 dias, assim que o contador retomar o atendimento o chamado passa instantaneamente para **SLA Vencido (`late`)**, penalizando injustamente os indicadores de conformidade do departamento.

### 2.3 [ALTO] Arquivos Órfãos em Disco na Exclusão de Pastas e Visibilidade Não-Recursiva
- **Localização**: `server/routes/clients.ts:2652-2657` e `server/routes/clients.ts:2733-2780`.
- **Causa Raiz**:
  - Em `DELETE /documents/:docId`, o código remove `row.storage_name` apenas do item alvo. Se `docId` for uma **pasta** (`is_folder = 1`), `storage_name` é `null` e o `DELETE FROM documents WHERE id = ?` aciona `ON DELETE CASCADE` no SQLite, apagando os registros filhos do banco **sem remover os arquivos físicos correspondentes em `data/uploads/`** (vazamento permanente de disco). O mesmo ocorre ao excluir registros em cascata.
  - Em `PATCH /documents/:docId/visibility`, a propagação `UPDATE documents SET client_visible = ? WHERE parent_folder_id = ?` atinge apenas 1 nível de filhos diretos, deixando subpastas aninhadas com visibilidade divergente.

### 2.4 [MÉDIO] Periodicidade Trimestral/Anual e Feriados Ignorados na Geração Fiscal
- **Localização**: `server/db.ts:1183-1239` e `src/lib/domain.ts:293-363`.
- **Causa Raiz**: Embora `ObligationTemplate` possua `frequency: 'monthly' | 'quarterly' | 'yearly'` em `due_rule_json` (ex.: IRPJ/CSLL trimestral, ECF/DASN anual), `syncObligationsForClients()` e `generateObligationsForClient()` ignoram `rule.frequency` e instanciam todos os templates ativos em todos os meses. Adicionalmente, `adjustToBusinessDay()` considera apenas sábados e domingos, sem tabela de feriados nacionais/estaduais/municipais.

### 2.5 [MÉDIO] Duplicidade e Divergência em `getClientPermissions()`
- **Localização**: `server/db.ts:1150-1181` vs. `server/routes/clients.ts:173-197`.
- **Causa Raiz**: Existem duas implementações homônimas para clientes sem linha explícita em `client_permissions`: `server/db.ts` assume `can_upload: true` (usado em `office.ts`), enquanto `server/routes/clients.ts` assume `can_upload: false` (usado nas rotas do cofre).

### 2.6 [MÉDIO] Condição de Corrida na Geração de Protocolos (`nextProtocol`)
- **Localização**: `server/db.ts:1474-1487` e `server/routes/requests.ts:1360`.
- **Causa Raiz**: `nextProtocol()` executa `SELECT protocol ... ORDER BY protocol DESC LIMIT 1` **fora** da transação de inserção. Sob concorrência ou múltiplos processos, duas requisições podem calcular o mesmo `AAAA-NNNNNN` e falhar com erro de constraint `UNIQUE(protocol)`.

### 2.7 [MÉDIO] Web Push Limitado à Aba Aberta/Segundo Plano (Sem Disparo RFC 8030 Server-Side)
- **Localização**: `server/db.ts:60-69`, `server/routes/office.ts:3304-3510`, `src/lib/pushManager.ts`.
- **Causa Raiz**: O backend persiste `push_subscriptions` e gera uma chave pública VAPID efêmera em memória caso `VAPID_PUBLIC_KEY` não esteja definida (invalidando inscrições a cada restart e sem persistir/usar `VAPID_PRIVATE_KEY` para enviar pacotes Web Push criptografados ao endpoint do navegador). Na prática, as notificações do SO dependem do `pushNotification.worker.ts` fazendo polling enquanto pelo menos uma aba do navegador estiver aberta.

---

## 3. Auditoria de Segurança e Conformidade LGPD

| Severidade | Achado de Segurança | Localização | Recomendação Técnica |
| :--- | :--- | :--- | :--- |
| **Crítica** | **Segredo JWT Hardcoded por Fallback** | `server/auth.ts:7-8` | Caso `JWT_SECRET` não esteja definido em produção (`NODE_ENV === 'production'`), abortar o boot do servidor (fail-fast). Em desenvolvimento, gerar/persistir segredo aleatório local em `data/.jwt_secret` conforme prometido no `.env.example`. |
| **Crítica** | **Fallback de Auto-Login Admin no Cliente HTTP + `demo_mode` Ativo por Padrão** | `src/lib/api.ts:166-182`, `server/db.ts:109` | `recoverSessionSingleton()` tenta logar automaticamente como `'marina@escritorio.com'` com `skip_2fa: true` ao receber `401`. Embora o servidor bloqueie se `demo_mode = 0`, `demo_mode` nasce `DEFAULT 1` no schema! Desativar `demo_mode` por padrão fora de ambiente demo e remover o fallback de auto-login admin do bundle cliente. |
| **Alta** | **WebSocket Não Verifica Revogação de Sessão (`refresh_tokens.revoked`) + Access Token de 7 Dias** | `server/auth.ts:105`, `server/realtime.ts:248-264` | Reduzir `access_token` para **15 minutos** (mantendo `refresh_token` em 7 dias) e validar `payload.sid` contra `refresh_tokens.revoked = 0` no handshake WebSocket, além de desconectar sockets ativos no momento da revogação de sessão/troca de senha. |
| **Alta** | **Ausência de Rate Limiting e Proteção Brute-Force** | `server.ts`, `server/routes/auth.ts`, `server/routes/clients.ts:3571` | Adicionar rate limiting por IP e por conta em `/auth/login`, `/auth/2fa/verify` (bloqueio temporário após 5 tentativas), `/public/shares/:token` (proteção contra força bruta no PIN) e `/public/forms/:slug/submit`. |
| **Alta** | **Upload de Arquivos Sem Validação de Tipo MIME / Extensão Perigosa** | `server/routes/clients.ts:96-105`, `server/routes/requests.ts:68-77` | Implementar `fileFilter` no Multer + inspeção de magic bytes bloqueando executáveis e scripts ativos (`.exe`, `.bat`, `.cmd`, `.ps1`, `.html`, `.svg` com JS inline) e forçar `X-Content-Type-Options: nosniff` nos downloads. |
| **Média** | **Vazamento de JWT e PIN em Query Strings de Download** | `server/auth.ts:220`, `src/lib/api.ts:835, 920` | Substituir `?token=<jwt>` e `?passcode=<pin>` em URLs de download por tickets descartáveis de uso único (TTL 30s) ou download via `fetch` com header `Authorization` + `Blob` (padrão já existente em `downloadFileFromEndpoint`). |
| **Média** | **Segredos (`totp_secret`, `smtp_pass`) e PII (`cpf`) em Texto Puro no SQLite + `audit_logs` Mutável** | `server/db.ts:88, 106, 202, 559` | Cifrar `totp_secret` e `smtp_pass` em repouso com `AES-256-GCM` derivado de chave mestra (`ENCRYPTION_KEY`) e criar triggers SQLite `BEFORE UPDATE` / `BEFORE DELETE` em `audit_logs` para garantir imutabilidade forense (LGPD/compliance). |
| **Baixa** | **Ausência de Headers HTTP de Segurança (CSP, HSTS, Frameguard)** | `server.ts:19-23` | Configurar `helmet` (CSP restritiva, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`) e política explícita de CORS. |

---

## 4. Arquitetura de Código, Performance e Developer Experience (DX)

### 4.1 Decomposição de "God Files" (Monólitos Internos)
O crescimento acelerado de funcionalidades concentrou milhares de linhas em poucos arquivos:
- **Backend**: `server/routes/clients.ts` (**4.082 linhas**), `server/routes/office.ts` (**4.022 linhas**), `server/routes/requests.ts` (**2.594 linhas**), `server/routes/nativeHub.ts` (**2.268 linhas**), `server/db.ts` (**1.375 linhas**).
- **Frontend**: `Client360Panel.tsx` (**1.376 linhas**), `DocumentsView.tsx` (**1.370 linhas**), `RequestChatView.tsx` (**1.345 linhas**), `NativeFormsView.tsx` (**1.197 linhas**), `NativeHubView.tsx` (**1.190 linhas**), `TeamHubView.tsx` (**1.138 linhas**), `OperationsViews.tsx` (**1.132 linhas**).
- **Impacto**: Dificulta code review, aumenta conflitos de merge em equipe, acopla SQL cru diretamente aos handlers HTTP e impede code-splitting eficiente no bundle frontend.

### 4.2 Gargalos de Consulta (N+1), Paginação e Índices SQLite
- **Consultas N+1 em Listagens**:
  - `GET /clients` executa `loadClientAssignments(id)` individualmente para cada cliente retornado;
  - `GET /requests` executa `loadRequestSubmissions(id)` para cada chamado listado;
  - `GET /forms` (`mapNativeFormRow`) executa **4 queries síncronas por formulário**;
  - `GET /departments` (`computeDepartmentMetricsMap`) varre **toda a tabela `requests` em memória** a cada chamada;
  - `GET /office/overview` carrega **todas as linhas de `documents`** em memória para somar bytes e contagens.
- **Índices Ausentes**: Apenas 2 índices explícitos (`idx_share_events_share_created` e `idx_onboarding_steps_client_sort`) foram declarados além das PKs/UNIQUEs. Faltam índices compostos em `requests(client_id, status)`, `requests(department_id, status, due_at)`, `requests(assignee_id, status)`, `messages(request_id, created_at)`, `documents(client_id, parent_folder_id)`, `notifications(user_id, read_at, created_at DESC)` e `audit_logs(created_at DESC, actor_user_id)`.
- **Paginação**: Listagens principais retornam coleções inteiras sem paginação server-side (`limit`/`offset` ou cursor), o que degradará a latência quando o escritório ultrapassar milhares de chamados/documentos.

### 4.3 Estado e Roteamento no Frontend
- **Ausência de Router Baseado em URL**: A navegação depende de `useState<string>('dash')` em `App.tsx`. Atualizar a página (`F5`) volta sempre para `dash`, o botão "Voltar" do navegador sai da aplicação e não é possível compartilhar links profundos como `/clientes/:id` ou `/solicitacoes/:protocolo`.
- **Gerenciamento de Cache/Server-State**: Chamadas `api.*` são disparadas manualmente em `useEffect` por componente sem cache compartilhado, deduplicação ou invalidação declarativa (papel ideal para `@tanstack/react-query`).

### 4.4 Higiene de Dependências, Scripts e Artefatos Legados
- **Limpeza do `package.json`**:
  - Remover pacotes não utilizados: `firebase`, `@google/genai`, `motion`, `autoprefixer`.
  - Mover `@types/better-sqlite3`, `@types/multer`, `@types/nodemailer`, `@types/qrcode` e `@types/ws` de `dependencies` para `devDependencies`.
  - Adicionar scripts `"test": "tsx --test src/lib/*.test.ts server/flows.test.ts"` e substituir `"clean": "rm -rf dist server.js"` por comando multiplataforma compatível com Windows (`node -e "fs.rmSync('dist',{recursive:true,force:true})"`).
- **Padronização de Imports nos Testes**: `src/lib/domain.test.ts` importa `./domain.ts`, enquanto os outros 21 testes omitem a extensão `.ts`, falhando no `node --test` nativo do Node 22 sem `tsx`.
- **Limpeza de Repositório**: Atualizar `README.md` (ainda contém template genérico do AI Studio citando `GEMINI_API_KEY`), adicionar `.aistudio/` e `data/` ao `.gitignore` e remover/mover `public/assets/aistudio/` para fora da pasta pública servida estaticamente em produção.

---

## 5. Roadmap Priorizado de Evolução (Plano de Continuidade)

```mermaid
flowchart LR
    P0["Fase P0 — Estabilização & Segurança\n(Semana 1–2)\nBugs críticos + Hardening Auth/Upload"] --> P1["Fase P1 — Integridade de Negócio & Performance\n(Semana 3–4)\nSLA Pause real + Feriados/Frequência + Índices/N+1"]
    P1 --> P2["Fase P2 — Modularização & DX\n(Semana 5–7)\nRefatoração Repository/Service + Router + CI"]
    P2 --> P3["Fase P3 — Escala & Novos Recursos\n(Semana 8+)\nJobs agendados + Web Push real + Integrações Contábeis"]
```

### Fase P0 — Correções Críticas e Hardening de Segurança (Concluído ✅)
1. ✅ **Sinalização WebRTC (`MeetingRoomModal.tsx` ↔ `server/realtime.ts`)**: Payload unificado (`room_code`, `peers`, `meeting:peer_joined`, `meeting:peer_left`, `from_name`), tratamento de `meeting:error` e fila de envio no `realtimeClient` antes do `auth:ok`.
2. ✅ **Exclusão Recursiva e Visibilidade de Pastas no Cofre**: CTE recursiva (`WITH RECURSIVE`) removendo binários filhos via `storageProvider` e propagando `client_visible` em toda a subárvore.
3. ✅ **Hardening de Produção**: `JWT_SECRET` fail-fast em produção, `demo_mode = 0` forçado em produção, remoção do fallback de auto-login admin em `src/lib/api.ts`, revogação de sessão verificada no `/ws` com desconexão imediata, `access_token` de 15 min, `helmet`, `express-rate-limit` (RFC 7807 `429`) e filtro de segurança `server/upload.ts`.
4. ✅ **Unificação e Atomicidade**: `getClientPermissions()` unificado em `server/db.ts` (`can_upload: false` por padrão) e `nextProtocol()` atômico via tabela `protocol_counters` dentro de transação `IMMEDIATE`.

### Fase P1 — Completude Funcional e Otimização de Banco (Concluído ✅)
1. ✅ **Pausa Real de SLA em `WAITING_CLIENT`**: Colunas `sla_paused_at` e `sla_paused_total_ms` + `computeSlaTransition()` aplicados em `PATCH /requests/:id`, `POST /requests/bulk` e retomada automática por resposta do cliente.
2. ✅ **Motor Fiscal Completo**: `frequency` (`monthly`, `quarterly`, `yearly`) e `due_months` aplicados em `syncObligationsForClients()` e `generateObligationsForClient()`, com calendário de feriados nacionais brasileiros (`getBrazilianNationalHolidays()`) em `addBusinessDays` e `adjustToBusinessDay`.
3. ✅ **Índices SQLite, Fim de N+1 e Paginação**: 10 índices compostos criados, batch loaders (`loadClientAssignmentsMap`, `loadRequestSubmissionsMap`) e paginação padronizada `{ data, meta: { total, page, per_page, total_pages } }`.
4. ✅ **Criptografia em Repouso e Imutabilidade de Auditoria**: `server/crypto.ts` (`AES-256-GCM`) protegendo `totp_secret`, `pending_totp_secret` e `smtp_pass`, além de triggers append-only (`BEFORE UPDATE` / `BEFORE DELETE`) em `audit_logs`.

### Fase P2 — Refatoração Arquitetural, Testes em CI e UX de Navegação (Concluído ✅)
1. ✅ **Validação `zod` & Modularização**: Middleware `server/validation.ts` (`validateBody` com RFC 7807 `422`) aplicado em `/auth/login`, `/auth/2fa/verify`, `/requests/bulk`, `PATCH /requests/:id` e `/tenants`, e extração do sub-roteador `server/routes/office/audit.ts`.
2. ✅ **Roteamento URL e Code-Splitting no Frontend**: Roteamento semântico via History API (`src/lib/router.ts` + `src/App.tsx`) com suporte a Voltar/Avançar e deep-links, além de `React.lazy()` em 14 views/modais (redução de 80% no bundle JS inicial: `1.667 kB` → `329,8 kB`).
3. ✅ **Higiene de Tooling e CI**: `package.json` limpo, scripts multiplataforma (`test`, `clean`, `build`), `README.md` atualizado e pipeline GitHub Actions em `.github/workflows/ci.yml` executando TypeScript + 134 testes + build.

### Fase P3 — Automação Assíncrona, Web Push Real, Storage & Multi-Tenant (Concluído ✅)
1. ✅ **Scheduler Nativo em Background**: `server/scheduler.ts` rodando sincronização fiscal, automações, alertas deduplicados de SLA e limpeza de `refresh_tokens`/`idempotency_keys` expirados.
2. ✅ **Servidor Web Push RFC 8030/8291 Real**: `server/webPush.ts` com chaves VAPID persistidas em `data/.vapid_keys.json`, respeito a horário de silêncio e poda automática de inscrições expiradas (`404`/`410`).
3. ✅ **Object Storage & Isolamento Multi-Tenant**: `server/storage.ts` (Local Disk + S3/R2/MinIO SigV4) integrado a uploads, downloads e exclusões; tabela `tenants`, `/api/v1/tenants` e isolamento estrito por `office_id` em `canAccessClient`, `canAccessRequest`, `writeAuditLog`, listagens de clientes, solicitações e auditoria.
4. 🔜 **Horizonte Futuro (Opcional)**: Adaptador PostgreSQL/Prisma para escala multi-nó horizontal, migração de estado servidor para `@tanstack/react-query` e conectores externos de consulta CNPJ/CNAE e captura automática de guias/certidões.
