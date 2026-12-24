# Guia 04 — Portal do Cliente, Segurança, Auditoria e Referência Rápida

> **Perfis usados nesta jornada**: **Padaria Pão Quente** (`contato@paoquente.com`) e **Marina Souza** (`marina@escritorio.com`).
> **Objetivo**: Validar a experiência limpa e sem vazamentos do Portal do Cliente, além dos controles de segurança (2FA, sessões, notificações e auditoria imutável).

---

## Cenário 8 — Experiência do Cliente no Portal e Auditoria Zero-Vazamento

### 8.1 Portal do Cliente Unificado (`Padaria Pão Quente`)
Alterne para **Padaria Pão Quente** (`contato@paoquente.com`) e verifique cada item abaixo:

- [ ] **Menu Lateral Enxuto (4 itens)**:
  - Confirme que aparecem **apenas**: `Início do Portal`, `Minhas Solicitações`, `Cofre de Documentos` e `Notificações`.
  - Confirme que **NÃO** existe menu `Agenda Fiscal`, `Caixa de Entrada`, `Regras Fiscais` nem menus administrativos.
- [ ] **Início do Portal (`/painel`) — Impostos & Guias**:
  - No bloco **Impostos & Guias** (coluna direita), confira a guia DAS (e quaisquer guias publicadas nos Cenários 4 e 5) exibindo competência, vencimento e valor em R$.
  - Clique em **`Baixar PDF`** para testar o download direto.
  - Clique em **`Marcar Pago`** (o badge muda para verde **`Pago`**) e teste também clicar em **`Comprovante`** para subir um PDF de comprovante de pagamento (vai automaticamente para `Fiscal / Comprovantes de Pagamento` no Cofre).
- [ ] **Início do Portal — Documentos Entregues**:
  - Se você publicou Holerites, Folha de Ponto ou Relatórios nos Cenários 4/5, confirme que eles aparecem no bloco **Documentos Entregues** com botão de download direto (sem botão "Marcar Pago").
- [ ] **Central de Pendências (Calendário e Lista)**:
  - Alterne entre **Calendário** e **Lista** no painel central e confirme que **nenhuma rotina interna do escritório** (`PGDAS-D`, `DCTFWeb`, `EFD-Contrib`, `eSocial`) aparece aqui.
- [ ] **Cofre de Documentos do Cliente (`/cofre`)**:
  - Clique em **Cofre de Documentos** no menu lateral.
  - **Resultado esperado**:
    - O título exibido é **Cofre de Documentos** (e não *"Cofre de Documentos e Triagem"*).
    - Abre **direto nas Pastas do Cofre** — **sem** os 4 KPIs internos de triagem, **sem** a aba `Fila de Triagem` e **sem** a aba `Pendências por Cliente`.
    - Pastas ou arquivos internos (`Papéis de Trabalho (Interno)`, recibos `client_visible = 0`) **não** aparecem.

### 8.2 Notificações, Segurança 2FA e Gestão de Sessões
- [ ] **Central de Notificações (Sino `🔔` no topo)**:
  - Clique no sino `🔔` no canto superior direito.
  - **Resultado esperado**: abre o feed cronológico **em Lista** (sem calendário duplicado), com filtros por categoria (`Prazos`, `Solicitações`, `Mensagens`, `Documentos`), `Marcar lidas`, `Arquivar lidas` e botão **Preferências** (incluindo Web Push e **Horário de Silêncio**).
- [ ] **Segurança e Agenda** (rodapé da barra lateral esquerda):
  - Clique em **Segurança e Agenda**.
  - Confira o QR Code de **2FA TOTP (RFC 6238)**, o link pessoal de assinatura **iCalendar (`.ics`)** com botão de rotacionar token, a lista de **Sessões Ativas** (dispositivo/SO/navegador) e a aba de **Troca de Senha**.

### 8.3 Trilha de Auditoria Imutável (Como Admin — Marina Souza)
- [ ] Volte para **Marina Souza** (`marina@escritorio.com`) → **Gestão & Configurações → Histórico e Auditoria** (`/auditoria`).
- [ ] Filtre por ação ou entidade (ex.: `obligation`, `smart_inbox`, `document_model`, `request`).
- [ ] Clique em um evento para abrir o **Inspetor de Diff (`Antes` vs. `Depois`)**:
  - Confirme que todas as ações executadas nos Cenários 1 a 8 foram registradas com ator, horário e detalhes (e que campos sensíveis como senhas/tokens aparecem redatados como `[OCULTADO]`).
- [ ] Teste exportar a auditoria filtrada em **CSV** e **JSON**.

---

## Apêndice — Referência Rápida do Dia a Dia

### Atalhos de Teclado Globais (Desktop)
| Atalho | Ação |
| :--- | :--- |
| `Ctrl + K` (ou `Cmd + K`) | Abre a **Busca Rápida Global** (clientes, protocolos e telas) |
| `Alt + D` | Vai para **Painel Operacional** (ou Início do Portal) |
| `Alt + S` | Vai para **Solicitações** |
| `Alt + C` | Vai para **Carteira de Clientes** *(escritório)* |
| `Alt + A` | Vai para **Agenda Fiscal** *(escritório)* |
| `Alt + O` | Vai para **Cofre de Documentos** |
| `Alt + G` | Vai para **Comunicados** *(escritório)* |
| `Alt + F` / `Esc` | Entra ou sai do **Modo Foco** (oculta barra lateral e topo em Solicitações e Cofre) |

### Glossário Rápido
- **Competência (`AAAA-MM`)**: mês de referência do fato gerador da guia/folha (ex.: DAS paga em `12/2026` tem competência `2026-11`).
- **Mês de Vencimento (`due_month`)**: mês em que o documento vence e precisa ser entregue (usado no filtro do topo da Agenda Fiscal).
- **CNPJ Raiz (8 dígitos)**: formato usado pelo **FGTS Digital (GFD)** (ex.: `41.238.799`), casado automaticamente pelo ContaCRM com a empresa `41.238.799/0001-36`.
- **SHA-256 (Anti-Duplicidade)**: impressão digital única do arquivo usada pela Caixa de Entrada para impedir o envio duplicado do mesmo PDF.
- **Retificação**: substituição controlada de uma guia ou documento já publicado anteriormente, atualizando o Cofre e notificando o cliente.

### Solução de Problemas Comuns (FAQ)
1. **"Subi um PDF na Caixa de Entrada e o cliente não foi identificado automaticamente"**
   - Verifique se o CNPJ (ou CNPJ Raiz 8 dígitos) da empresa está cadastrado em **Carteira de Clientes** com status `Ativo`. Você também pode selecionar o cliente manualmente na linha antes de clicar em `Aprovar & Enviar`.
2. **"O PDF foi escaneado como imagem (foto) e veio sem texto na aba Texto Extraído"**
   - O leitor nativo `pdfjs-dist` lê 100% dos PDFs digitais gerados por sistemas (Receita, Caixa, Folha), mas imagens puras sem camada de texto não possuem caracteres embutidos; nesses casos, selecione Modelo/Cliente inline na Caixa de Entrada e aprove normalmente.
3. **"Por que o analista só vê um departamento no dropdown de Regras?"**
   - Por segurança (RBAC), analistas sem *Acesso amplo* visualizam apenas o próprio departamento. Alterne para **Admin / Gerente** para gerenciar todos os departamentos.
4. **"Se eu clicar em `Sincronizar Mês` de novo, perco o que já baixei?"**
   - Não. A operação usa `INSERT OR IGNORE` e preserva 100% das rotinas concluídas, publicadas e pagas.
5. **"Por que o modo Em Lote de Comunicados não permite WhatsApp e a Caixa de Entrada limita a 10 itens com WhatsApp?"**
   - É uma proteção **anti-ban** para proteger o número de WhatsApp do escritório contra bloqueios por disparo em massa. Para envios em massa use **E-mail**; para **WhatsApp**, use disparos individuais ou lotes de até 10 documentos na Caixa de Entrada (com pausa automática de 4–8 segundos entre mensagens).
6. **"Deu erro `401 Authorization Required` do Nginx ao testar a Evolution API no Render"**
   - Quando a Evolution API está atrás de um Proxy Nginx + Cloudflare Tunnel, informe no campo **Global / Instance API Key** a **Global API Key** configurada no Nginx (em vez do token individual da instância).
