# 01 — Documentação Técnica e Arquitetural

## 1. Visão Geral da Arquitetura

### 1.1 Evolução Arquitetural: Especificação Original vs. Implementação Real
No diretório `public/assets/aistudio/` existem artefatos históricos da concepção inicial (`ContaCRM___Modelo_de_dados_e_API_REST_v1_5d0785c1.md` e `contacrm-openapi_0293b6f0.yaml`) que previam NestJS + PostgreSQL + Redis + integrações acopladas ao Google Workspace (Google OIDC, Google Drive Proxy, Google Chat, Google Meet e Google Forms).

**Na implementação real do repositório**, o sistema foi integralmente reengenheirado para uma **Arquitetura 100% Nativa, Autossuficiente e Zero-Cloud-Lock-in**:
- **Autenticação e 2FA**: Substituiu Google OIDC por autenticação própria com `scrypt`, TOTP RFC 6238 nativo com geração local de QR Code (`qrcode`) e gestão completa de sessões por dispositivo.
- **Cofre Digital de Documentos**: Substituiu Google Drive por armazenamento local controlado (`data/uploads/` + metadados SQLite), com RBAC granular por cliente, triagem/revisão (`PENDING_REVIEW`, `APPROVED`, `REJECTED`), controle de pendências documentais e salas públicas de compartilhamento com PIN (`scrypt`), expiração, limite de acessos e telemetria de eventos.
- **Formulários Nativos**: Substituiu Google Forms por motor próprio de criação de formulários (`native_forms`), página pública `/f/:slug`, fila de triagem e conversão de respostas em solicitações de serviço.
- **Chat e Presença em Tempo Real**: Substituiu Google Chat por servidor WebSocket nativo (`/ws`) com salas por protocolo, indicadores de digitação, notas internas invisíveis ao cliente (`is_internal`), presença online da equipe e feed operacional em tempo real.
- **Videoconferência e Agenda**: Substituiu Google Meet e Google Calendar por salas WebRTC P2P sinalizadas via WebSocket (`MeetingRoomModal.tsx`) e geração nativa de feeds/convites iCalendar RFC 5545 (`VEVENT` e `VTODO`).
- **Comunicação e Relatórios**: Motor híbrido SMTP (`nodemailer`, com Wizard Gmail, remoção automática de espaços da Senha de App e envio de **PDFs em anexo**), conector unificado de **WhatsApp** (`server/whatsappService.ts` — **Evolution API v2** via `/message/sendText` e `/message/sendMedia` Base64, **Meta WhatsApp Cloud API Graph v21.0** e fallback `wa.me`) com **proteções anti-ban**, Caixa de Saída unificada (`outbox_emails`), templates com variáveis e gerador nativo de relatórios **PDF 1.4 em binário puro**.

---

### 1.2 Diagrama de Arquitetura de Containers e Componentes

```mermaid
flowchart TB
    subgraph Client["Navegador Web (SPA React 19 + Tailwind v4)"]
        UI["App.tsx & 49 Componentes UI"]
        DomainLib["Camada Pura de Domínio (src/lib/*.ts)"]
        ApiClient["Cliente HTTP REST + Auto-Refresh (src/lib/api.ts)"]
        WsClient["Cliente WebSocket + WebRTC (src/lib/realtime.ts)"]
        PushMgr["BackgroundPushManager (src/lib/pushManager.ts)"]
        WebWorker["Dedicated Web Worker (pushNotification.worker.ts)"]
        SW["Service Worker (/push-sw.js)"]
    end

    subgraph Server["Processo Node.js Unificado (server.ts — Porta 3000)"]
        ExpressApp["Express 4 HTTP Server (/api/v1)"]
        ViteMW["Vite Dev Middleware (dev) / Static dist/ (prod)"]
        WSS["WebSocket Server (server/realtime.ts — /ws)"]
        AuthMW["Auth & RBAC Middleware (server/auth.ts + totp.ts)"]
        Routes["Módulos de Rotas REST\n(auth | clients | requests | office | nativeHub)"]
        NativeSvc["Serviços Nativos (server/nativeServices.ts)\nScrypt | QR TOTP | RFC 5545 .ics | PDF 1.4 | SMTP/Outbox"]
        DataLayer["Camada SQLite & Escopo (server/db.ts + seed.ts)"]
    end

    subgraph Storage["Persistência Local & Integrações Opcionais"]
        SQLite[("SQLite WAL\ndata/contacrm.db\n(36 Tabelas)")]
        FS[("Filesystem\ndata/uploads/\n(Binários Multer)")]
        SMTP["Servidor SMTP Externo\n(Opcional)"]
        TURN["STUN / TURN ICE\n(Opcional)"]
    end

    UI --> DomainLib
    UI --> ApiClient
    UI --> WsClient
    UI --> PushMgr
    PushMgr <--> WebWorker
    PushMgr <--> SW

    ApiClient -- "REST JSON / Multipart\nBearer JWT" --> ExpressApp
    WebWorker -- "Polling /notifications?unread_only=1" --> ExpressApp
    WsClient <-->|"JSON Frames + Sinalização WebRTC"| WSS

    ExpressApp --> ViteMW
    ExpressApp --> AuthMW --> Routes
    Routes --> NativeSvc
    Routes --> DataLayer
    Routes --> DomainLib
    WSS --> AuthMW
    WSS --> DataLayer
    DataLayer -- "Listeners de Notificação\ne Atividade" --> WSS

    DataLayer --> SQLite
    Routes --> FS
    NativeSvc -. "Envio Real quando configurado" .-> SMTP
    UI -. "Mídia P2P Áudio/Vídeo/Tela" .-> TURN
```

---

## 2. Stack Tecnológica e Estrutura de Diretórios

### 2.1 Stack Efetivamente Utilizada
- **Runtime & Servidor**: Node.js (ESM `"type": "module"`), executado via `tsx server.ts`, Express `^4.21.2`, `ws` `^8.23.1`, `multer` `^2.5.0`.
- **Banco de Dados**: `better-sqlite3` `^13.2.0` síncrono com `PRAGMA journal_mode = WAL` e `PRAGMA foreign_keys = ON`.
- **Criptografia & Segurança**: `node:crypto` nativo (`scryptSync`, `createHmac('sha256')`, `createHmac('sha1')` para TOTP RFC 6238, `timingSafeEqual`, `randomUUID`, `createECDH('prime256v1')`), `qrcode` `^1.5.4`.
- **E-mail**: `nodemailer` `^10.6.3` com fallback automático em SQLite (`outbox_emails`).
- **Frontend**: React `^19.0.1`, Vite `^8.3.0`, Tailwind CSS v4 (`@tailwindcss/vite`), `lucide-react` (ícones), `recharts` (gráficos de desempenho e SLA em `DashboardView.tsx` e `SlaPerformanceSection.tsx`), fontes locais `@fontsource` (`Plus Jakarta Sans`, `Public Sans`, `JetBrains Mono`).
- **Testes**: `node:test` + `node:assert/strict` (22 arquivos unitários em `src/lib/*.test.ts` e 1 suíte E2E de integração HTTP+WS em `server/flows.test.ts`).

> **Nota sobre dependências ociosas no `package.json`**: Os pacotes `firebase`, `@google/genai`, `motion` e `autoprefixer` estão declarados no `package.json`, mas **não possuem nenhum `import` no código-fonte** (resquícios do template inicial do AI Studio).

### 2.2 Organização de Diretórios
```text
remix-contacrm/
├── server.ts                         # Entrypoint HTTP + montagem /api/v1 + Vite/Static + WebSocket /ws
├── server/
│   ├── api.ts                        # Agregador dos 5 roteadores REST e listeners DB -> WebSocket
│   ├── auth.ts                       # JWT HS256 (access/pre_2fa), rotação de refresh_tokens, requireAuth/requireRoles, RFC 7807
│   ├── db.ts                         # Conexão SQLite, DDL das 36 tabelas, migrações incrementais, RBAC/escopo, automação fiscal
│   ├── totp.ts                       # Implementação pura RFC 4648 (Base32) e RFC 6238 (TOTP HMAC-SHA1)
│   ├── nativeServices.ts             # Scrypt, QR DataURL, geradores .ics (VEVENT/VTODO), CSV, SMTP/Outbox c/ anexo e gerador PDF 1.4
│   ├── whatsappService.ts            # Conector WhatsApp (Evolution API v2 + Meta Cloud API + wa.me), normalização BR e envio de PDF Base64
│   ├── realtime.ts                   # Servidor WebSocket (/ws): presença, salas de solicitação, digitação, salas WebRTC
│   ├── seed.ts                       # Seed idempotente e reset de demonstração completo
│   ├── flows.test.ts                 # Testes E2E cobrindo fluxos REST + WebSocket (2.925 linhas)
│   └── routes/
│       ├── auth.ts                   # Login, 2FA, refresh, logout, perfil de segurança, sessões ativas, rotação TOTP/iCal
│       ├── clients.ts                # Clientes, Visão 360°, QSA, carteira, cofre, triagem, pendências, shares, onboarding, CSV
│       ├── requests.ts               # Catálogo de tipos, solicitações, lote, PDF, chat, anexos, reuniões WebRTC
│       ├── office.ts                 # Departamentos, equipe/CRC, templates fiscais, obrigações, tarefas, push, auditoria, dashboards
│       └── nativeHub.ts              # Hub de comunicação/config, diagnósticos, provisionamento de pastas, outbox, forms públicos/triagem
├── public/
│   ├── push-sw.js                    # Service Worker de notificações em segundo plano e deep-linking
│   └── assets/aistudio/              # Artefatos estáticos legados da fase de prototipação
└── src/
    ├── main.tsx / index.css          # Bootstrap React 19 e configuração visual Tailwind v4
    ├── App.tsx                       # Shell principal, navegação, atalhos globais, tema claro/escuro/auto, modo foco
    ├── types/crm.ts                  # Contratos TypeScript compartilhados entre frontend e backend (1.802 linhas)
    ├── workers/
    │   └── pushNotification.worker.ts # Dedicated Web Worker para polling assíncrono de notificações
    ├── lib/                          # 24 módulos puros de regras de negócio + 22 suítes *.test.ts + clientes HTTP/WS/Push
    └── components/                   # 49 componentes React (Views, Painéis 360°, Inspetores, Modais, Barras em Lote)
```

---

## 3. Modelo de Dados Completo (36 Tabelas SQLite)

O esquema é inicializado e migrado de forma idempotente em `initSchema()` (`server/db.ts:79-745`), utilizando `CREATE TABLE IF NOT EXISTS` combinado com `ensureColumn()` (`PRAGMA table_info`) para evolução sem perda de dados em bancos já existentes.

### 3.1 Diagrama Entidade-Relacionamento (Núcleo de Domínio)

```mermaid
erDiagram
    users ||--o| employees : "1:0..1 vínculo interno"
    users ||--o{ client_users : "1:N acesso portal"
    users ||--o{ refresh_tokens : "1:N sessões"
    users ||--o{ notifications : "1:N alertas"
    users ||--o| notification_preferences : "1:1 prefs"
    users ||--o{ push_subscriptions : "1:N endpoints"

    departments ||--o{ employees : "1:N lotação"
    employees |o--o{ departments : "gerencia (manager_id)"
    departments ||--o{ request_types : "1:N serviços"
    departments ||--o{ client_assignments : "1:N carteira"

    clients ||--o{ client_users : "1:N usuários portal"
    clients ||--o{ client_partners : "1:N QSA"
    clients ||--o{ client_assignments : "1:N responsáveis/depto"
    clients ||--|| client_permissions : "1:1 RBAC cofre"
    clients ||--o{ client_notes : "1:N notas internas"
    clients ||--o{ client_onboarding_steps : "1:N checklist"

    clients ||--o{ documents : "1:N cofre"
    documents |o--o{ documents : "auto-relação pastas"
    clients ||--o{ document_pendencies : "1:N cobrança doc"
    documents |o--o{ document_pendencies : "resolve"
    clients ||--o{ document_shares : "1:N links externos"
    document_shares ||--o{ document_share_events : "1:N telemetria"

    native_forms ||--o{ request_types : "vinculado a"
    native_forms ||--o{ form_submissions : "1:N respostas"

    clients ||--o{ requests : "1:N chamados"
    request_types ||--o{ request_type_fields : "1:N campos dinâmicos"
    request_types ||--o{ requests : "tipifica"
    requests ||--o{ request_attachments : "1:N anexos"
    requests ||--o{ messages : "1:N chat/notas"
    requests ||--o{ request_events : "1:N timeline"

    obligation_templates ||--o{ client_obligations : "gera por competência"
    clients ||--o{ client_obligations : "1:N calendário"
    client_obligations ||--o{ obligation_reminders : "1:N lembretes"
    client_obligations |o--o{ fiscal_tasks : "gera tarefa"
    email_templates |o--o{ outbox_emails : "formata"
    clients |o--o{ outbox_emails : "destinatário"
```

### 3.2 Catálogo das 36 Tabelas por Domínio

#### A. Identidade, Sessões e Configuração do Escritório (3 tabelas)
1. **`users`**: Contas autenticáveis (`id`, `email` UNIQUE, `name`, `password_hash` em formato `scrypt$salt$hash`, `role` IN `admin|employee|client_user`, `totp_enabled`, `totp_secret`, `pending_totp_secret`, `ical_token`, `status`, `last_login_at`).
2. **`refresh_tokens`**: Controle de sessões por dispositivo (`token_hash` SHA-256 PK, `session_id`, `user_id`, `ip`, `user_agent`, `device_label`, `last_active_at`, `expires_at`, `revoked`, `revoked_at`, `revoked_reason`).
3. **`office_config`**: Registro singleton (`id = 'default'`) com dados do escritório, assinatura de e-mail, credenciais SMTP opcionais (`smtp_pass` AES-256-GCM), configuração WhatsApp (`whatsapp_provider`, `whatsapp_base_url`, `whatsapp_instance`, `whatsapp_api_key` AES-256-GCM, `whatsapp_phone_number_id`, `whatsapp_access_token` AES-256-GCM), `ical_token` global, `demo_mode` e `demo_totp_code`.

#### B. Estrutura Organizacional e Equipe (2 tabelas)
4. **`departments`**: Áreas do escritório (`code`, `name` UNIQUE, `description`, `color`, `sla_target_pct`, `manager_id`, `active`).
5. **`employees`**: Colaboradores internos (`user_id`, `department_id`, `role_title`, `crc_number`, `crc_uf`, `crc_status` IN `ACTIVE|PENDING|EXPIRED|NOT_REQUIRED`, `crc_expires_at`, `absent`, `absence_reason`, `absence_until`, `max_concurrent`, `view_all_scope`, `last_assigned_at`, `active`).

#### C. Carteira de Clientes, QSA, Notas e Onboarding (8 tabelas)
6. **`clients`**: Cadastro fiscal completo (`document_type` IN `CNPJ|CPF`, `document` UNIQUE suportando CNPJ alfanumérico de 14 posições, `legal_name`, `trade_name`, `tax_regime` IN `MEI|SIMPLES|PRESUMIDO|REAL|PF`, `company_size`, `legal_nature`, `main_cnae`, `secondary_cnaes`, `state_registration`, `municipal_registration`, `opened_at`, `email`, `phone`, `address_json`, `notes`, `status`).
7. **`client_users`**: Vínculo N:1 entre contas `client_user` e `clients` (`is_primary`).
8. **`client_partners`**: Quadro de Sócios e Administradores / QSA (`name`, `cpf`, `role`, `share_pct`).
9. **`client_assignments`**: Matriz de responsabilidade departamental (`UNIQUE(client_id, department_id)` com `employee_id` titular e `backup_employee_id` substituto).
10. **`client_permissions`**: Permissões finas do cliente no cofre (`can_view`, `can_upload`, `can_create_folder`, `can_delete`).
11. **`client_notes`**: Anotações internas categorizadas (`geral`, `fiscal`, `financeiro`, `risco`, `alinhamento`) com suporte a fixação (`pinned`).
12. **`client_onboarding_steps`**: Checklist de implantação de novos clientes por categoria (`DOCUMENTOS`, `ACESSOS`, `FISCAL`, `CONTRATO`, `PORTAL`) e departamento dono.
13. **`client_import_batches`**: Histórico auditável de importações de clientes em lote via CSV.

#### D. Cofre Digital de Documentos, Triagem e Compartilhamento Externo (4 tabelas)
14. **`documents`**: Árvore hierárquica de pastas (`is_folder = 1`, `mime_type = 'inode/directory'`) e arquivos (`storage_name` em `data/uploads/`), visibilidade (`client_visible`), classificação (`category`, `competence`) e fluxo de revisão (`review_status` IN `PENDING_REVIEW|APPROVED|REJECTED`, `review_note`, `reviewed_by`).
15. **`document_pendencies`**: Solicitações formais de envio documental cobradas do cliente (`OPEN`, `SUBMITTED`, `RESOLVED`), vinculáveis ao documento enviado (`linked_document_id`).
16. **`document_shares`**: Links externos tokenizados (`/s/:token`) por cliente ou pasta específica, com papel `reader|writer`, expiração (`expires_at`), limite de acessos (`max_accesses`), PIN opcional (`passcode_hash` via `scrypt`) e revogação.
17. **`document_share_events`**: Log dedicado de segurança dos links públicos (`VIEW`, `DOWNLOAD`, `UPLOAD`, `DENIED_PIN`, `EXPIRED_ATTEMPT`, `CREATED`, `UPDATED`, `RENEWED`, `REVOKED`, `REACTIVATED`).

#### E. Formulários Nativos de Coleta (2 tabelas)
18. **`native_forms`**: Definição de formulários dinâmicos (`slug` UNIQUE, `title`, `questions_json` suportando `SHORT_TEXT`, `PARAGRAPH`, `MULTIPLE_CHOICE`, `CHECKBOX`, `DROPDOWN`, `DATE`).
19. **`form_submissions`**: Respostas recebidas em `/f/:slug` ou dentro de solicitações, com fila de triagem (`NEW`, `IN_REVIEW`, `CONVERTED`, `ARCHIVED`) e vínculo opcional com `client_id` e `request_id`.

#### F. Catálogo de Serviços, Solicitações, Chat e Reuniões (6 tabelas)
20. **`request_types`**: Catálogo de serviços por departamento (`code`, `name`, `instructions`, `sla_days`, `default_priority`, `client_visible`, `native_form_id`, `active`).
21. **`request_type_fields`**: Campos personalizados do tipo de serviço (`text`, `textarea`, `number`, `date`, `file`, `select`, `checkbox`, `required`, `options_json`, `validation_json`).
22. **`requests`**: Chamados operacionais com `protocol` sequencial anual (`AAAA-NNNNNN`), `status` (`OPEN`, `IN_PROGRESS`, `WAITING_CLIENT`, `DONE`, `CANCELLED`), `priority`, `due_at`, `data_json`, `type_snapshot_json` (congela o schema do tipo no ato da abertura) e metadados de reunião WebRTC (`meeting_room_code`, `meeting_title`, `meeting_starts_at`, `meeting_duration_min`, `meeting_external_url`).
23. **`request_attachments`**: Anexos enviados no chamado, sincronizados automaticamente com o cofre do cliente (`document_id`).
24. **`messages`**: Mensagens do chat da solicitação, com flag `is_internal` para notas internas exclusivas da equipe contábil.
25. **`request_events`**: Trilha cronológica imutável de eventos da solicitação (`created`, `assigned`, `reassigned`, `status_changed`, `message`, `attachment`, `meeting`, `meeting_cancelled`, `form_submitted`).

#### G. Calendário Fiscal, Obrigações e Automação (4 tabelas)
26. **`obligation_templates`**: Regras de obrigações acessórias e tributos (`code` UNIQUE, `scope` IN `FEDERAL|ESTADUAL|MUNICIPAL|TRABALHISTA`, `jurisdiction`, `department_id`, `due_rule_json`, `regimes_json`, `reminder_days_before`, `reminder_channels_json`, `auto_task_days_before`).
27. **`client_obligations`**: Instâncias mensais por cliente (`UNIQUE(client_id, template_id, competence)`, `due_date`, `status` IN `pending|done|late`, `done_at`, `done_by`).
28. **`obligation_reminders`**: Registro de lembretes preventivos disparados por canal (`email`, `whatsapp`).
29. **`fiscal_tasks`**: Tarefas internas geradas automaticamente pela régua fiscal ou manualmente (`TODO`, `IN_PROGRESS`, `DONE`; `NORMAL`, `HIGH`, `URGENT`; `routing_reason`).

#### H. Comunicação, Notificações, Push, Idempotência e Auditoria (7 tabelas)
30. **`email_templates`**: Modelos de comunicados por categoria com contador de uso (`usage_count`) e interpolação `{{variavel}}`.
31. **`outbox_emails`**: Histórico completo de envios (`smtp_sent`, `outbox_stored`, `failed`), permitindo operação offline/local e reenvio individual ou em lote.
32. **`notifications`**: Caixa de entrada in-app por usuário (`read_at`, `archived_at`, `entity_type`, `entity_id`).
33. **`notification_preferences`**: Preferências finas de alerta por usuário, incluindo janela de silêncio (`quiet_hours_start`/`end`), filtro por categoria e intervalo de polling do Worker.
34. **`push_subscriptions`**: Inscrições Web Push VAPID (`endpoint`, `p256dh`, `auth`).
35. **`audit_logs`**: Trilha de auditoria transversal com snapshots `before_json` e `after_json`, IP e User-Agent.
36. **`idempotency_keys`**: Cache de respostas para cabeçalho `Idempotency-Key` em `POST /api/v1/requests`.

---

## 4. Segurança, Autenticação e Controle de Acesso (RBAC + Escopo)

### 4.1 Fluxo de Autenticação em Duas Etapas e Gestão de Sessões
1. **Etapa 1 (`/api/v1/auth/login`)**: Valida e-mail, status ativo (do usuário e da empresa vinculada, se `client_user`) e senha via `crypto.scryptSync` + `crypto.timingSafeEqual` (`server/nativeServices.ts:18-32`).
2. **Desafio 2FA**: Se `users.totp_enabled = 1`, emite um JWT curto `typ: 'pre_2fa'` com TTL de **300 segundos (5 min)** sem criar sessão definitiva.
3. **Etapa 2 (`/api/v1/auth/2fa/verify`)**: Verifica o código de 6 dígitos contra o segredo Base32 do usuário via RFC 6238 (`window = ±1` passo de 30s em `server/totp.ts:97-123`). Caso `office_config.demo_mode = 1`, também aceita `demo_totp_code` em tempo constante.
4. **Emissão e Rotação de Sessão**: Gera um `session_id` UUID, um JWT `typ: 'access'` (contendo `sub` e `sid`) e um `refresh_token` aleatório de 32 bytes cujo hash SHA-256 é gravado em `refresh_tokens` junto com IP, User-Agent e `device_label` parseado (`src/lib/securitySessions.ts`).
5. **Revogação Imediata**: A cada requisição HTTP autenticada, `requireAuth` (`server/auth.ts:217-274`) valida a assinatura HMAC-SHA256 do JWT **e** consulta `refresh_tokens` pelo `sid` para garantir que a sessão não foi revogada remotamente nem invalidada por troca de senha (`POST /me/security/password` revoga automaticamente todas as outras sessões ativas do usuário).

### 4.2 Modelo Híbrido RBAC + Escopo Dinâmico de Carteira
O controle de autorização opera em **duas camadas complementares** (`server/db.ts:1044-1148` e `src/lib/domain.ts:963-1047`):

| Perfil / Condição | Escopo de Visibilidade (`hasUnrestrictedAccess`) | Regras de Acesso a Clientes, Solicitações, Documentos e Obrigações |
| :--- | :--- | :--- |
| **`admin`** | **Irrestrito** | Acesso total a todos os registros, configurações do escritório, gestão de departamentos/equipe, auditoria global e reset demo. |
| **`employee` com `is_manager = true`** *(titular de `departments.manager_id`)* | **Irrestrito** | Visão gerencial transversal de toda a carteira do escritório, redistribuição de carga, triagem, criação de tipos e templates fiscais. |
| **`employee` com `view_all_scope = 1`** | **Irrestrito (Leitura/Operação)** | Flag explícita por colaborador permitindo visão ampla de todos os clientes sem privilégios administrativos de `admin`. |
| **`employee` padrão (Escopo Restrito)** | **Restrito à Carteira + Demandas Ativas** | Só enxerga clientes onde é **titular ou substituto** em `client_assignments` (`portfolioIds`) **OU** clientes com solicitação aberta (`status NOT IN ('DONE','CANCELLED')`) ou tarefa fiscal pendente (`status != 'DONE'`) atribuída a ele (`temporaryIds` — acesso temporário revogado automaticamente ao concluir o chamado!). |
| **`client_user`** | **Isolado na Própria Empresa** | Enxerga exclusivamente registros do seu `client_id`. Notas internas (`messages.is_internal = 1`), documentos internos (`documents.client_visible = 0`), presença da equipe e logs de auditoria são filtrados na camada de banco/API e no WebSocket. |

---

## 5. Protocolo Tempo Real (`/ws`), WebRTC e Notificações Push

### 5.1 Servidor WebSocket (`server/realtime.ts`)
Montado no mesmo servidor HTTP na rota `/ws`:
- **Handshake de Autenticação**: Conexões não autenticadas em até **10 segundos** são encerradas com código `4001`. O cliente envia `{ type: "auth", token: "<JWT>" }` e recebe `{ type: "auth:ok", peer_id, user_id, name }`.
- **Presença da Equipe (`team:presence`)**: Rastreada em memória (`clients` + `lastSeenByUserId`). Nunca é enviada a `client_user`; colaboradores restritos recebem apenas o próprio estado, enquanto gestores/admins recebem todos os `online_user_ids` e timestamps `last_seen`.
- **Feed Operacional Ao Vivo (`activity:created`)**: Disparado automaticamente por `writeAuditLog()` (`server/db.ts:910-943`) sempre que ocorre uma ação operacional da equipe, respeitando o isolamento por departamento para colaboradores restritos.
- **Salas de Solicitação (`request:join`, `request:leave`, `request:typing`)**: Valida `canAccessRequest()` antes de admitir o socket na sala. Transmite `request:presence`, `request:typing`, `message:created` (omitindo `is_internal` de sockets `client_user`) e `request:updated`.
- **Sinalização WebRTC (`meeting:join`, `meeting:leave`, `meeting:signal`, `meeting:chat`)**: Valida permissão na solicitação **e** janela de disponibilidade do agendamento via `evaluateMeetingAvailability()` (`src/lib/meetingSchedule.ts`: libera entrada 15 minutos antes do início até o término da duração configurada).

### 5.2 Arquitetura de Alertas em Segundo Plano (`PushManager` + `Web Worker` + `Service Worker`)
Para garantir alertas mesmo em ambientes locais/self-hosted sem gateway Web Push externo:
1. **Canal Instantâneo**: Eventos `notification:created` chegam via WebSocket em tempo real.
2. **Canal Resiliente em Background**: `src/workers/pushNotification.worker.ts` roda em thread separada fazendo polling incremental (`GET /api/v1/notifications?unread_only=1&since=<cursor>`) no intervalo configurado pelo usuário (5s a 120s, padrão 15s), sem bloquear a thread de UI e sem re-disparar notificações antigas na inicialização (`initialSeedOnly`).
3. **Filtragem Inteligente (`src/lib/pushLogic.ts`)**: Respeita preferências por categoria (`new_requests`, `messages`, `deadlines`, `documents`, `team`), modo `background_only` (`document.hidden`) e horário de silêncio (`quiet_hours`, inclusive faixas que cruzam meia-noite como `22:00`–`07:00`).
4. **Exibição no SO e Deep-Linking (`public/push-sw.js`)**: Aciona `ServiceWorkerRegistration.showNotification()` com botões de ação; ao clicar, foca a aba existente (via `postMessage('PUSH_NOTIFICATION_CLICK')`) ou abre `/?openRequest=<id>`.

---

## 6. Subsistemas Nativos Especializados (`server/nativeServices.ts`)

1. **Gerador Nativo PDF 1.4 (`buildRequestsReportPdfBuffer`, linhas 657-906)**: Constrói sintaticamente objetos PDF 1.4, tabelas de referência cruzada (`xref`), streams gráficos vetoriais (cabeçalho institucional `#0B132B` com faixa âmbar `#D97706`, cartões de KPIs na página 1, tabela zebrada multipágina A4 paisagem `842x595pt` e fontes Type1 `Helvetica`/`Helvetica-Bold` com codificação WinAnsi), zero dependências externas.
2. **Geradores RFC 5545 iCalendar (`.ics`)**:
   - `buildObligationsIcs`: Calendário fiscal com eventos de dia inteiro (`DTSTART;VALUE=DATE`) e alarme `VALARM` de 2 dias antes (`-P2D`), acessível por assinatura pública autenticada por token (`/api/v1/public/calendar/:token.ics`).
   - `buildMeetingIcs`: Convite `METHOD:REQUEST` com `ORGANIZER`, `ATTENDEE;RSVP=TRUE` e `VALARM` de 15 minutos (`-PT15M`).
   - `buildTasksVtodoIcs`: Exportação de tarefas fiscais no padrão `VTODO` compatível com Apple Reminders, Thunderbird e Nextcloud Tasks.
3. **Motor de E-mail Híbrido (`dispatchNativeEmail`, linhas 401-561)**: Resolve configuração SMTP priorizando variáveis de ambiente (`source: 'env'`) sobre banco de dados (`source: 'database'`). Se não houver SMTP configurado (`source: 'none'`), persiste integralmente a mensagem em `outbox_emails` com status `outbox_stored`, anexando assinatura padrão e permitindo auditoria e reenvio posterior.

---

## 7. Catálogo Consolidado da API REST (`/api/v1`)

Todas as respostas de erro seguem o padrão **RFC 7807 (`application/problem+json`)** contendo `{ type, title, status, detail, errors? }`.

| Domínio | Principais Endpoints (`/api/v1/...`) | Controle de Acesso |
| :--- | :--- | :--- |
| **Autenticação & Segurança Pessoal** (`server/routes/auth.ts`) | `GET /auth/demo-accounts`, `POST /auth/login` (alias `/auth/google`), `POST /auth/2fa/verify`, `POST /auth/refresh`, `POST /auth/logout`, `GET /me`, `GET /me/security`, `POST /me/security/password`, `GET /me/security/sessions`, `DELETE /me/security/sessions/:sessionId`, `POST /me/security/sessions/revoke-others`, `POST /me/security/2fa/rotate`, `POST /me/security/2fa/confirm`, `POST /me/security/2fa/toggle`, `POST /me/security/ical-token/rotate` | Públicos (`/auth/*`) e Autenticados (`/me/*`) |
| **Clientes, 360°, Carteira, Onboarding & CSV** (`server/routes/clients.ts`) | `GET,POST /clients`, `GET /clients/portfolio-health`, `GET,PUT,DELETE /clients/:id`, `GET /clients/:id/overview`, `GET,POST /clients/:id/notes`, `PATCH,DELETE /clients/:id/notes/:noteId`, `GET,POST /clients/:id/partners`, `DELETE /clients/:id/partners/:partnerId`, `PUT /clients/:id/assignments`, `GET,PUT /clients/:id/permissions`, `GET /onboarding/clients`, `GET /clients/:id/onboarding`, `POST /clients/:id/onboarding/steps`, `PATCH,DELETE /clients/:id/onboarding/steps/:stepId`, `POST /clients/:id/onboarding/apply-template`, `POST /clients/import/preview`, `POST /clients/import`, `GET /clients/import/batches` | Escopo de carteira (`admin`, `manager`, `employee`; leitura própria para `client_user`) |
| **Cofre Digital, Triagem, Pendências & Shares** (`server/routes/clients.ts`) | `GET /clients/:id/documents`, `POST /clients/:id/folders`, `POST /clients/:id/folders/bootstrap`, `POST /clients/:id/documents/upload`, `PATCH /documents/:docId/visibility`, `GET /documents/:docId/download`, `DELETE /documents/:docId`, `GET /clients/:id/document-audit`, `GET /documents/triage`, `PATCH /documents/:docId/review`, `POST /documents/bulk-review`, `GET,POST /document-pendencies`, `PATCH,DELETE /document-pendencies/:id`, `GET /shares`, `GET,PATCH,DELETE /shares/:shareId`, `POST /shares/:shareId/revoke`, `POST /shares/:shareId/reactivate`, `POST /shares/bulk-revoke`, `GET,POST /clients/:id/shares`, `POST /clients/:id/shares/preview`, `GET /public/shares/:token`, `GET /public/shares/:token/documents/:docId/download`, `POST /public/shares/:token/upload` | RBAC do escritório + `client_permissions` + rotas públicas `/public/shares/*` protegidas por token/PIN |
| **Tipos de Serviço, Solicitações, Chat & Reuniões** (`server/routes/requests.ts`) | `GET,POST /request-types`, `GET /request-types/:id/overview`, `PUT,DELETE /request-types/:id`, `POST /request-types/:id/duplicate`, `GET,POST /requests`, `POST /requests/bulk`, `GET /requests/report.pdf`, `GET,PATCH /requests/:id`, `POST /requests/:id/attachments`, `GET /requests/:id/attachments/:attId/download`, `GET,POST /requests/:id/messages`, `POST /requests/:id/form-submissions`, `POST,DELETE /requests/:id/meeting`, `GET /requests/:id/meeting/ice`, `GET /requests/:id/meeting.ics` | Escopo de carteira/participante + `Idempotency-Key` em `POST /requests` |
| **Departamentos, Equipe, Fiscal, Push, Auditoria & Dashboards** (`server/routes/office.ts`) | `GET,POST /departments`, `GET /departments/:id/overview`, `PUT,DELETE /departments/:id`, `GET,POST /employees`, `GET /employees/:id/overview`, `PUT,DELETE /employees/:id`, `POST /employees/:id/reset-password`, `POST /employees/:id/reassign`, `GET,POST /obligation-templates`, `PUT,DELETE /obligation-templates/:id`, `GET /obligations`, `POST /obligations/generate`, `POST /obligations/bulk`, `POST /obligations/run-automations`, `PATCH /obligations/:id`, `GET /obligations/export.ics`, `GET /public/calendar/:token.ics`, `GET /obligation-reminders`, `POST /obligations/:id/reminders`, `GET,POST /fiscal-tasks`, `PATCH,DELETE /fiscal-tasks/:id`, `GET /fiscal-tasks/export.ics`, `GET /fiscal-tasks/export.csv`, `GET /notifications`, `POST /notifications/:id/(read\|unread\|archive\|unarchive)`, `DELETE /notifications/:id`, `POST /notifications/(read-all\|clear-read\|bulk)`, `GET /push/config`, `PUT /push/preferences`, `POST,DELETE /push/subscriptions`, `POST /push/test`, `GET /audit-logs`, `GET /audit-logs/export`, `GET /audit-logs/:id`, `GET /dashboard`, `GET /client-dashboard` | Escopo por papel; `/audit-logs*` restrito a `admin`/`manager`; `/public/calendar/*.ics` via token |
| **Hub de Comunicados, Configurações, Templates & Formulários** (`server/routes/nativeHub.ts`) | `GET /office/overview`, `PUT /office/config`, `POST /office/smtp/test`, `POST /office/whatsapp/test`, `POST /office/diagnostics`, `POST /office/vault-provision/preview`, `POST /office/vault-provision`, `GET,POST /office/email-templates`, `PUT,DELETE /office/email-templates/:id`, `GET /office/outbox`, `POST /office/outbox/send`, `POST /office/outbox/bulk-send` *(apenas E-mail — WhatsApp bloqueado em lote)*, `POST /office/outbox/:id/resend`, `POST /office/outbox/bulk-resend`, `GET,POST /forms`, `PUT,DELETE /forms/:id`, `POST /forms/:id/duplicate`, `GET /forms/:id/submissions`, `GET /form-submissions`, `PATCH /form-submissions/:id/triage`, `POST /form-submissions/bulk-triage`, `POST /form-submissions/:id/convert-to-request`, `GET /public/forms/:slug`, `POST /public/forms/:slug/submit`, `POST /office/demo/reset` *(somente `admin`)* | Equipe interna (`admin`/`manager`/`employee`); `/office/config`, `/office/smtp/test` e `/office/whatsapp/test` restritos a `admin`/`manager`; rotas públicas `/public/forms/*` |
| **Agenda Fiscal Evoluída, Modelos de Documentos & Caixa de Entrada** (`server/routes/office.ts`) | `GET /obligations?due_month=AAAA-MM`, `POST /obligations/single`, `POST /obligations/:id/execute`, `POST /obligations/:id/client-payment`, `GET,POST /document-models`, `PUT,DELETE /document-models/:id`, `POST,GET /document-models/:id/sample`, `POST /document-models/test-extract`, `GET /smart-inbox`, `POST /smart-inbox/upload`, `PATCH,DELETE /smart-inbox/:id`, `POST /smart-inbox/:id/approve`, `POST /smart-inbox/approve-batch` | Equipe interna (`admin`/`manager`/`employee`); apenas `/obligations/:id/client-payment` e obrigações publicadas (`delivery_mode != 'internal' AND published_to_client_at IS NOT NULL`) são acessíveis a `client_user` |

---

## 9. Evoluções Arquiteturais Recentes (Dez/2026)

### 9.1 Expansão do Schema SQLite (36 → 38 Tabelas)
- **`document_models`**: catálogo de modelos de documentos (`code`, `name`, `doc_kind`, `department_id`, `linked_template_id`, `vault_folder_name`, `identifier_keywords_json`, `field_rules_json`, `sample_filename`, `sample_mime_type`, `sample_storage_name`, regexes opcionais).
- **`smart_inbox_items`**: fila de documentos recebidos em lote (`batch_id`, `original_filename`, `storage_name`, `file_sha256` indexado, `extracted_text_preview`, `matched_model_id`, `matched_client_id`, `matched_obligation_id`, `extracted_cnpj`, `extracted_competence`, `extracted_due_date`, `extracted_amount_cents`, `confidence_score`, `signals_json`, `status`).
- **Novas colunas retrocompatíveis (`ensureColumn`)**:
  - `obligation_templates`: `delivery_mode` (`internal` | `client_tax` | `client_doc`), `competence_offset` (`-1`, `0`, `-12`), `target_scope` (`by_regime` | `selected_clients`), `target_client_ids_json`, `vault_folder_name`, `client_reminder_days_before`.
  - `client_obligations`: `document_id`, `published_to_client_at`, `tax_amount_cents`, `client_paid_at`, `payment_receipt_document_id`, `completion_note`, `rectified_at`.
  - `employees`: `default_start_view` (`auto` | `dash` | `cal` | `reqs` | `docs` | `clients`), `default_fiscal_view` (`auto` | `calendar` | `matrix` | `list`).
  - `clients`: `notify_whatsapp_guides` (flag de preferência para pré-selecionar WhatsApp em entregas pontuais).
  - `outbox_emails`: `channel` (`email` | `whatsapp`) e `attachment_name` (nome do PDF anexado).
  - `office_config`: `whatsapp_provider` (`off` | `evolution_api` | `meta_cloud`), `whatsapp_base_url`, `whatsapp_instance`, `whatsapp_api_key` (AES-256-GCM), `whatsapp_phone_number_id`, `whatsapp_access_token` (AES-256-GCM).

### 9.3 Comunicação Multi-Canal (SMTP/Gmail + WhatsApp Evolution/Meta) com Guardrails Anti-Ban
- **Separação Ação × Configuração**: `NativeHubView.tsx` (`/comunicacao`) tornou-se **Comunicados** (100% operação diária), enquanto configurações institucionais, SMTP, WhatsApp, modelos de mensagem, iCal, pastas e reset demo foram movidos para **`OfficeSettingsView.tsx`** (`/configuracoes`, restrito a `admin`/`manager`).
- **Guardrails Anti-Ban (WhatsApp / Evolution API)**:
  1. `POST /office/outbox/bulk-send` bloqueia `channel = whatsapp | both` com HTTP `422` (WhatsApp permitido apenas em disparos individuais).
  2. `POST /smart-inbox/approve-batch` com `notify_whatsapp = true` impõe teto máximo de **10 documentos por lote** e **cadência aleatória de 4 a 8 segundos** entre envios consecutivos.
  3. Em `ObligationExecuteModal.tsx` e `SmartInboxPanel.tsx`, o envio externo por E-mail e WhatsApp (com PDF anexo) é **opt-in via checkbox**, pré-marcado apenas para clientes com `clients.notify_whatsapp_guides = 1`.

### 9.2 Extrator de PDF Nativo (`server/pdfExtractor.ts`) + Motor de Casamento (`src/lib/documentMatcher.ts`)
- **`pdfjs-dist` (Mozilla, build legacy Node em JS puro)**: decodifica fontes TrueType/CID/ToUnicode de PDFs reais brasileiros (Caixa FGTS Digital, Receita Federal DARF/DAS e sistemas de folha) ordenando blocos de texto por coordenadas `(Y, X)`.
- **`matchDocumentToObligation()`**: executa regras item a item (`field_rules`) por finalidade, tipo e máscara (`MM/AAAA`, `MMMM/AAAA`, `MMMM de AAAA`, `DD/MM/AAAA`, `CNPJ_14`, `CNPJ_ROOT_8`, `CPF_11`, `BRL_CURRENCY`), priorizando CNPJ da empresa sobre CPFs de empregados e casando CNPJ Raiz de 8 dígitos com a matriz (`/0001`).
- **Upload em lote seguro (`server/upload.ts`)**: `multiSafeUpload('files', 30)` aplica a mesma política de bloqueio de extensões/MIMEs de `singleSafeUpload` com detecção de duplicatas via **SHA-256**.

### 9.3 Mobile-First PWA & Blueprint Render
- **PWA**: `public/manifest.webmanifest`, `public/pwa-icon.svg` (*Camadas Ledger*), `public/push-sw.js` e detecção responsiva (`src/hooks/useIsMobile.ts`) com componentes dedicados em `src/components/mobile/`.
- **Deploy**: `render.yaml` configurado para Render Free com `DEMO_AUTO_SEED=true` (opt-in controlado em `server.ts` e `server/routes/auth.ts`).

> Para aprofundamento detalhado destes subsistemas, consulte [05 — Agenda Fiscal, Modelos e Caixa de Entrada](./05-AGENDA-FISCAL-MODELOS-E-CAIXA-DE-ENTRADA.md) e [06 — Mobile PWA e Deploy Render](./06-MOBILE-PWA-E-DEPLOY-RENDER.md).
