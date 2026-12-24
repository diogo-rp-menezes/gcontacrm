# 05 — Agenda Fiscal (3 Níveis), Modelos de Documentos e Caixa de Entrada

Este guia documenta a arquitetura funcional e técnica da nova geração do motor fiscal e documental do **ContaCRM**, projetada para refletir com fidelidade a rotina real de escritórios contábeis brasileiros.

---

## 1. Separação Estrita em 3 Níveis de Visibilidade

Toda rotina recorrente ou tarefa única na Agenda Fiscal possui um `delivery_mode` explícito:

| Modo (`delivery_mode`) | Quem vê? | Exemplos Reais | O que acontece na baixa / entrega |
| :--- | :--- | :--- | :--- |
| **`internal` (`100% Interno`)** | Apenas equipe do escritório | Transmitir eSocial, PGDAS-D, DCTFWeb, EFD-Contrib, Fechar Folha | Conclui internamente; recibo opcional vai para o Cofre com `client_visible = 0`. **Nunca** aparece no Portal do Cliente, `.ics` do cliente ou notificações do cliente. |
| **`client_tax` (`Guia de Imposto`)** | Equipe + Cliente (**somente após publicada**) | DAS, DARF Previdenciário, GFD (FGTS Digital), ISS, ICMS | Anexa PDF no Cofre (`review_status = 'APPROVED'`, `client_visible = 1`), publica no Portal do Cliente em **Impostos & Guias** com valor, vencimento, `Baixar PDF`, `Marcar Pago` e `Comprovante`. |
| **`client_doc` (`Doc / Relatório`)** | Equipe + Cliente (**somente após publicada**) | Holerites, Folha de Ponto, Extrato Mensal de Folha, Balancete | Anexa arquivo no Cofre (`review_status = 'APPROVED'`, `client_visible = 1`) e publica no Portal do Cliente em **Documentos Entregues** (sem cobrança de pagamento). |

### Blindagem contra Vazamento ao Cliente
O isolamento é garantido no backend (`server/routes/office.ts`) em **todos** os pontos de saída:
1. `GET /api/v1/obligations`
2. `GET /api/v1/obligations/export.ics`
3. `GET /api/v1/public/calendars/:token.ics` (quando o token pertence a `client_user`)
4. `GET /api/v1/fiscal-tasks` (+ exportações `.ics` / `.csv` retornam vazio para `client_user`)
5. `GET /api/v1/client-portal/dashboard` (`upcoming_obligations`, `published_taxes` e `delivered_documents`)

---

## 2. Recorrência, `competence_offset`, `due_month` e `Sincronizar Mês`

- **Recorrências suportadas**: `monthly` (mensal), `quarterly` (trimestral com meses configuráveis), `yearly` (anual com mês configurável) e `once` (tarefa única/avulsa com data fixa e anexo imediato opcional).
- **Competência de Referência (`competence_offset`)**:
  - `-1` (mês anterior — padrão DAS, GFD, DARF, eSocial): uma guia que vence em **12/2026** nasce com competência **`2026-11`**.
  - `0` (mesmo mês).
  - `-12` (ano anterior — padrão DEFIS, ECD, ECF).
- **Filtro da Agenda por Mês de Vencimento (`due_month`)**:
  - Ao selecionar `12/2026 (Dez)` no topo da **Agenda Fiscal**, o sistema consulta `GET /obligations?due_month=2026-12`, exibindo exatamente **tudo o que vence em Dezembro/2026** no Calendário, Matriz e Lista.
- **Botão `Sincronizar Mês` (100% Idempotente)**:
  - Executa `syncObligationsForClients` (`INSERT OR IGNORE` na chave única `client_id + template_id + competence`) + `runFiscalAutomations`.
  - **Garantia**: rotinas já concluídas, publicadas, pagas ou com arquivo anexado **nunca** são apagadas, reabertas ou duplicadas.

### Régua de Automação em 2 Estágios (`evaluateDeadlineAutomations`)
1. **Estágio 1 — Produção Interna**: para obrigações em aberto (`internal`, `client_tax` não publicada, `client_doc` não publicada), gera apenas tarefas/alertas internos para a equipe. **Zero lembretes ao cliente.**
2. **Estágio 2 — Cobrança de Pagamento ao Cliente**: dispara lembrete ao cliente **exclusivamente** para `client_tax` quando `published_to_client_at IS NOT NULL` e `client_paid_at IS NULL`, respeitando `client_reminder_days_before`.

---

## 3. Modelos de Documentos & Motor de Extração (`pdfjs-dist`)

Gerenciados em **Gestão & Configurações → Regras Fiscais & Modelos** (`/regras-fiscais`):

- **Leitor Real de PDF (`server/pdfExtractor.ts`)**: usa **`pdfjs-dist`** (Mozilla, JS puro) para decodificar fontes TrueType/CID/ToUnicode de PDFs reais brasileiros (Caixa FGTS Digital, Receita Federal DARF/DAS, sistemas de folha) ordenando os blocos de texto por `(Y, X)`.
- **Modal em 2 Colunas com Visualizador de PDF Persistido**:
  - À esquerda: upload e visualização do PDF de exemplo salvo no banco (`POST/GET /document-models/:id/sample`), aba **Texto Extraído** e card **Leitura com suas regras atuais** ao vivo.
  - À direita: **Construtor Item a Item** (`field_rules_json`) com Finalidade, Tipo de Dado, Âncora e Máscara:
    - **Datas / Competência**: `MM/AAAA` (`03/2024`), `MMMM/AAAA` (`Março/2024`), `MMMM de AAAA` (`Outubro de 2026`), `DD/MM/AAAA` (`19/04/2024`), `AAAA-MM`, `MMAAAA`.
    - **CNPJ / CPF**: `CNPJ_14` (numérico e alfanumérico RFB 2026), **`CNPJ_ROOT_8`** (8 dígitos do FGTS Digital casando com a matriz `/0001`), `CPF_11`.
    - **Valor**: `BRL_CURRENCY` (com ou sem `R$`, ex.: `Valor a recolher 499,22`, `Valor Total do Documento 653,39`).
- **Vínculo Bidirecional**: uma Regra da Agenda pode vincular seu Modelo de Documento diretamente no modal da Regra ou no modal do Modelo — ambos mantêm `document_models.linked_template_id` sincronizado.

---

## 4. Caixa de Entrada Inteligente (`/caixa-entrada`)

Rotina operacional dedicada em **Operação Diária → Caixa de Entrada**:

1. **Upload em Lote**: arraste ou selecione até **30 arquivos** (`POST /smart-inbox/upload`).
2. **Análise Automática**:
   - Calcula **SHA-256** e marca duplicatas exatas (`status = 'duplicate'`).
   - Extrai texto com `pdfjs-dist` e roda `matchDocumentToObligation` (`src/lib/documentMatcher.ts`) gerando `confidence_score` (`0–100%`) e sinais explicáveis.
   - Se a obrigação correspondente já tiver sido publicada, sinaliza automaticamente o modo **Retificação**.
3. **Revisão e Aprovação em Lote**:
   - Correção inline de Modelo, Cliente, Competência, Vencimento e Valor (`PATCH /smart-inbox/:id`).
   - Aprovação individual (`POST /smart-inbox/:id/approve`) ou em lote (`POST /smart-inbox/approve-batch`) em transação atômica: arquiva no Cofre (`review_status = 'APPROVED'`), baixa/retifica a obrigação, fecha tarefas fiscais vinculadas e notifica o cliente.
