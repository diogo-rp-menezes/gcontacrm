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
- **Atalhos de Teclado**: `Alt+D` (Painel), `Alt+S` (Solicitações), `Alt+C` (Clientes), `Alt+O` (Cofre de Documentos), `Alt+A` (Agenda Fiscal), `Alt+G` (Comunicados), `Alt+F` / `Esc` (Modo Foco em Documentos e Solicitações).
- **Seletor Global de Departamento**: Filtra dinamicamente os indicadores e filas pelo departamento do colaborador logado ou visão consolidada (`Todos os Departamentos`).
- **Temas Inteligentes**: Alternância entre Claro, Escuro e **Automático por Horário do Sistema** (`auto_time`: modo noturno automático entre 18h e 06h).
- **Central Pessoal de Segurança e Agenda (`SecurityModal.tsx` + `SecuritySessionsPanel.tsx`)**: Troca de senha com revogação automática de outras sessões, configuração/rotação de 2FA TOTP via QR Code, gerenciamento de dispositivos conectados (com navegador/SO/IP mascarado), histórico de eventos de segurança, rotação de token pessoal iCalendar (`.ics`) e preferências de notificações Push (`PushNotificationsPanel.tsx`).

---

### 2.2 Módulos da Equipe Contábil (Organizados em 3 Grupos na Barra Lateral)

A barra lateral do escritório organiza os módulos em **Operação Diária**, **Comunicação** e **Gestão & Configurações**, enquanto a **Central de Notificações** (`not`) é acessada diretamente pelo sino (`🔔`) no topo. Além disso, cada colaborador possui **Tela Inicial** e **Visualização Padrão da Agenda** parametrizáveis em **Equipe e CRC** (no modo `Automático`: Analistas abrem direto na **Agenda Fiscal → Calendário**, enquanto Admin/Gerentes abrem no **Painel Operacional**).

| Grupo | ID View | Rota URL | Módulo | Funcionalidades Entregues |
| :--- | :--- | :--- | :--- | :--- |
| **Operação Diária** | `dash` | `/painel` | **Painel Operacional** | KPIs em tempo real, gráfico de 30 dias, análise de SLA e gargalos por departamento (CSV), presença online via WebSocket e feed ao vivo de atividades. |
| **Operação Diária** | `clients` | `/clientes` | **Carteira de Clientes** | Cadastro fiscal completo (CPF, CNPJ numérico e Alfanumérico RFB 2026), Saúde 360°, QSA com CPF mascarado, responsáveis por departamento, Onboarding e Importação CSV. |
| **Operação Diária** | `reqs` | `/solicitacoes` | **Solicitações** | Lista/Kanban, SLA `<4h`, pausa real de SLA em `WAITING_CLIENT`, ações em lote, PDF 1.4, Chat em tempo real com notas internas e Videoconferência WebRTC + `.ics`. No celular, abre em experiência **Mobile-First** dedicada. |
| **Operação Diária** | `cal` | `/agenda-fiscal` | **Agenda Fiscal** | Tela limpa de execução mensal (sem abas redundantes): **Calendário Mensal**, **Matriz** e **Lista**, filtro por **Mês de Vencimento (`due_month`)**, pílulas de visibilidade (`100% Interno`, `Guias p/ Cliente`, `Docs p/ Cliente`), `+ Nova Regra / Tarefa` (recorrente ou única com anexo), execução/anexo/retificação direto no Cofre e `Sincronizar Mês` idempotente. |
| **Operação Diária** | `inbox` | `/caixa-entrada` | **Caixa de Entrada** | Upload em lote (até 30 arquivos), leitura real de PDFs (`pdfjs-dist`), detecção de duplicatas **SHA-256**, score de confiança, edição inline e aprovação em lote com baixa automática na Agenda e publicação no Cofre/Portal do Cliente. |
| **Operação Diária** | `docs` | `/cofre` | **Cofre de Documentos** | Pastas por cliente, Fila de Triagem de uploads de clientes, Pendências Documentais e Hub de Links Públicos (`/s/:token`) com PIN, validade e auditoria. |
| **Comunicação** | `native-hub` | `/comunicacao` | **Comunicados** | Tela 100% operacional de disparos: envio em lote (exclusivo por E-mail — proteção anti-ban) ou individual (E-mail, WhatsApp ou Ambos), histórico unificado com badges de canal e anexo `PDF`, filtros e reenvio. |
| **Comunicação** | `forms` | `/formularios` | **Formulários de Coleta** | Construtor visual de formulários públicos (`/f/:slug`), triagem de respostas em lote e conversão em 1 clique para Solicitação. |
| **Gestão & Config.** | `fiscal-rules` | `/regras-fiscais` | **Regras Fiscais & Modelos** | Central de configuração em 2 abas: **Regras de Obrigações** (recorrência, `competence_offset`, escopo por regime ou clientes selecionados, vínculo bidirecional com modelo) e **Modelos de Documentos** (modal em 2 colunas com visualizador de PDF salvo + construtor de identificadores item a item). |
| **Gestão & Config.** | `types` | `/servicos` | **Tipos de Serviço** | Catálogo de serviços por departamento, SLA em dias úteis, campos dinâmicos e analytics de resolução. |
| **Gestão & Config.** | `deps` | `/departamentos` | **Departamentos** | Gestão de áreas, gerente titular, meta de SLA `%` e arquivamento seguro. |
| **Gestão & Config.** | `emps` | `/equipe` | **Equipe e CRC** | Colaboradores, validade de CRC, férias/afastamento, `max_concurrent`, `view_all_scope`, **Tela Inicial** e **Visualização Padrão da Agenda**, e redistribuição de carga. |
| **Gestão & Config.** | `aud` | `/auditoria` | **Histórico e Auditoria** | Trilha imutável (append-only) com diff `Antes/Depois`, redação de segredos e exportação CSV/JSON. |
| **Gestão & Config.** | `settings` | `/configuracoes` | **Configurações do Escritório** *(Admin/Gestor)* | 4 abas: **E-mail & SMTP** (Wizard Gmail 3 passos + testador ao vivo), **WhatsApp** (Evolution API v2 / Meta Cloud / `wa.me` + teste com PDF anexo), **Modelos de Mensagem** e **Escritório, Pastas & Sistema** (iCal global, pastas padrão, diagnóstico e *Restaurar Dados Demo* restrito a `admin`). |
| **Topo (`🔔`)** | `not` | `/notificacoes` | **Central de Notificações** | Feed cronológico em lista (sem calendário concorrente), filtros por categoria/críticos, ações em lote e preferências Push/Horário de Silêncio. |

---

### 2.3 Portal do Cliente (`ClientPortalView.tsx` + `ClientActionDetailPanel.tsx`)
Quando autenticado como `client_user`, o cliente vê um menu enxuto de **4 itens** (`Início do Portal`, `Minhas Solicitações`, `Cofre de Documentos`, `Notificações`) — **sem** aba redundante de Agenda Fiscal e **sem** vazamento de rotinas internas do escritório:
- **Início do Portal Unificado**:
  - **Central de Pendências e Próximas Ações** (Calendário + Lista) consolidando pendências documentais, solicitações aguardando retorno, reuniões e vencimentos **publicados** pelo escritório.
  - **Bloco Impostos & Guias**: exibe apenas guias (`client_tax`) já publicadas, com valor formatado, vencimento, `Baixar PDF`, `Marcar Pago` e envio direto de `Comprovante` para o Cofre.
  - **Bloco Documentos Entregues**: exibe relatórios e holerites (`client_doc`) publicados pelo escritório com download direto.
- **Cofre de Documentos do Cliente**: abre **direto nas Pastas do Cofre** (ocultando *Fila de Triagem*, *Pendências por Cliente* e KPIs internos da equipe).
- **Minhas Solicitações (Desktop + Mobile-First)**: abertura rápida, chat em tempo real e sala de reunião WebRTC.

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
