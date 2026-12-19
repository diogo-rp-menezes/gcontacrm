# 02 — Documentação Funcional e Regras de Negócio

## 1. Perfis de Usuário e Personas do Sistema

O ContaCRM atende simultaneamente à operação interna do escritório contábil e ao autoatendimento de seus clientes empresariais/pessoas físicas:

1. **Sócio / Administrador do Escritório (`admin`)**:
   - Governa toda a estrutura organizacional (departamentos, colaboradores, registros CRC, catálogo de serviços e SLAs, templates de obrigações fiscais, modelos de e-mail, configurações SMTP/iCal e auditoria completa).
2. **Gerente de Departamento (`employee` com vínculo `departments.manager_id`)**:
   - Possui visão transversal irrestrita da operação, acompanha gargalos de SLA, redistribui cargas de trabalho em férias/ausências, aprova triagens e gerencia carteiras departamentais.
3. **Analista / Colaborador Contábil (`employee`)**:
   - Opera focado na sua carteira de clientes e demandas atribuídas (com filtro automático para o seu departamento e opção de `view_all_scope` caso liberada pela gestão).
4. **Cliente no Portal (`client_user`)**:
   - Acessa o **Portal do Cliente** com visão consolidada de ações urgentes, baixa guias e demonstrativos no cofre digital, envia documentos pendentes, abre solicitações rápidas, acompanha prazos fiscais e participa de chat/reuniões por vídeo com seu contador.
5. **Interlocutor Externo sem Login (Rotas Públicas `/s/:token` e `/f/:slug`)**:
   - Bancos, auditores, sócios ou prospectos que acessam salas seguras de documentos (protegidas por PIN, validade e limite de acessos) ou preenchem formulários públicos de coleta cadastral/movimento mensal.

---

## 2. Mapa Funcional dos Módulos (Interface Web)

### 2.1 Recursos Globais de Produtividade (`src/App.tsx`)
- **Command Palette (`Ctrl+K` / `Cmd+K` — `CommandPaletteModal.tsx`)**: Busca instantânea global entre telas, clientes (por razão social, nome fantasia ou CPF/CNPJ) e solicitações (por protocolo ou assunto).
- **Atalhos de Teclado**: `Alt+D` (Painel), `Alt+S` (Solicitações), `Alt+C` (Clientes), `Alt+O` (Cofre de Documentos), `Alt+A` (Agenda Fiscal), `Alt+G` (Comunicação e Agenda), `Alt+F` / `Esc` (Modo Foco em Documentos e Solicitações).
- **Seletor Global de Departamento**: Filtra dinamicamente os indicadores e filas pelo departamento do colaborador logado ou visão consolidada (`Todos os Departamentos`).
- **Temas Inteligentes**: Alternância entre Claro, Escuro e **Automático por Horário do Sistema** (`auto_time`: modo noturno automático entre 18h e 06h).
- **Central Pessoal de Segurança e Agenda (`SecurityModal.tsx` + `SecuritySessionsPanel.tsx`)**: Troca de senha com revogação automática de outras sessões, configuração/rotação de 2FA TOTP via QR Code, gerenciamento de dispositivos conectados (com navegador/SO/IP mascarado), histórico de eventos de segurança, rotação de token pessoal iCalendar (`.ics`) e preferências de notificações Push (`PushNotificationsPanel.tsx`).

---

### 2.2 Módulos da Equipe Contábil (12 Visões)

| ID View | Módulo | Componentes Principais | Funcionalidades Entregues |
| :--- | :--- | :--- | :--- |
| `dash` | **Painel Operacional** | `DashboardView.tsx`, `SlaPerformanceSection.tsx`, `TeamPresenceWidget.tsx`, `TeamActivityWidget.tsx` | KPIs em tempo real (clientes ativos, solicitações abertas/vencidas/em risco, obrigações pendentes/atrasadas, tarefas fiscais), gráfico de evolução de 30 dias (recebidas vs. concluídas), análise de SLA e gargalos por departamento (exportável em CSV), presença online da equipe via WebSocket e feed ao vivo de atividades operacionais. |
| `clients` | **Carteira de Clientes, Saúde 360° & Onboarding** | `ClientsView.tsx`, `Client360Panel.tsx`, `ClientsOnboardingView.tsx`, `ClientOnboardingDetailPanel.tsx`, `ClientCsvImportModal.tsx` | Cadastro fiscal completo (CPF, CNPJ numérico e **CNPJ Alfanumérico RFB**), indicador de **Saúde da Carteira** (`Crítico`, `Atenção`, `Em dia`), **Painel Visão 360°** (QSA com CPF mascarado, matriz de responsáveis titular/substituto por departamento, permissões RBAC do cofre, notas internas fixáveis, solicitações, obrigações e histórico), **Hub de Onboarding** com checklist por etapas e **Importação em Lote via CSV** com pré-validação linha a linha. |
| `docs` | **Cofre Digital, Triagem, Pendências & Shares** | `DocumentsView.tsx`, `DocumentReviewInspector.tsx`, `DocumentTriageBulkBar.tsx`, `DocumentPendenciesPanel.tsx`, `SharesHubView.tsx`, `ShareDetailPanel.tsx` | Estrutura de pastas por cliente, provisionamento em 1 clique das 5 pastas contábeis padrão (`01 - Guias` a `05 - Papéis de Trabalho Interno`), controle de visibilidade (`client_visible`), **Fila de Triagem** de arquivos enviados por clientes (`PENDING_REVIEW` -> `APPROVED`/`REJECTED`, individual ou em lote), **Cobrança de Pendências Documentais** vinculadas ao upload e **Hub de Links Externos (`/s/:token`)** com PIN, expiração, limite de acessos e auditoria de acessos. |
| `reqs` | **Solicitações, Kanban, Chat & Reuniões** | `RequestsView.tsx`, `RequestsKanbanBoard.tsx`, `RequestsBulkBar.tsx`, `RequestChatView.tsx`, `RequestTimelineView.tsx`, `MeetingRoomModal.tsx` | Visão em lista ou **Quadro Kanban** por status, filtro rápido de **SLA expirando em <4h**, ações em lote (mudança de status, prioridade e responsável), exportação de **Relatório Executivo em PDF 1.4**, **Chat em Tempo Real** com indicador de digitação, filtro de **Notas Internas** (`is_internal`), anexos integrados ao cofre, preenchimento de formulário vinculado, linha do tempo auditável e **Agendamento/Sala de Reunião WebRTC** com convite `.ics`. |
| `cal` | **Calendário e Matriz Fiscal** | `OperationsViews.tsx`, `FiscalMatrixView.tsx`, `FiscalMonthCalendar.tsx`, `FiscalBulkBar.tsx` | Três modos de operação: **Matriz Cliente × Obrigação**, **Calendário Mensal** e **Lista Detalhada** por competência (`AAAA-MM`). Geração automática de obrigações por regime tributário, baixa/reabertura/lembrete em lote, execução manual/automática da **Régua de Automação Fiscal** (disparo de lembretes E-mail/WhatsApp e criação automática de tarefas internas), gestão de templates fiscais e tarefas exportáveis em `.ics` (`VEVENT` e `VTODO`) e `.csv`. |
| `native-hub` | **Comunicação, E-mail & Diagnóstico** | `NativeHubView.tsx`, `CommsComposerPanel.tsx`, `EmailTemplatesPanel.tsx`, `CommsOutboxBulkBar.tsx` | Configuração institucional e SMTP do escritório, **Compositor de Comunicados** individuais ou em lote para múltiplos clientes com interpolação de variáveis (`{{cliente_nome}}`, `{{competencia}}`, `{{escritorio_nome}}`, etc.), biblioteca de **Modelos de E-mail**, **Caixa de Saída Auditável** com reenvio individual/em lote, provisionamento global de cofres, assinatura iCalendar do escritório e **Diagnóstico de Saúde dos 6 Subsistemas Nativos**. |
| `forms` | **Formulários Nativos de Coleta** | `NativeFormsView.tsx`, `FormSubmissionInspector.tsx`, `FormSubmissionsBulkBar.tsx` | Construtor visual de formulários com 6 tipos de pergunta, link público `/f/:slug`, duplicação de formulários, **Fila de Triagem de Respostas** (`NEW`, `IN_REVIEW`, `CONVERTED`, `ARCHIVED`) com ações em lote e **Conversão em 1 Clique** de uma resposta externa em Solicitação de Serviço formal roteada para a equipe. |
| `types` | **Catálogo de Serviços e SLAs** | `RequestTypesHubView.tsx`, `RequestTypeDetailPanel.tsx`, `DynamicFieldsBuilder.tsx` | Gestão do catálogo de serviços por departamento, definição de prazo SLA em dias úteis, prioridade padrão, visibilidade no portal, vínculo com formulário nativo, **Construtor de Campos Dinâmicos** e painel analítico por tipo (conformidade de SLA, tempo médio de resolução e taxa de preenchimento de cada campo). |
| `deps` | **Hub de Departamentos** | `DepartmentsHubView.tsx`, `DepartmentDetailPanel.tsx` | Gestão das áreas do escritório (código, cor, gerente titular, meta de SLA `%`), indicadores de saúde departamental, carga da equipe lotada, serviços vinculados e proteção contra exclusão com vínculos ativos (arquivamento seguro). |
| `emps` | **Equipe, Carga & Controle de CRC** | `TeamHubView.tsx`, `TeamMemberDetailPanel.tsx` | Gestão de colaboradores, monitoramento de validade do registro **CRC** (`Ativo`, `Vencendo em breve`, `Vencido`, `Pendente`, `Não exigido`), controle de férias/afastamento (`absent`, motivo e data de retorno), limite de atendimentos simultâneos (`max_concurrent`), escopo `view_all_scope`, redefinição de senha temporária e **Assistente de Redistribuição de Carga** (solicitações e tarefas fiscais). |
| `aud` | **Histórico e Auditoria** | `AuditLogsView.tsx`, `AuditDetailPanel.tsx` | Consulta avançada da trilha de auditoria com facetas dinâmicas (ator, categoria, entidade, ação, severidade `Crítico`/`Atenção`/`Informativo`, período), **Inspetor Visual de Diff (`Antes` vs. `Depois`)** com redação automática de segredos (`[OCULTADO]`) e exportação filtrada em **CSV** ou **JSON**. |
| `not` | **Central de Notificações** | `NotificationsHubView.tsx`, `NotificationDetailPanel.tsx`, `NotificationsBulkBar.tsx` | Caixa de entrada categorizada (`Solicitações`, `Mensagens`, `Prazos`, `Documentos`, `Equipe`, `Sistema`), filtros `Não lidas`/`Todas`/`Lidas`/`Arquivadas`, destaque de alertas críticos, ações em lote e navegação direta para o registro de origem. |

---

### 2.3 Portal do Cliente (`ClientPortalView.tsx` + `ClientActionDetailPanel.tsx`)
Quando autenticado como `client_user`, o sistema apresenta uma experiência dedicada e simplificada:
- **Central Inteligente de Ações do Cliente (`src/lib/clientPortal.ts`)**: Unifica e prioriza automaticamente em uma única fila ordenada por urgência (`Atrasado` -> `Aguardando Você` -> `Vence em Breve` -> `Próximo` -> `Concluído`):
  1. Pendências documentais cobradas pelo escritório (`document_pendencies`);
  2. Solicitações em aberto ou aguardando resposta do cliente (`WAITING_CLIENT`);
  3. Obrigações e guias fiscais da competência;
  4. Reuniões por vídeo agendadas.
- **Abertura Rápida de Solicitações**: Modal direto com campos dinâmicos do tipo de serviço selecionado (`client_visible = true`).
- **Cofre Digital do Cliente**: Visualização, download, envio de comprovantes (que entram automaticamente como `PENDING_REVIEW` para triagem do escritório) e criação/exclusão conforme `client_permissions`.
- **Contato Direto com sua Equipe Contábil**: Exibe os analistas responsáveis pelo cliente em cada departamento e permite ingresso direto na sala de reunião WebRTC no horário agendado.

---

## 3. Regras e Algoritmos de Negócio Críticos

### 3.1 Validação Fiscal Brasileira: CPF e CNPJ Alfanumérico RFB (`src/lib/domain.ts:18-131`)
- **CPF**: 11 dígitos numéricos com rejeição de sequências repetidas e duplo dígito verificador Módulo 11.
- **CNPJ Numérico e Alfanumérico (Norma RFB 2026)**: Aceita 12 caracteres alfanuméricos (`A-Z`, `0-9`) + 2 dígitos verificadores numéricos, convertendo cada caractere pelo valor `ASCII - 48` (`cnpjCharValue`) nos pesos `[5,4,3,2,9,8,7,6,5,4,3,2]` e `[6,5,4,3,2,9,8,7,6,5,4,3,2]` em Módulo 11.
- **Proteção LGPD no QSA**: CPFs de sócios são mascarados via `maskCpf()` (`***.456.789-**`) nas exibições.

### 3.2 Algoritmo de Roteamento Automático de Demandas (`routeRequestAssignee` — `src/lib/domain.ts:234-291`)
Aplicado tanto na abertura de solicitações quanto na geração automática de tarefas fiscais:

```mermaid
flowchart TD
    Start["Nova Solicitação / Tarefa Fiscal\n(clientId + departmentId)"] --> CheckPrimary{"Cliente possui titular\nem client_assignments\nativo e não ausente?"}
    CheckPrimary -- Sim --> Primary["Atribui ao Titular\n(reason: portfolio_primary)"]
    CheckPrimary -- Não --> CheckBackup{"Possui substituto\n(backup_employee_id)\nativo e não ausente?"}
    CheckBackup -- Sim --> Backup["Atribui ao Substituto\n(reason: portfolio_backup)"]
    CheckBackup -- Não --> CheckPool{"Há colaboradores ativos e\nnão ausentes no depto abaixo\nde max_concurrent?"}
    CheckPool -- Sim --> LeastLoaded["Escolhe menor open_requests\n(Desempate: last_assigned_at mais antigo)\n(reason: department_least_loaded)"]
    CheckPool -- Não --> CheckMgr{"Departamento possui\nmanager_id ativo?"}
    CheckMgr -- Sim --> Manager["Escala ao Gerente do Depto\n(reason: department_manager)"]
    CheckMgr -- Não --> Unassigned["Mantém na fila sem responsável\n(reason: unassigned)"]
```

### 3.3 Máquina de Estados de Solicitações e Cálculo de SLA (`src/lib/domain.ts:143-210`)
- **Prazo Inicial (`due_at`)**: Calculado em dias úteis (`addBusinessDays`), pulando sábados e domingos a partir de `created_at` + `request_types.sla_days`.
- **Snapshot Imutável**: `requests.type_snapshot_json` preserva o nome do serviço, `sla_days`, lista de campos dinâmicos e formulário vinculado vigentes no instante da criação, evitando corrupção histórica caso o administrador edite o tipo de serviço futuramente.
- **Transições Permitidas (`ALLOWED_TRANSITIONS`)**:
  - `OPEN` → `IN_PROGRESS`, `WAITING_CLIENT`, `DONE`, `CANCELLED`
  - `IN_PROGRESS` → `WAITING_CLIENT`, `DONE`, `CANCELLED`, `OPEN`
  - `WAITING_CLIENT` → `IN_PROGRESS`, `DONE`, `CANCELLED`
  - `DONE` → `IN_PROGRESS` *(reabertura controlada)*
  - `CANCELLED` → *(estado terminal; único status que `client_user` pode acionar)*
- **Classificação Dinâmica de SLA (`computeSlaStatus`)**:
  - `paused`: quando `status === 'WAITING_CLIENT'`;
  - `late`: quando aberto e `due_at < agora`;
  - `at_risk`: quando aberto e faltam **≤ 24 horas** para `due_at` (com filtro operacional adicional de **≤ 4 horas** na fila);
  - `on_time`: demais casos.

### 3.4 Score de Saúde 360° do Cliente (`evaluateClientHealth` — `src/lib/clientHealth.ts:42-173`)
Avalia 7 vetores de risco operacional para classificar cada empresa da carteira:
- **Flags Críticas (`critical`)**: Obrigações fiscais em atraso (`peso 120/cada`) e solicitações com SLA vencido (`peso 100/cada`).
- **Flags de Atenção (`attention`)**: Solicitações com SLA em risco <24h (`peso 40`), tarefas fiscais urgentes (`peso 35`), obrigações vencendo em ≤7 dias (`peso 20`), solicitações aguardando cliente (`peso 15`) e departamentos ativos sem responsável titular na carteira.
- **Priorização Automática**: Gera um `priority_weight` numérico composto que ordena automaticamente os clientes mais críticos no topo da carteira.

### 3.5 Motor de Calendário e Automação Fiscal (`server/db.ts:1183-1472` & `src/lib/domain.ts:293-560`)
1. **Geração por Competência (`syncObligationsForClients`)**: Cruza clientes ativos com `obligation_templates` compatíveis com seu `tax_regime`, ajusta o dia de vencimento ao último dia do mês e aplica a regra de dia útil (`previous` antecipa sábado/domingo para sexta; `next` posterga para segunda; `none` mantém dia fixo).
2. **Régua Preventiva (`evaluateDeadlineAutomations`)**:
   - Quando `dias_restantes <= reminder_days_before`: gera lembretes idempotentes por canal (`email` gravado na Outbox + notificação in-app para os usuários do portal do cliente; `whatsapp` registrado no histórico de cobrança).
   - Quando `dias_restantes <= auto_task_days_before`: cria automaticamente uma `fiscal_task` roteada ao analista responsável com prioridade dinâmica (`URGENT` se ≤1 dia, `HIGH` se ≤3 dias, `NORMAL` caso contrário).
