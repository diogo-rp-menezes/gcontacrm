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

### 1.3 Catálogo de Serviços e Comunicação (`/servicos` e `/comunicacao`)
- **Tipos de Serviço (`/servicos`)**: define o que o cliente pode solicitar, qual departamento atende, o prazo SLA em **dias úteis** (já considerando feriados nacionais) e os campos dinâmicos do formulário.
  - [ ] Abra um serviço existente (ex.: *Emissão de CND Federal*), veja o **Construtor de Campos Dinâmicos** e os indicadores de tempo médio de resolução.
- **Comunicação e Agenda (`/comunicacao`)**: central de SMTP, templates de e-mail, comunicados em lote e diagnóstico dos subsistemas nativos.
  - [ ] Crie ou edite um **Modelo de E-mail** usando variáveis como `{{cliente_nome}}` e `{{escritorio_nome}}`.
  - [ ] Envie um comunicado de teste para 1 ou mais clientes e verifique o registro na **Caixa de Saída (Outbox)** (funciona mesmo sem SMTP configurado).
  - [ ] Clique em **Executar Diagnóstico** para confirmar os 6 subsistemas nativos com status saudável.

---

## Cenário 2 — Entrada de Novo Cliente (Cadastro, Carteira e Onboarding)

Simule a chegada de uma nova empresa cliente no escritório — do cadastro inicial ao provisionamento de pastas e responsáveis.

### 2.1 Cadastro com Validação RFB (CNPJ Numérico, Alfanumérico 2026 ou CPF)
- [ ] Acesse **Operação Diária → Carteira de Clientes** (`/clientes`).
- [ ] Clique em **+ Novo Cliente** e cadastre uma empresa de teste (ou clique em **Importar CSV** para testar a pré-validação em lote):
  - **Dica**: se quiser testar os PDFs reais da GConta (DARF, GFD, Folha e Holerite) na Jornada 2, cadastre a empresa com o CNPJ **`41.238.799/0001-36`** (Razão Social: `GCONTA GESTAO CONTABIL LTDA`, Nome Fantasia: `GConta`, Regime: `SIMPLES` ou `PRESUMIDO`)!
  - Teste digitar um CNPJ inválido e confirme que o sistema bloqueia pelo Módulo 11.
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
