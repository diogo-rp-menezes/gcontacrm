# Guia 01 — Jornada do Gestor: Configuração, Equipe e Carteira

> **Perfil recomendado para esta jornada**: **Marina Souza** (`marina@escritorio.com` — Admin / Gerente Fiscal).
> **Objetivo**: Conhecer a visão gerencial do escritório, parametrizar equipe/serviços/comunicação e simular a entrada completa de um novo cliente.

---

## Cenário 1 — Setup do Escritório, Equipe, CRC e Tela Inicial Parametrizável

### 1.1 Conhecendo o Painel Operacional (`/painel`)
O **Painel Operacional** é a sala de comando do sócio e dos gerentes.
- **Para que serve**: enxergar gargalos de SLA, volume de solicitações nos últimos 30 dias, obrigações em atraso, quem está online agora e o feed de atividades da equipe em tempo real.
- **Como validar**:
  - [ ] Entre como **Marina Souza** (`marina@escritorio.com`) e confirme que a tela inicial automática é o **Painel Operacional**.
  - [ ] No seletor de departamento do topo, alterne entre **Todos os Departamentos**, **Fiscal**, **Contábil** e **Departamento Pessoal** e observe os KPIs e gráficos se recalculando.
  - [ ] Role até o bloco de **Desempenho de SLA por Departamento** e teste o botão de exportar relatório **CSV**.
  - [ ] Observe os cards de **Presença da Equipe** e **Atividade Recente**.

### 1.2 Organizando Departamentos e Equipe (`/departamentos` e `/equipe`)
Em **Gestão & Configurações**, você define a estrutura do escritório e como cada colaborador trabalha.
- **Como validar**:
  - [ ] Acesse **Departamentos** (`/departamentos`), clique em **Fiscal** e confira a meta de SLA (`90%`), gerente titular, serviços vinculados e carga da equipe.
  - [ ] Acesse **Equipe e CRC** (`/equipe`) e clique em **Editar** no colaborador **Carlos Lima**:
    - Observe o status de validade do **CRC**, o limite de atendimentos simultâneos (`max_concurrent`), o controle de **Férias / Ausência** e o checkbox **Acesso amplo em todas as telas**.
    - Confira os dois campos de parametrização da interface:
      - **Tela Inicial ao Entrar**: deixe em `Automático` (para analista abrir direto na **Agenda Fiscal**) ou teste trocar para `Solicitações`, salvar, alternar para Carlos Lima e voltar para `Automático`.
      - **Visualização Padrão da Agenda**: deixe em `Automático` (analista → **Calendário Mensal**; gestor → **Matriz**) ou escolha uma visão fixa.
  - [ ] Teste o recurso de **Ausência / Redistribuição**: marque um colaborador em férias e veja o assistente sugerindo substitutos com menor carga.

### 1.3 Catálogo de Serviços, Configurações do Escritório (Gmail/WhatsApp) e Comunicados
- **Tipos de Serviço (`/servicos`)**: define o que o cliente pode solicitar, qual departamento atende, o prazo SLA em **dias úteis** (já considerando feriados nacionais) e os campos dinâmicos do formulário.
  - [ ] Abra um serviço existente (ex.: *Emissão de CND Federal*), veja o **Construtor de Campos Dinâmicos** e os indicadores de tempo médio de resolução.
- **Configurações do Escritório (`/configuracoes` — exclusivo Admin / Gestor)**: centraliza todas as configurações separadas da operação diária em **4 abas**:
  - [ ] **Aba 1 — E-mail & SMTP (Gmail)**: clique no preset **Gmail / Google**, siga o **Wizard em 3 passos** (Senha de App de 16 letras — espaços removidos automaticamente), clique em **Salvar Configuração de E-mail** e valide clicando em **Testar Conexão & Enviar E-mail** no card à direita.
  - [ ] **Aba 2 — WhatsApp (Evolution / Meta)**: selecione **Evolution API** (ou **Meta Cloud API** / **Manual `wa.me`**), informe URL Base, Instância (ex.: `ContaCRM`) e API Key, salve e clique em **Enviar Mensagem de Teste** com o checkbox **"Anexar PDF de teste"** marcado para validar a chegada do PDF real no celular.
  - [ ] **Aba 3 — Modelos de Mensagem**: crie ou edite um modelo usando variáveis como `{{cliente}}` e `{{competencia}}`.
  - [ ] **Aba 4 — Escritório, Pastas & Sistema**: confira o link global **iCal**, a padronização de pastas do Cofre e o diagnóstico dos subserviços nativos.
- **Comunicados (`/comunicacao`)**: tela 100% focada em ação diária (sem botões administrativos).
  - [ ] No modo **Em Lote**, confirme que o sistema trava o canal em **Apenas E-mail** (proteção anti-ban do WhatsApp) e dispare um comunicado de teste.
  - [ ] Alterne para o modo **Individual**, selecione **WhatsApp** (ou **Ambos**) e envie uma mensagem pontual de teste, conferindo o histórico com badges de canal (`E-mail` / `WhatsApp`) na Caixa de Saída.

---

## Cenário 2 — Entrada de Novo Cliente (Cadastro, Carteira e Onboarding)

Simule a chegada de uma nova empresa cliente no escritório — do cadastro inicial ao provisionamento de pastas e responsáveis.

### 2.1 Cadastro com Validação RFB (CNPJ Numérico, Alfanumérico 2026 ou CPF)
- [ ] Acesse **Operação Diária → Carteira de Clientes** (`/clientes`).
- [ ] Clique em **+ Novo Cliente** e cadastre uma empresa de teste (ou clique em **Importar CSV** para testar a pré-validação em lote):
  - **Dica**: se quiser testar os PDFs reais da GConta (DARF, GFD, Folha e Holerite) na Jornada 2, cadastre a empresa com o CNPJ **`41.238.799/0001-36`** (Razão Social: `GCONTA GESTAO CONTABIL LTDA`, Nome Fantasia: `GConta`, Regime: `SIMPLES` ou `PRESUMIDO`)!
  - Teste digitar um CNPJ inválido e confirme que o sistema bloqueia pelo Módulo 11.
  - **Preferência WhatsApp**: se o cliente preferir receber guias diretamente no WhatsApp (ex.: clientes com pouca familiaridade com portais web), marque o checkbox **"Preferência: enviar guias e entregas pontuais por WhatsApp"** logo abaixo do telefone.
- [ ] Salve o cadastro e abra o **Painel Visão 360°** do cliente recém-criado.

### 2.2 QSA, Responsáveis por Departamento, Permissões do Cofre e Onboarding
- [ ] Na aba **Sócios (QSA)** do cliente, adicione um sócio com CPF e confirme que o CPF aparece **mascarado** (`***.456.789-**`) por conformidade LGPD.
- [ ] Na aba **Responsáveis / Carteira**, vincule:
  - Departamento **Fiscal** → Titular: **Carlos Lima** | Substituto: **Marina Souza**.
  - Departamento **Departamento Pessoal** → Titular: **João Alves**.
- [ ] Na aba **Permissões do Cofre**, configure o que o cliente poderá fazer no portal (ex.: visualizar e enviar arquivos = sim; excluir = não).
- [ ] Na aba **Notas Internas**, adicione uma nota interna fixada (ex.: *"Cliente prefere guias até dia 15"*) — na Jornada 4 você confirmará que o cliente **nunca** vê essa nota.
- [ ] Abra a aba **Onboarding** e avance 1 ou 2 etapas do checklist de entrada, observando a barra de progresso e o **Score de Saúde 360°** (`Crítico`, `Atenção`, `Em dia`).

---

**Próximo passo:** siga para o **[Guia 02 — Fechamento Fiscal & DP](./02-JORNADA-FECHAMENTO-FISCAL-E-DP.md)** para configurar regras, testar leitura de PDFs reais e rodar o fechamento em lote!
