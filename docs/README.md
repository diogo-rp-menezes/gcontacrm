# Documentação Oficial — ContaCRM (Remix ContaCRM)

Bem-vindo à base documental técnica, funcional e arquitetural do **ContaCRM** — plataforma integrada de **Gestão Operacional para Escritórios de Contabilidade** e **Portal do Cliente**, construída sob uma arquitetura **100% Nativa e Autossuficiente** (sem dependência obrigatória de provedores externos como Google Drive, Google OAuth, Google Forms ou Google Meet).

---

## Índice da Documentação

1. **[01 — Documentação Técnica e Arquitetural](./01-DOCUMENTACAO-TECNICA.md)**
   - Visão arquitetural (C4 / Monólito Modular Full-Stack), fluxo de execução (`server.ts` + Vite + Express + WebSocket), stack tecnológica efetiva vs. especificação legada, modelo entidade-relacionamento completo (**36 tabelas SQLite**), arquitetura de segurança (Scrypt, JWT, TOTP RFC 6238, RBAC e Escopo de Carteira), protocolo tempo real (`/ws` + WebRTC), motores nativos (PDF 1.4, iCalendar RFC 5545, SMTP/Outbox, Worker Push) e catálogo de endpoints REST (`/api/v1`).
2. **[02 — Documentação Funcional e Regras de Negócio](./02-DOCUMENTACAO-FUNCIONAL.md)**
   - Perfis de acesso e personas, mapeamento detalhado dos **12 módulos internos do escritório**, **Portal do Cliente** e **2 rotas públicas externas** (`/s/:token` e `/f/:slug`), algoritmos de negócio (roteamento inteligente de demandas, cálculo de SLA em dias úteis, Score de Saúde 360° da carteira, matriz e automação fiscal, validação de CPF e CNPJ alfanumérico padrão RFB 2026, triagem de documentos e formulários, onboarding e importação CSV).
3. **[03 — Análise Crítica, Pontos Fortes e Roadmap de Melhorias](./03-ANALISE-CRITICA-E-MELHORIAS.md)**
   - Auditoria rigorosa do código-fonte atual: **pontos fortes**, **bugs funcionais identificados** (com localização exata de arquivo e linha), **vulnerabilidades e lacunas de segurança/LGPD**, **gargalos de performance e escalabilidade**, **dívidas técnicas de modularização/DX** e **plano de ação priorizado (P0 a P3)** para continuidade segura do desenvolvimento.
4. **[04 — Manual Passo a Passo de Testes Funcionais e Técnicos](./04-MANUAL-DE-TESTES-PASSO-A-PASSO.md)**
   - Roteiro prático com checkboxes cobrindo boot limpo vs. seed, 2FA/sessões, busca CNPJ, pausa real de SLA, WebRTC, cofre recursivo, links públicos com PIN, agenda fiscal, formulários públicos, RBAC/Portal do Cliente e checklist de produção.

---

## Resumo Executivo do Projeto

| Dimensão | Estado Atual no Código |
| :--- | :--- |
| **Propósito** | CRM operacional contábil multi-departamento (Fiscal, Contábil, DP, Societário) com Portal do Cliente integrado |
| **Arquitetura** | Monólito Full-Stack TypeScript (`Express 4` + `Vite SPA React 19` + `better-sqlite3` em modo WAL + `ws`) |
| **Persistência** | SQLite local (`data/contacrm.db`, 36 tabelas) + armazenamento binário local (`data/uploads/`) |
| **Autenticação** | Senha nativa (`crypto.scryptSync`) + 2FA TOTP RFC 6238 (`HMAC-SHA1` + QR Code local) + JWT HS256 + Refresh Token rotativo com gestão de sessões por dispositivo |
| **Tempo Real** | Servidor WebSocket (`/ws`) para chat de solicitações, presença online da equipe, feed de atividades ao vivo e sinalização WebRTC P2P |
| **Volume de Código** | 14 arquivos backend (`server/` + `server.ts`), 49 componentes React (`src/components/`), 24 módulos de domínio/utilitários (`src/lib/`), 22 suítes de testes unitários + 1 suíte E2E de fluxos (`server/flows.test.ts`) |

---

## Guia Rápido de Ambiente e Execução

### Pré-requisitos
- **Node.js 22+** (ou **Bun 1.2+**, dado que o lockfile versionado é `bun.lock`)
- Ferramentas de compilação C++ caso `better-sqlite3` precise compilar binário nativo no Windows (`Visual Studio Build Tools`)

### Variáveis de Ambiente (`.env` / `.env.local`)
Baseadas em `.env.example`:
- `PORT`: Porta HTTP/WS (padrão `3000`).
- `APP_URL`: URL pública da instância (usada em convites `.ics` e links de compartilhamento).
- `JWT_SECRET`: Segredo HMAC-SHA256 para assinatura de tokens JWT (**obrigatório configurar em produção**).
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM`: Configuração opcional de servidor SMTP. Quando omitida, o sistema opera automaticamente com a **Caixa de Saída Nativa (`outbox_emails`)**.
- `WEBRTC_ICE_SERVERS`: JSON opcional de servidores STUN/TURN para salas de vídeo WebRTC.
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`: Chaves opcionais Web Push VAPID.

### Comandos Principais (`package.json`)
```bash
# Instalar dependências
npm install   # ou: bun install

# Executar servidor unificado (API REST + WebSocket + Vite Middleware HMR)
npm run dev

# Verificar tipagem TypeScript
npm run lint

# Gerar build de produção do frontend em dist/
npm run build

# Executar em modo produção (NODE_ENV=production)
NODE_ENV=production npm start
```

### Contas de Demonstração Padrão (`npm run db:seed`)
Por padrão, o ContaCRM inicia com o banco **100% limpo** (`0 usuários`, `demo_mode = 0`), exibindo a tela de **Configuração Inicial**. Para popular o dataset de demonstração em testes locais, execute explicitamente `npm run db:seed` (senha padrão `ContaCRM@2026` e PIN 2FA demo `123456`; para limpar novamente, execute `npm run db:reset`):

| Perfil | Nome | E-mail | Papel / Escopo |
| :--- | :--- | :--- | :--- |
| **Admin + Gerente Fiscal** | Marina Souza | `marina@escritorio.com` | `admin` / `is_manager: true` (Visão irrestrita) |
| **Analista Fiscal** | Carlos Lima | `carlos@escritorio.com` | `employee` (Escopo restrito à própria carteira/demandas) |
| **Gerente Contábil** | Paula Reis | `paula@escritorio.com` | `employee` / `is_manager: true` (Visão irrestrita) |
| **Gerente DP** | João Alves | `joao@escritorio.com` | `employee` / `is_manager: true` (Visão irrestrita) |
| **Cliente (Simples Nacional)** | Padaria Pão Quente | `contato@paoquente.com` | `client_user` (CNPJ numérico `11.222.333/0001-81`) |
| **Cliente (Lucro Presumido)** | Tech Soluções Digitais | `fin@techsd.com` | `client_user` (CNPJ alfanumérico RFB `12.ABC.345/01DE-35`) |
| **Cliente (MEI / CPF)** | Ana Beatriz Fontes | `ana@design.com` | `client_user` (CPF `529.982.247-25`) |
