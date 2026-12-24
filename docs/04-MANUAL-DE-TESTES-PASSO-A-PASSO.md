# 04 — Manual Passo a Passo de Testes Funcionais e Técnicos (ContaCRM)

Este manual guia você, na ordem ideal, para testar **todas as funcionalidades** do ContaCRM — desde o boot limpo de produção até os fluxos avançados de tempo real, segurança, cofre digital, fiscal e portal do cliente.

---

## 0. Preparação Inicial

Abra um terminal PowerShell na raiz do projeto (`c:\Users\diogo\Desktop\remix-contacrm`).

### 0.1 Validar a base automatizada antes de testar no navegador
- [ ] Execute:
  ```powershell
  npm run lint
  npm test
  ```
- **Resultado esperado**: `0` erros TypeScript e **139 / 139 testes aprovados** (domínio, roteamento, cache, E2E, P0–P3, tickets de download, conector CNPJ e boot limpo).

---

## 1. Teste de Boot Limpo (Produção) vs. Seed de Demonstração

### 1.1 Testar a inicialização 100% limpa (Configuração Inicial)
- [ ] Execute no terminal:
  ```powershell
  npm run db:reset
  npm run dev
  ```
- [ ] Abra **http://localhost:3000** no navegador.
- **Resultado esperado**:
  - **Nenhum** cartão de conta demo aparece.
  - A tela exibe **"Configuração Inicial — Base limpa pronta para produção"**.
- [ ] Preencha Nome do Escritório, Nome do Administrador, E-mail e uma senha de 8+ caracteres e clique em **Criar Administrador e Iniciar**.
- **Resultado esperado**:
  - Login automático no painel administrativo.
  - A lista de **Clientes** está vazia (`0` registros), e os 3 departamentos base (`Contábil`, `Fiscal`, `Departamento Pessoal`) foram criados.
  - Ao recarregar a página (`F5`) ou fazer logout, a tela de Configuração Inicial **não aparece mais** (trava permanente `409 Conflict`).

### 1.2 Popular a base com dados de demonstração para testar todos os módulos
- [ ] Pare o servidor (`Ctrl+C`), aplique o seed e suba novamente:
  ```powershell
  npm run db:seed
  npm run dev
  ```
- [ ] Acesse **http://localhost:3000**.
- **Resultado esperado**:
  - Os cartões de **Contas de Demonstração** aparecem na lateral esquerda.
  - Os campos de login começam vazios (sem credenciais hardcoded); clique no cartão da **Marina Souza (Admin)** para preencher automaticamente.

---

## 2. Autenticação, 2FA (TOTP) e Segurança de Sessões

- [ ] **Login + 2FA**: Clique em **Marina Souza** (`marina@escritorio.com`), clique em **Entrar**, informe o código 2FA demo `123456` e confirme.
- [ ] **Erro de credencial**: Abra uma aba anônima, tente logar com senha errada e confirme o retorno de erro claro sem vazar detalhes internos.
- [ ] **Modal de Segurança** (ícone de escudo/perfil no topo):
  - [ ] Visualize o **QR Code TOTP** gerado localmente e a opção de ativar/desativar 2FA.
  - [ ] Acesse a aba de **Sessões Ativas** e confirme que sua sessão atual aparece com IP mascarado e dispositivo.
  - [ ] **Revogação remota em tempo real**: Faça login com a Marina em uma **segunda aba/navegador anônimo**. Na primeira aba, revogue a segunda sessão.
  - **Resultado esperado**: A segunda aba perde acesso imediatamente (tanto na API quanto no WebSocket `/ws`).

---

## 3. Navegação por URL, Atalhos e Dashboard Executivo

- [ ] **Roteamento Semântico (History API)**:
  - Clique em **Clientes**, **Solicitações**, **Cofre** e **Agenda Fiscal**.
  - Observe a barra de endereços mudando (`/painel`, `/clientes`, `/solicitacoes`, `/cofre`, `/agenda-fiscal`).
  - Use os botões **Voltar** e **Avançar** do navegador e pressione **`F5`** em uma rota interna.
  - **Resultado esperado**: A view correta é restaurada sem voltar para o login ou quebrar a navegação.
- [ ] **Command Palette**: Pressione **`Ctrl+K`**, busque por um cliente ou tela e navegue pelo teclado.
- [ ] **Dashboard & Tempo Real**:
  - [ ] Confira os KPIs e os **Gráficos de Performance de SLA por Departamento**.
  - [ ] Mantenha uma aba logada como **Marina** e abra uma aba anônima logada como **Carlos Lima** (`carlos@escritorio.com`, senha `ContaCRM@2026`, 2FA `123456`).
  - **Resultado esperado**: O widget **Equipe Online (Presença)** atualiza em tempo real mostrando Carlos online; ao executar uma ação operacional como Carlos, o widget **Atividade da Equipe** atualiza ao vivo.

---

## 4. Clientes, Busca CNPJ, Visão 360°, Onboarding e CSV

- [ ] **Cadastro + Botão "Buscar CNPJ"**:
  - Vá em **Clientes** → clique em **Novo Cliente**.
  - Digite um CNPJ real válido (ex.: `00.000.000/0001-91` ou o CNPJ do seu escritório) e clique em **Buscar CNPJ**.
  - **Resultado esperado**: Razão social, nome fantasia, regime sugerido, CNAE, e-mail/telefone e cidade/UF são preenchidos automaticamente via BrasilAPI/ReceitaWS (e a segunda consulta do mesmo CNPJ indica `• cache`).
- [ ] **CNPJ Alfanumérico (Padrão RFB 2026)**:
  - Teste cadastrar um cliente com CNPJ alfanumérico válido (ex.: `12.ABC.345/01DE-35` ou alterando o número para testar a validação de dígitos verificadores).
- [ ] **Painel Cliente 360°**:
  - Clique em um cliente existente (ex.: *Tech Soluções Digitais*).
  - Verifique o **Score de Saúde** (`Crítico` / `Atenção` / `Saudável`), sócios (QSA com CPF mascarado) e adicione/fixe uma **Nota Interna**.
- [ ] **Onboarding & Importação CSV**:
  - Acesse a aba **Onboarding** e avance/conclua etapas do checklist de um cliente.
  - Teste o modal **Importar CSV** com pré-visualização de linhas válidas/inválidas.

---

## 5. Solicitações, Kanban, Pausa Real de SLA, Chat e Vídeo WebRTC

- [ ] **Criação & Roteamento Inteligente**:
  - Vá em **Solicitações** → **Nova Solicitação**. Escolha cliente, tipo de serviço e preencha os campos dinâmicos.
  - **Resultado esperado**: Protocolo sequencial `AAAA-NNNNNN` gerado sem colisões e responsável atribuído automaticamente pela carteira/carga.
- [ ] **Kanban & Ações em Massa**:
  - Alterne para a visão **Kanban**, selecione 2 ou mais chamados e use a barra de **Ações em Lote** para alterar prioridade ou responsável.
- [ ] **Pausa Real de SLA (`WAITING_CLIENT`)**:
  - Abra um chamado em `IN_PROGRESS` e anote a data/hora de vencimento do SLA (`due_at`).
  - Altere o status para **Aguardando Cliente (`WAITING_CLIENT`)** — o selo muda para *SLA Pausado*.
  - Aguarde ~1 minuto (ou alguns segundos) e retorne o status para **Em Andamento (`IN_PROGRESS`)** (ou envie uma mensagem logado como o cliente).
  - **Resultado esperado**: O `due_at` é **prorrogado** pelo tempo em que ficou aguardando o cliente.
- [ ] **Chat em Tempo Real & Nota Interna**:
  - Envie uma mensagem pública e uma **Nota Interna** (marcada como interna) no chat da solicitação.
  - Em outra aba logada como o cliente daquele chamado, confirme que a mensagem pública chegou ao vivo e a **Nota Interna está oculta**.
- [ ] **Upload de Anexo & Filtro de Segurança**:
  - Envie um arquivo `.pdf` ou `.txt` e faça o download (verifique o arquivo íntegro).
  - Tente enviar um arquivo `.html` ou `.exe` (ou renomeie um arquivo de teste para `teste.exe`).
  - **Resultado esperado**: Upload bloqueado com erro `422` pela política de segurança do Multer.
- [ ] **Videoconferência WebRTC & Convite `.ics`**:
  - No chamado, agende uma reunião para o horário atual e baixe o convite **`.ics`**.
  - Abra a **Sala de Reunião** em 2 abas (ex.: Marina e Carlos ou Cliente).
  - **Resultado esperado**: Ambos entram na mesma `room_code`, aparecem na lista de participantes conectados e conseguem trocar mensagens no chat da sala.
- [ ] **Relatório PDF Nativo**:
  - Na lista de solicitações, clique em **Exportar PDF** e abra o arquivo gerado.

---

## 6. Cofre Digital de Documentos, Triagem e Links Públicos (`/s/:token`)

- [ ] **Pastas Recursivas & Visibilidade**:
  - Vá em **Cofre Digital**, selecione um cliente e crie uma pasta `Fiscal 2026` e, dentro dela, uma subpasta `Guias`.
  - Faça upload de um arquivo dentro de `Guias`.
  - Altere a visibilidade da pasta pai `Fiscal 2026` (visível/oculto para o cliente) e confirme que a subpasta e o arquivo herdam a visibilidade recursivamente.
  - Exclua a pasta pai `Fiscal 2026` e confirme que a árvore inteira desaparece (e o binário é removido do storage).
- [ ] **Triagem Documental & Pendências**:
  - Na visão de triagem, aprove/reprove documentos enviados por clientes e crie uma **Pendência Documental** para um cliente.
- [ ] **Compartilhamento Externo com PIN (`/s/:token`)**:
  - Selecione um documento/pasta e gere um **Link de Compartilhamento** com **PIN (senha)** e limite de acessos (ex.: `2`).
  - Abra a URL `/s/<token>` em uma **aba anônima** (sem login).
  - Teste digitar um PIN incorreto (deve bloquear) e depois o PIN correto (deve liberar visualização e download).
  - Volte ao escritório, abra o **Hub de Compartilhamentos**, confira o log de acessos e clique em **Revogar**.
  - Recarregue a aba anônima e confirme que o link não funciona mais.

---

## 7. Agenda Fiscal, Feriados Brasileiros e Exportação `.ics`

- [ ] Vá em **Agenda Fiscal** / **Matriz Fiscal**:
  - [ ] Confira o calendário mensal e a matriz de obrigações por cliente/regime.
  - [ ] Observe que vencimentos em finais de semana ou **feriados nacionais brasileiros** (ex.: Sexta-Feira Santa, Corpus Christi, 20/11 Consciência Negra) são ajustados para dia útil.
  - [ ] Verifique obrigações com periodicidade **trimestral** ou **anual** aparecendo apenas nos meses de competência corretos.
- [ ] Selecione múltiplas obrigações e teste **Concluir em Lote** e **Enviar Lembrete**.
- [ ] Baixe o feed **`.ics`** de obrigações e tarefas fiscais.

---

## 8. Formulários Nativos (`/f/:slug`), Comunicação e Notificações

- [ ] **Formulário Público**:
  - Vá em **Formulários Nativos**, copie o link público `/f/<slug>` de um formulário ativo e abra em **aba anônima**.
  - Preencha e envie o formulário sem estar logado.
  - Volte ao painel interno, abra a submissão recebida e clique em **Converter em Solicitação**.
- [ ] **Configurações do Escritório (SMTP Gmail + WhatsApp Anti-Ban)**:
  - Como **Admin/Gestor**, acesse **Gestão & Configurações → Configurações do Escritório** (`/configuracoes`).
  - Na aba **E-mail & SMTP (Gmail)**, clique no preset **Gmail / Google**, configure a Senha de App (16 letras) e clique em **Testar Conexão & Enviar E-mail**.
  - Na aba **WhatsApp (Evolution / Meta)**, configure **Evolution API**, salve e clique em **Enviar Mensagem de Teste** com **Anexar PDF de teste** marcado.
- [ ] **Comunicados (`/comunicacao` — Ação Diária & Anti-Ban)**:
  - No modo **Em Lote**, confirme que apenas **E-mail** é permitido (WhatsApp bloqueado em lote por proteção anti-ban) e dispare um lote de teste.
  - No modo **Individual**, envie um comunicado por **WhatsApp** (ou **Ambos**) e confira o registro na Caixa de Saída com badges de canal e anexo.
- [ ] **Central de Notificações**:
  - Abra o **Hub de Notificações**, filtre por não lidas, teste **Marcar todas como lidas**, arquivar e configurar **Preferências / Horário de Silêncio**.

---

## 9. Isolamento RBAC, Auditoria e Portal do Cliente

- [ ] **Isolamento de Carteira (Escopo de Analista)**:
  - Entre como **Carlos Lima** (`carlos@escritorio.com`, analista com escopo restrito).
  - **Resultado esperado**: Ele visualiza apenas os clientes/chamados da própria carteira (ou em cobertura temporária), não vê menus exclusivos de administrador e não consegue acessar clientes de fora da carteira.
- [ ] **Portal do Cliente**:
  - Entre como **Padaria Pão Quente** (`contato@paoquente.com`).
  - **Resultado esperado**: Interface dedicada do Portal do Cliente com suas pendências, solicitações abertas, reuniões agendadas e cofre (vendo apenas itens com `client_visible = true` e sem ver notas internas da equipe).
- [ ] **Trilha de Auditoria (Admin)**:
  - Volte como **Marina (Admin)** → **Auditoria**.
  - Filtre por ação/usuário, clique em um evento para ver o diff **Antes / Depois** (campos sensíveis como senhas/tokens aparecem redatados) e teste **Exportar CSV** e **Exportar JSON**.

---

## 10. Agenda Fiscal (3 Níveis), Modelos de Documentos, Caixa de Entrada e Mobile PWA

- [ ] **Tela Inicial Parametrizável (Analista vs. Gestor)**:
  - Alterne para **Carlos Lima (Analista Fiscal)** e confirme que o sistema abre direto na **Agenda Fiscal** no modo **Calendário Mensal**.
  - Alterne para **Marina Souza (Admin)** e confirme que abre no **Painel Operacional**.
  - Em **Equipe e CRC**, edite um colaborador e teste alterar **Tela Inicial ao Entrar** e **Visualização Padrão da Agenda**.
- [ ] **Agenda Fiscal — Mês de Vencimento (`due_month`), 3 Níveis e `Sincronizar Mês`**:
  - Selecione `12/2026 (Dez)` no topo e confirme que o Calendário exibe **Dezembro de 2026** (tudo que vence no mês corrente).
  - Filtre pelas pílulas `100% Interno`, `Guias p/ Cliente` e `Docs p/ Cliente`.
  - Clique em **+ Nova Regra / Tarefa** → crie uma **Tarefa Única** com arquivo anexado e verifique a criação automática na pasta do Cofre.
  - Clique em **Sincronizar Mês** e confirme que o banner mostra números reais (sem `undefined`) e **não** altera/reabre rotinas já concluídas.
- [ ] **Regras Fiscais & Modelos (Visualizador de PDF + Regras Item a Item)**:
  - Acesse **Gestão & Configurações → Regras Fiscais & Modelos → Modelos de Documentos**.
  - Abra **Editar & Testar PDF** em `GFD`, suba um PDF real da Guia do FGTS Digital, verifique a pré-visualização do PDF + aba **Texto Extraído** + extração automática de **CNPJ Raiz (8 dígitos)**, **Competência**, **Vencimento** e **Valor**.
  - Salve o modelo, feche e reabra: confirme que **as regras e o PDF de exemplo permanecem persistidos**.
- [ ] **Caixa de Entrada Inteligente em Lote**:
  - Acesse **Operação Diária → Caixa de Entrada**, suba múltiplos PDFs (DARF, GFD, Holerites), verifique o score de confiança e suba o mesmo arquivo novamente para validar o alerta de **Duplicata SHA-256**.
  - Aprove em lote (`Aprovar & Enviar`) e confirme que a guia aparece no **Portal do Cliente** em **Impostos & Guias** (`Baixar PDF`, `Marcar Pago`, `Comprovante`) e na pasta correta do **Cofre** (sem poluir a Triagem).
- [ ] **Cofre do Cliente sem Vazamentos**:
  - Entre como **Padaria Pão Quente** (`contato@paoquente.com`).
  - Confirme que não existe aba `Agenda Fiscal` no menu lateral, que o **Cofre de Documentos** abre direto nas **Pastas do Cofre** (sem `Fila de Triagem` nem `Pendências por Cliente`) e que rotinas `100% Interno` não aparecem em nenhum lugar do portal.
- [ ] **Versão Mobile-First PWA**:
  - Redimensione o navegador para largura mobile (`< 1024px`) ou acesse pelo celular: verifique a barra inferior fixa, a caixa de entrada rápida de **Solicitações** e o chat com respostas rápidas.

---

## 11. Checklist Técnico Final (Produção & Deploy)

- [ ] **Healthcheck**: Com o servidor rodando, acesse `http://localhost:3000/api/v1/health` e confirme retorno `200 OK` com `status: "ok"` e `storage_driver: "local"`.
- [ ] **Exportar Schema PostgreSQL** (opcional):
  ```powershell
  npm run db:pg-schema
  ```
- [ ] **Deixar a base 100% limpa para produção após encerrar os testes**:
  ```powershell
  npm run db:reset
  ```
- [ ] **Build final de produção**:
  ```powershell
  npm run build
  ```
