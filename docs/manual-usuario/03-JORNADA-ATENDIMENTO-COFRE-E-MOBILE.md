# Guia 03 — Jornada de Atendimento, Cofre Digital e Mobile PWA

> **Perfis usados nesta jornada**: **Padaria Pão Quente** (Cliente), **Marina Souza** / **Carlos Lima** (Escritório) e **Aba Anônima** (Visitante Externo).
> **Objetivo**: Validar toda a comunicação rápida entre escritório e cliente (Desktop + Mobile PWA), pausa real de SLA, videochamada WebRTC, triagem de documentos e rotas públicas.

---

## Cenário 6 — Solicitações, Pausa Real de SLA, Chat, WebRTC e Mobile PWA

### 6.1 Abertura pelo Cliente, Roteamento Automático e Pausa Real de SLA
- [ ] Entre como **Padaria Pão Quente** (`contato@paoquente.com`) → clique em **Nova Solicitação Rápida** (no Início do Portal ou em **Minhas Solicitações**).
- [ ] Escolha um tipo de serviço (ex.: *Emissão de Certidão Negativa*), preencha os campos dinâmicos e envie.
  - **Resultado esperado**: o sistema gera um protocolo sequencial (`2026-000XXX`) e roteia automaticamente para o analista titular da carteira da Padaria Pão Quente.
- [ ] Alterne para **Marina Souza** (`marina@escritorio.com`) → **Operação Diária → Solicitações** (`/solicitacoes`):
  - Teste alternar entre **Lista** e **Quadro Kanban**, e teste o filtro rápido de **SLA < 4h**.
  - Abra a solicitação criada e clique na aba **Chat**:
    - Envie uma **mensagem pública** para o cliente.
    - Ative o switch **Nota Interna** e envie uma anotação técnica (ex.: *"Verificar pendência no e-CAC antes de liberar"*).
  - Altere o status para **`Aguardando Cliente` (`WAITING_CLIENT`)**:
    - **Resultado esperado**: o badge de SLA muda para **Pausado** (o relógio de SLA congela para não penalizar o escritório enquanto aguarda o cliente).
- [ ] Volte como **Padaria Pão Quente**, abra a mesma solicitação:
  - Confirme que a **mensagem pública** aparece e a **Nota Interna NÃO aparece**.
  - Envie uma resposta no chat (com ou sem anexo).
  - **Resultado esperado**: o status volta automaticamente para **`Em Andamento` (`IN_PROGRESS`)** e o prazo `due_at` é estendido pelo tempo exato em que ficou pausado!
- [ ] Como **Marina Souza**, clique em **Exportar PDF** na solicitação para baixar o **Relatório Executivo em PDF 1.4**.

### 6.2 Reunião por Vídeo WebRTC + Convite `.ics`
- [ ] Dentro da solicitação (como **Marina Souza**), clique em **Agendar Reunião**, escolha data/horário atual e duração (ex.: 30 min) e salve.
  - **Resultado esperado**: gera link de sala nativa + convite `.ics` para baixar.
- [ ] Clique em **Entrar na Sala** (e, se quiser testar em 2 abas simultâneas, abra a mesma solicitação em outra aba logada como **Padaria Pão Quente** e clique em **Entrar na Sala**).
  - **Resultado esperado**: ambos ingressam na sala WebRTC P2P com troca de áudio/vídeo/tela e chat interno da chamada.

### 6.3 Experiência Mobile-First PWA (Celular)
- [ ] No navegador, pressione `F12` → ative o **Modo Dispositivo Móvel** (ex.: iPhone 14 / largura `< 1024px`) — ou acesse a URL da demo pelo seu celular.
- [ ] Acesse **Solicitações**:
  - **Resultado esperado**:
    - A barra lateral desktop desaparece e entra a **Barra Inferior Fixa** (`Início`, `Solicitações`, `Cofre`, `Menu`).
    - A caixa de entrada mobile mostra cards limpos com filtro rápido **`Urgentes`** e busca.
    - Ao tocar em uma solicitação, abre o **Chat em Tela Cheia** com chips de **Respostas Rápidas** em 1 toque e botão de anexo/câmera.

---

## Cenário 7 — Cofre Digital, Triagem, Links Públicos e Formulários

### 7.1 Cobrança de Pendência Documental e Fila de Triagem do Escritório
- [ ] Como **Marina Souza**, acesse **Operação Diária → Cofre de Documentos** (`/cofre`).
  - Confirme que o escritório vê os **4 KPIs de triagem** e as 4 abas: **Fila de Triagem**, **Pendências por Cliente**, **Pastas do Cofre** e **Links Compartilhados**.
- [ ] Na aba **Pendências por Cliente**, clique em **+ Nova Pendência**, escolha **Padaria Pão Quente**, título *"Extrato Bancário Dezembro"*, vencimento e salve.
- [ ] Alterne para **Padaria Pão Quente** → no **Início do Portal**, clique na pendência criada e envie um arquivo PDF de teste.
- [ ] Volte como **Marina Souza** → **Cofre de Documentos → Fila de Triagem**:
  - **Resultado esperado**: o arquivo enviado pelo cliente aparece como **`Aguardando` (`PENDING_REVIEW`)**.
  - Clique em **Inspecionar**, visualize o arquivo e teste **Solicitar Reenvio** (informando um motivo) ou **Aprovar** (individual ou em lote).
  - **Nota importante**: arquivos publicados pela **Agenda Fiscal** ou **Caixa de Entrada** já nascem como `APPROVED`, então **não** poluem esta Fila de Triagem!

### 7.2 Link Público Seguro (`/s/:token`) com PIN (Para Bancos / Auditores)
- [ ] Em **Cofre de Documentos → Pastas do Cofre** (como **Marina Souza**), selecione **Padaria Pão Quente** e clique em **Compartilhar**:
  - Defina validade (ex.: 7 dias), um **PIN de acesso** (se disponível na tela de Links Compartilhados) e gere o link.
- [ ] Copie o link `/s/<token>` e abra em uma **Janela Anônima** (sem login):
  - **Resultado esperado**: o visitante externo vê apenas a pasta compartilhada, consegue visualizar/baixar os arquivos permitidos e o acesso fica registrado na auditoria de acessos do link.

### 7.3 Formulário Público de Coleta (`/f/:slug`) + Conversão em Solicitação
- [ ] Como **Marina Souza**, acesse **Comunicação → Formulários de Coleta** (`/formularios`).
- [ ] Copie o link público `/f/coleta-mensal-movimento` (ou outro formulário ativo) e abra em uma **Janela Anônima**.
- [ ] Preencha as perguntas e envie sem fazer login.
- [ ] Volte ao painel do escritório → aba **Respostas Recebidas**, abra a submissão e clique em **Converter em Solicitação**:
  - **Resultado esperado**: cria automaticamente uma Solicitação formal roteada para o departamento responsável com todos os dados preenchidos pelo respondente.

---

**Próximo passo:** finalize com o **[Guia 04 — Portal do Cliente, Segurança e Auditoria](./04-JORNADA-CLIENTE-E-SEGURANCA.md)**!
