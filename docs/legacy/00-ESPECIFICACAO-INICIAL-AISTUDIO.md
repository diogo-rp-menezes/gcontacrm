> **[DOCUMENTO LEGADO — ARQUIVO HISTÓRICO]**
> - **O que era**: Especificação original gerada no AI Studio prevendo NestJS, PostgreSQL, Redis/BullMQ e dependência do Google Workspace (OIDC, Drive, Chat, Meet). Ficava originalmente em `public/assets/aistudio/`.
> - **Por que mudou**: Para eliminar custos e dependências obrigatórias de terceiros, o ContaCRM foi consolidado em uma arquitetura **100% Nativa** (Express + SQLite WAL + WebSocket/WebRTC + Cofre próprio + `pdfjs-dist`).
> - **O que virou**: Substituído por [docs/01-DOCUMENTACAO-TECNICA.md](../01-DOCUMENTACAO-TECNICA.md).

# ContaCRM – Modelo de dados e API REST v1

Especificação técnica do backend para o MVP web e o futuro app mobile, derivada do protótipo.

## 1. Arquitetura sugerida

- **Backend:** Node.js + NestJS (ou equivalente), PostgreSQL 16, Redis para filas e cache.
- **Autenticação:** Google OIDC (Workspace) + JWT próprio + 2FA TOTP.
- **Arquivos:** continuam no Google Drive, sem cópia local. A API atua como proxy.
- **Jobs assíncronos (BullMQ):** geração de obrigações, lembretes, alertas de SLA e envio de notificações (e-mail e push).
- **Clientes da API:** o front web e o app mobile consomem os mesmos endpoints.
- **Convenções do banco:** id UUID, created\_at e updated\_at, deleted\_at (soft delete) e tenant\_id opcional, caso o produto vire SaaS multiescritório.

## 2. Modelo de dados

**Identidade e organização**

- **users:** id, email (único), google\_sub, role (admin, employee, client\_user), totp\_secret (cifrado), totp\_enabled, status, last\_login\_at.
- **departments:** id, name (único), manager\_id (employees, opcional), active.
- **employees:** id, user\_id, name, email Google, department\_id, active, max\_concurrent (limite opcional de solicitações ativas).

**Clientes (atributos para RFB)**

- **clients:** id, document\_type (CNPJ ou CPF), document (varchar 14, **alfanumérico**, único), legal\_name, trade\_name, tax\_regime (MEI, SIMPLES, PRESUMIDO, REAL, PF), company\_size (MEI, ME, EPP, MEDIO, GRANDE), legal\_nature (código da natureza jurídica), main\_cnae, secondary\_cnaes (text\[\]), state\_registration, municipal\_registration, opened\_at, email, phone, address (jsonb: cep, logradouro, numero, complemento, bairro, cidade, uf, ibge), status (active, inactive), notes.
- **client\_partners (QSA):** id, client\_id, name, cpf, role, share\_pct.
- **client\_users (acesso ao portal):** id, client\_id, user\_id, name, phone, is\_primary.

* **client\_assignments (carteira):** id, client\_id, department\_id, employee\_id, backup\_employee\_id (substituto, opcional), starts\_at, ends\_at (opcional). Único por (client\_id, department\_id) enquanto ativo. Substitui o antigo campo único de responsável em clients.

**Documentos e RBAC do cliente**

- **drive\_links:** id, client\_id, drive\_folder\_id, folder\_url, mode (proxy ou direct), linked\_by, linked\_at.
- **client\_permissions:** client\_id (PK), can\_view, can\_upload, can\_create\_folder, can\_delete.

**Solicitações**

- **request\_types:** id, name, description, department\_id, sla\_days, active.
- **request\_type\_fields:** id, request\_type\_id, key, label, field\_type (text, textarea, number, date, file, select, checkbox), options (jsonb), required, position, validation (jsonb).
- **requests:** id, protocol (sequencial legível, ex.: 2026-000123), client\_id, request\_type\_id, department\_id, assignee\_id, status, priority, due\_at, data (jsonb com os valores), type\_snapshot (jsonb com o schema na criação, para preservar rótulos se o tipo for editado depois), created\_by, closed\_at, google\_chat\_space.
- **request\_attachments:** id, request\_id, drive\_file\_id, name, mime, size, uploaded\_by.
- **messages:** id, request\_id, sender\_user\_id, body, google\_message\_id, created\_at, read\_at.
- **request\_events:** id, request\_id, type (created, assigned, reassigned, status\_changed, message), actor\_user\_id, payload (jsonb). Alimenta a linha do tempo da solicitação.

**Obrigações fiscais**

- **obligation\_templates:** id, code (DAS, DCTF…), name, due\_rule (jsonb: dia, periodicidade, ajuste para dia útil), regimes (text\[\]), active.
- **client\_obligations:** id, client\_id, template\_id, competence (AAAA-MM), due\_date, status (pending, done, late), done\_at, done\_by.

**Transversais**

- **notifications:** id, user\_id, type, title, body, entity\_type, entity\_id, channels (email, push, in\_app), read\_at, sent\_at.
- **device\_tokens:** id, user\_id, platform (ios, android), token.
- **audit\_logs (somente inserção):** id, actor\_user\_id, action, entity\_type, entity\_id, before (jsonb), after (jsonb), ip, user\_agent, created\_at.

**Relações principais:** department 1–N employees; department 1–N request\_types; client 1–N requests; request\_type 1–N request\_type\_fields; request 1–N messages e events; client 1–1 drive\_link e client\_permissions; client 1–N client\_assignments (um responsável por departamento).

**Atenção ao CNPJ alfanumérico:** a Receita Federal passou a emitir CNPJ com letras e números (12 caracteres alfanuméricos + 2 dígitos verificadores), e os já existentes continuam numéricos. O campo precisa ser texto, e a validação deve usar o módulo 11 adaptado. O protótipo valida apenas dígitos. Confirme a regra vigente na norma da RFB antes de implementar.

## 3. RBAC

| Recurso | admin | employee | client\_user |
| --- | --- | --- | --- |
| Clientes | CRUD | CRUD, somente na própria carteira | Leitura do próprio |
| Departamentos, funcionários, tipos de solicitação | CRUD | Leitura | Tipos ativos (leitura) |
| Solicitações | Todas | Dos clientes da sua carteira ou atribuídas a ele | Somente do próprio cliente |
| Chat | Todos | Das suas solicitações | Das suas solicitações |
| Documentos | Gerir tudo | Gerir | Conforme client\_permissions |
| Obrigações | CRUD | CRUD | Leitura |
| Auditoria | Leitura | — | — |

### Carteira por funcionário

Cada funcionário só enxerga e altera os clientes da sua carteira. A carteira é definida **por departamento**: cada cliente tem no máximo um responsável em cada departamento (tabela client\_assignments), porque o mesmo cliente é atendido por Fiscal, Contábil e Pessoal ao mesmo tempo.

- **Quem vê o quê:** o employee acessa clientes, documentos, solicitações, chat e obrigações apenas dos clientes em que tem vínculo. O gerente (departments.manager\_id) tem acesso total: vê e edita todos os clientes, documentos, solicitações, chat e obrigações, de qualquer departamento. O admin também vê tudo e, além disso, gerencia usuários, departamentos e tipos de solicitação.
- **Solicitações:** o roteamento usa primeiro o responsável do cliente naquele departamento (seção 4), então a demanda cai com quem já atende o cliente.
- **Ausência:** se o responsável estiver inativo ou afastado, a solicitação vai para o substituto (backup\_employee\_id) e, sem substituto, para o gerente. Quem recebe passa a ter acesso ao cliente só enquanto a solicitação estiver aberta (status diferente de DONE e CANCELLED). O acesso é calculado a partir de requests.assignee\_id, sem tabela extra, e termina sozinho ao concluir ou cancelar. Cada acesso fica registrado em audit\_logs.
- **Transferência em lote:** admin ou gerente move toda a carteira de um funcionário para outro (desligamento, férias longas) em uma única operação auditada.
- **Implementação:** o filtro é aplicado na consulta ao banco (cliente dentro da carteira), nunca só no front. Vale igualmente para o app mobile.

### Documentos no Drive: decisão importante

Os papéis nativos do Drive são grosseiros (reader, commenter, writer, fileOrganizer). Eles **não separam** enviar, criar pasta e excluir. Por isso a recomendação é:

- **Modo proxy (padrão):** o backend acessa o Drive com uma conta de serviço (ou delegação de domínio) e o cliente nunca recebe compartilhamento direto. Cada ação (listar, enviar, criar pasta, excluir) é validada contra client\_permissions antes de chamar a Drive API. Isso entrega o RBAC fino do protótipo e permite auditoria completa.
- **Modo direct (opcional):** compartilha a pasta com o e-mail Google do cliente como reader. Só serve para clientes que precisam apenas visualizar, e perde a auditoria das ações.

## 4. Regras de negócio

**Roteamento de solicitações**

1. O tipo da solicitação define o departamento.
2. Se o cliente tem responsável ativo nesse departamento em client\_assignments, a solicitação vai para ele. Se não, entre os funcionários ativos do departamento, escolhe-se quem tem menos solicitações ativas (status diferente de DONE e CANCELLED). Empate: o mais antigo sem atribuição recente.
3. Se max\_concurrent estiver estourado para todos, atribui ao gerente do departamento.
4. Registra o evento assigned e notifica o funcionário.

**Status:** OPEN → IN\_PROGRESS → WAITING\_CLIENT → DONE (ou CANCELLED). WAITING\_CLIENT pausa a contagem de SLA.

**SLA:** due\_at = criação + sla\_days do tipo (em dias úteis). Um job alerta o funcionário quando faltar 1 dia e marca a solicitação como atrasada após o vencimento.

**Obrigações:** um job mensal gera client\_obligations para cada cliente conforme o tax\_regime e as regras dos templates. Alertas 3 dias antes do vencimento.

**Notificações:** nova solicitação, reatribuição, mudança de status, nova mensagem, SLA próximo do vencimento e obrigação próxima. Canais: in\_app, e-mail e push.

## 5. Convenções da API

- **Base:** /api/v1, JSON, UTF-8, datas em ISO 8601, campos em snake\_case.
- **Autenticação:** Bearer JWT. Access token de 15 minutos e refresh token rotativo.
- **Paginação:** ?page=1&per\_page=25. Resposta com data e meta (total, page, per\_page).
- **Filtros e ordenação:** ?status=OPEN&client\_id=...&sort=-created\_at&q=texto.
- **Erros:** formato RFC 7807 (type, title, status, detail, errors\[\]).
- **Idempotência:** header Idempotency-Key em POSTs críticos (criar solicitação).
- **Limite de requisições:** rate limit por token, com headers X-RateLimit-\*.
- **Versionamento:** por prefixo de URL. Mudanças incompatíveis vão para /v2.

## 6. Endpoints

**Autenticação**

| Método | Rota | Acesso | Descrição |
| --- | --- | --- | --- |
| POST | /auth/google | público | Troca o id\_token do Google por sessão |
| POST | /auth/2fa/verify | pré-sessão | Valida o código TOTP |
| POST | /auth/refresh | autenticado | Renova o access token |
| POST | /auth/logout | autenticado | Revoga o refresh token |
| GET | /me | autenticado | Perfil e permissões |

**Clientes e documentos**

| Método | Rota | Acesso | Descrição |
| --- | --- | --- | --- |
| GET, POST | /clients | admin, employee | Listar (filtros) e criar |
| GET, PUT, DELETE | /clients/{id} | admin, employee | Detalhe, atualizar, inativar |
| GET, POST | /clients/{id}/partners | admin, employee | Sócios (QSA) |
| GET, PUT | /clients/{id}/drive-link | admin, employee | Pasta vinculada |
| GET, PUT | /clients/{id}/permissions | admin, employee | RBAC de documentos |
| GET | /clients/{id}/documents | conforme RBAC | Listar arquivos e pastas |
| POST | /clients/{id}/documents | can\_upload | Enviar arquivo (multipart) |
| POST | /clients/{id}/folders | can\_create\_folder | Criar pasta |
| DELETE | /documents/{fileId} | can\_delete | Excluir arquivo |

**Carteira:** GET e PUT em /clients/{id}/assignments (admin ou gerente do departamento) definem o responsável e o substituto por departamento. POST em /employees/{id}/portfolio/transfer move a carteira inteira para outro funcionário. GET /clients já devolve só os clientes da carteira do usuário logado; o admin pode usar ?scope=all.

**Solicitações e chat**

| Método | Rota | Acesso | Descrição |
| --- | --- | --- | --- |
| GET | /request-types | todos | Tipos ativos com campos |
| POST, PUT, DELETE | /request-types, /request-types/{id} | admin | Gerir tipos e campos |
| GET, POST | /requests | todos (escopo por papel) | Listar e abrir solicitação |
| GET | /requests/{id} | escopo por papel | Detalhe, dados e linha do tempo |
| PATCH | /requests/{id} | employee, admin | Status, prioridade, responsável |
| GET, POST | /requests/{id}/messages | participantes | Histórico e envio |
| POST | /requests/{id}/attachments | participantes | Anexo (vai para o Drive) |
| POST | /requests/{id}/meet | employee | Cria link do Google Meet |

**Escritório**

| Método | Rota | Acesso | Descrição |
| --- | --- | --- | --- |
| GET, POST | /departments | admin (POST), employee (GET) | Departamentos |
| PUT, DELETE | /departments/{id} | admin | Bloqueia exclusão com vínculos (409) |
| GET, POST | /employees | admin | Funcionários |
| PUT, DELETE | /employees/{id} | admin | Atualizar, inativar |

**Obrigações, notificações e auditoria**

| Método | Rota | Acesso | Descrição |
| --- | --- | --- | --- |
| GET | /obligations | todos (escopo) | Calendário (?from, ?to, ?client\_id) |
| PATCH | /obligations/{id} | employee, admin | Marcar como cumprida |
| GET | /notifications | autenticado | Lista e contagem de não lidas |
| PATCH | /notifications/{id}/read | autenticado | Marcar como lida |
| POST | /devices | autenticado | Registrar token de push (mobile) |
| GET | /audit-logs | admin | Filtros por usuário, entidade e período |
| GET | /dashboard | employee, admin | Dados dos cartões do painel |

Exclusões em recursos com histórico (clientes, funcionários) devem ser **soft delete / inativação**, para preservar a auditoria. Departamentos e tipos só podem ser removidos sem vínculos.

## 7. Exemplos de payload

POST /api/v1/clients

```json
{
  "document_type": "CNPJ",
  "document": "12345678000190",
  "legal_name": "Padaria Pão Quente LTDA",
  "trade_name": "Pão Quente",
  "tax_regime": "SIMPLES",
  "company_size": "ME",
  "main_cnae": "1091-1/02",
  "state_registration": "123.456.789",
  "opened_at": "2019-03-12",
  "email": "contato@paoquente.com",
  "address": { "cep": "80010-000", "cidade": "Curitiba", "uf": "PR" }
}
```

POST /api/v1/requests (os campos em data seguem o schema do tipo)

```json
{
  "client_id": "b1c2...",
  "request_type_id": "t2...",
  "data": { "tipo_certidao": "Federal", "observacoes": "Para licitação" }
}
```

Resposta 201: a solicitação criada, já com protocol, assignee, due\_at e status OPEN.

## 8. Trecho do OpenAPI 3.1

```yaml
openapi: 3.1.0
info:
  title: ContaCRM API
  version: 1.0.0
servers:
  - url: https://api.exemplo.com.br/api/v1
security:
  - bearerAuth: []
components:
  securitySchemes:
    bearerAuth:
      type: http
      scheme: bearer
      bearerFormat: JWT
  schemas:
    Client:
      type: object
      required: [document_type, document, legal_name, tax_regime, email]
      properties:
        id: { type: string, format: uuid, readOnly: true }
        document_type: { type: string, enum: [CNPJ, CPF] }
        document: { type: string, minLength: 11, maxLength: 14, pattern: '^[A-Z0-9]{11,14}$' }
        legal_name: { type: string }
        tax_regime: { type: string, enum: [MEI, SIMPLES, PRESUMIDO, REAL, PF] }
        company_size: { type: string, enum: [MEI, ME, EPP, MEDIO, GRANDE] }
        main_cnae: { type: string }
        email: { type: string, format: email }
    RequestCreate:
      type: object
      required: [client_id, request_type_id, data]
      properties:
        client_id: { type: string, format: uuid }
        request_type_id: { type: string, format: uuid }
        data: { type: object, additionalProperties: true }
    Problem:
      type: object
      properties:
        type: { type: string }
        title: { type: string }
        status: { type: integer }
        detail: { type: string }
paths:
  /clients:
    get:
      summary: Listar clientes
      parameters:
        - { name: q, in: query, schema: { type: string } }
        - { name: page, in: query, schema: { type: integer, default: 1 } }
      responses:
        '200': { description: Lista paginada }
    post:
      summary: Criar cliente
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/Client' }
      responses:
        '201': { description: Criado }
        '409': { description: Documento já cadastrado }
        '422': { description: Validação }
  /requests:
    post:
      summary: Abrir solicitação (roteada automaticamente)
      requestBody:
        required: true
        content:
          application/json:
            schema: { $ref: '#/components/schemas/RequestCreate' }
      responses:
        '201': { description: Criada com protocol, assignee e due_at }
```

## 9. Integrações Google

- **Login:** OIDC com Google Identity. O backend valida o id\_token e vincula google\_sub ao usuário.
- **Drive API v3:** conta de serviço com delegação de domínio (modo proxy). Escopo mínimo: drive.file ou drive, conforme a pasta já exista no Drive do escritório.
- **Google Chat:** o backend cria um space por solicitação (spaces.create) e adiciona o funcionário responsável. **Limitação:** o Chat só funciona bem para participantes com conta Google. Clientes sem Workspace ou conta Google não entram no space. Por isso a recomendação é que **a tabela messages seja a fonte da verdade**: portal e app conversam pela API, e o Google Chat espelha as mensagens para a equipe do escritório.
- **Google Meet:** gerado pela Calendar API (evento com conferenceData) e o link é anexado à solicitação.

## 10. Segurança e LGPD

- 2FA TOTP obrigatório para admin e employee, opcional para clientes.
- Dados pessoais (CPF, sócios, telefone) cifrados em repouso e mascarados nas listagens.
- audit\_logs imutável, com retenção definida em política.
- Papéis checados em todas as rotas, e o escopo (cliente, departamento) aplicado na camada de consulta.
- Upload com limite de tamanho e verificação de tipo MIME. Antivírus opcional antes de enviar ao Drive.
- Termo de consentimento do cliente e rotina de exportação e anonimização de dados sob solicitação do titular.

## 11. Próximos passos

1. Validar este modelo e fechar os papéis (já definidos: carteira por funcionário, gerente com acesso total e acesso temporário durante a solicitação aberta).
2. Gerar o esqueleto do projeto, as migrações e o OpenAPI completo.
3. Implementar na ordem: autenticação, clientes, departamentos e funcionários, tipos e solicitações com roteamento, chat, Drive, obrigações.
4. Integrar o protótipo web à API e depois iniciar o app mobile.
