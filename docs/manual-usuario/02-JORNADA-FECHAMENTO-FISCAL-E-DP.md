# Guia 02 — Jornada de Fechamento Fiscal & DP

> **Perfis usados nesta jornada**: **Marina Souza** (Admin, para configurar regras/modelos de todos os departamentos) e **Carlos Lima** (Analista Fiscal, para operar o dia a dia).
> **Objetivo**: Dominar o novo motor fiscal em 3 níveis, ensinar o sistema a ler seus PDFs reais e executar o fechamento mensal em lote pela Caixa de Entrada.

---

## Cenário 3 — Regras Fiscais e Modelos de Documentos com PDF Real

Acesse **Gestão & Configurações → Regras Fiscais & Modelos** (`/regras-fiscais`) logado como **Marina Souza**.

### 3.1 Criando e Editando Regras de Obrigações (Aba 1)
Entenda os **3 Destinos & Visibilidades** antes de criar uma regra:
- **`100% Interno`**: rotinas que só a equipe vê (ex.: *Transmitir eSocial*, *PGDAS-D*, *DCTFWeb*, *Fechar Folha*). Nunca aparece para o cliente.
- **`Guia de Imposto`**: publica no Portal do Cliente em **Impostos & Guias** (com valor, vencimento, `Baixar PDF`, `Marcar Pago` e `Comprovante`) **somente após** o escritório anexar e publicar.
- **`Doc / Relatório`**: publica no Portal do Cliente em **Documentos Entregues** (ex.: *Holerites*, *Folha de Ponto*, *Balancete*), sem botão de pagamento.

- **Como validar**:
  - [ ] Clique em **+ Nova Regra Recorrente**.
  - [ ] Crie a regra **`GFD`** (*Guia FGTS Digital*):
    - **Departamento**: `Departamento Pessoal` | **Esfera**: `TRABALHISTA / DP`
    - **Destino & Visibilidade**: selecione **`Guia de Imposto`**
    - **Recorrência**: `Mensal` | **Dia de Vencimento**: `20` | **Feriado/Fim de semana**: `Antecipar`
    - **Competência de Referência**: `Mês anterior ao vencimento (-1)`
    - **Escopo de Aplicação**: teste alternar entre **Por Regime Tributário** e **Clientes Selecionados** (teste a busca por nome/CNPJ e o filtro rápido de regime no seletor escalável).
    - **Modelo de Documento Vinculado**: selecione **`GFD — Guia GFD — FGTS Digital`** e observe que a pasta do Cofre (`DP / Guias FGTS`) é preenchida automaticamente.
  - [ ] Salve a regra e confirme que ela aparece na lista com as badges `Guia p/ Cliente` e `Mensal`.

### 3.2 Configurando Modelos de Documentos com PDF Real (Aba 2)
Agora vá para a aba **Modelos de Documentos** — é aqui que você ensina o sistema a ler seus PDFs automaticamente sem precisar saber regex.

- **Como validar (testando com um PDF real da GFD / DARF / Folha / Holerite)**:
  - [ ] Clique em **Editar & Testar PDF** no modelo **`GFD`** (ou crie um novo modelo **`DARF`** / **`HOLERITE`**).
  - [ ] Na coluna esquerda, clique em **Carregar PDF de Exemplo** e suba um PDF real do seu computador (ex.: uma Guia do FGTS Digital).
  - [ ] **Resultado esperado imediato**:
    - O PDF real aparece renderizado no visualizador à esquerda.
    - Clique na aba **Texto Extraído** para conferir o texto real decodificado pelo motor `pdfjs-dist`.
    - No card verde **Leitura com suas regras atuais**, confira o **CNPJ / Raiz / CPF**, **Competência**, **Vencimento**, **Valor** e **Confiança (%)**.
  - [ ] Na coluna direita (**Identificadores & Campos Extraídos**), teste adicionar um identificador item a item:
    - Exemplos reais de configuração por tipo de PDF brasileiro:
      - **GFD (FGTS Digital)**: Finalidade `CNPJ / CPF da Empresa` → Máscara **`CNPJ Raiz 8 dígitos (XX.XXX.XXX)`** → Âncora `CPF/CNPJ do Empregador`; Valor → Âncora `Valor a recolher`.
      - **DARF (DCTFWeb)**: Finalidade `Competência` → Máscara **`MMMM/AAAA`** (*Março/2024*); Valor → Âncora `Valor Total do Documento`.
      - **Holerites**: Finalidade `Competência` → Máscara **`MMMM de AAAA`** (*Outubro de 2026*).
    - Observe que ao adicionar ou remover um identificador, o card de leitura à esquerda **re-testa automaticamente**.
  - [ ] Clique em **Salvar Modelo**, feche o modal e clique novamente em **Editar & Testar PDF**:
    - **Resultado esperado**: tanto os identificadores salvos quanto o **PDF de exemplo** reaparecem automaticamente carregados.

---

## Cenário 4 — Rotina Diária do Analista na Agenda Fiscal

Alterne o perfil para **Carlos Lima** (`carlos@escritorio.com` — Analista Fiscal).

### 4.1 Abertura Automática no Calendário do Mês Corrente
- [ ] **Resultado esperado ao alternar para Carlos Lima**:
  - O sistema abre **automaticamente na Agenda Fiscal** (`/agenda-fiscal`) já no modo **Calendário Mensal** (sem precisar clicar em nada).
  - No topo, o filtro mostra `Filtro: Meu Cadastro • Fiscal` (isolamento RBAC da carteira dele).
  - Com `12/2026 (Dez)` selecionado no topo, o Calendário exibe **Dezembro de 2026** com tudo o que **vence em Dezembro** (mesmo que a competência de referência da guia seja `11/2026`).

### 4.2 Filtros de Visibilidade, `Sincronizar Mês`, Tarefa Única e Execução Manual
- [ ] Teste as pílulas de visibilidade: **`Todas`**, **`100% Interno`**, **`Guias p/ Cliente`** e **`Docs p/ Cliente`**.
- [ ] Clique em **+ Nova Regra / Tarefa** → selecione a aba **`Tarefa Única / Avulsa (Data Fixa)`**:
  - Escolha um cliente, defina destino `Guia de Imposto` ou `Doc / Relatório`, informe uma data deste mês, clique em **Procurar arquivo...** para anexar um PDF na hora e salve.
  - **Resultado esperado**: a tarefa já nasce concluída e publicada no Cofre do cliente.
- [ ] Clique em qualquer dia com vencimento no **Calendário** → no card lateral direito, clique em **Executar / Baixar** (ou **Anexar & Enviar**):
  - Se for rotina `100% Interno`: anexe um recibo opcional (fica privado à equipe) e conclua.
  - Se for `Guia de Imposto`: informe o **Valor da Guia (R$)**, anexe o PDF, opcionalmente marque os checkboxes **`Enviar por E-mail`** e/ou **`Enviar por WhatsApp`** (este último já vem pré-marcado com a badge **`Preferência do cliente`** se ativado no cadastro do cliente!) e clique em **Anexar, Baixar & Publicar**.
  - **Resultado esperado**: além de publicar no Portal e no Cofre, o cliente recebe o PDF real em anexo no E-mail e/ou WhatsApp marcados.
  - Clique novamente na guia já publicada e teste o fluxo de **Retificação** (substituir arquivo/valor e notificar o cliente).
- [ ] Clique em **`Sincronizar Mês`** no topo:
  - **Resultado esperado**: o banner verde exibe números reais (zero `undefined`) e **nenhuma** rotina que você acabou de concluir é reaberta ou duplicada.

---

## Cenário 5 — Fechamento em Lote na Caixa de Entrada Inteligente

Acesse **Operação Diária → Caixa de Entrada** (`/caixa-entrada`).

- [ ] Clique em **Procurar arquivos em lote...** (ou arraste) e selecione de **2 a 5 PDFs reais** de uma só vez (ex.: DARF, GFD, Holerite, Extrato de Folha).
- [ ] **Resultado esperado**:
  - Cada arquivo aparece listado com seu **Score de Confiança (`0–100%`)**, sinais encontrados (`Modelo identificado`, `CNPJ/Raiz casado`, `Competência`, `Obrigação em aberto` ou badge **`Retificação`**).
  - Se algum cliente não tiver sido encontrado (ex.: empresa ainda não cadastrada), selecione o cliente no dropdown inline da linha.
- [ ] **Teste Anti-Duplicidade SHA-256**: suba **exatamente o mesmo PDF** novamente.
  - **Resultado esperado**: o arquivo entra marcado com o alerta vermelho **`Duplicata SHA-256`** na aba `Duplicatas SHA-256`, impedindo envio dobrado por acidente.
- [ ] **Opcional (Envio Externo com PDF Anexo)**: na barra superior, se desejar disparar também por E-mail ou WhatsApp ao aprovar, marque os checkboxes **`E-mail`** e/ou **`WhatsApp`** *(proteção anti-ban: com WhatsApp marcado, o lote aceita no máximo 10 arquivos por vez e aplica pausa aleatória de 4 a 8 segundos entre envios)*.
- [ ] Clique em **Selecionar prontos** e depois em **`Aprovar & Enviar (N)`**:
  - **Resultado esperado em uma única transação**:
    1. Os arquivos vão para a aba `Aprovados`.
    2. Cada arquivo é salvo na pasta correta do **Cofre do Cliente** já como `APPROVED` (sem poluir a Fila de Triagem!).
    3. As obrigações correspondentes na **Agenda Fiscal** são baixadas automaticamente.
    4. Os usuários do **Portal do Cliente** recebem notificação e passam a ver a guia/documento imediatamente.

---

**Próximo passo:** siga para o **[Guia 03 — Atendimento, Cofre e Mobile PWA](./03-JORNADA-ATENDIMENTO-COFRE-E-MOBILE.md)**!
