# Manual do Usuário e Roteiro de Validação — ContaCRM

Bem-vindo ao **Manual Prático do ContaCRM**! Este material foi desenhado com **dois objetivos ao mesmo tempo**:
1. **Aprender a usar o sistema** de ponta a ponta, entendendo *para que serve cada tela* e *como cada perfil trabalha no dia a dia*.
2. **Testar e homologar o sistema** executando **8 cenários reais** que simulam um mês completo de operação de um escritório contábil — do cadastro de um novo cliente ao fechamento de guias em lote e pagamento pelo cliente no Portal.

---

## 1. Preparação do Ambiente de Simulação

Para executar todos os cenários deste roteiro com dados prontos (clientes, equipe, departamentos, templates e modelos de documentos):

```bash
# 1. Popular base de demonstração (apenas em ambiente local de teste)
npm run db:seed

# 2. Subir o sistema unificado (API + WebSocket + Frontend)
npm run dev
```

Acesse **`http://localhost:3000`** no navegador.

> **Dica de Teste Rápido**: com a base de demonstração ativa, você pode alternar entre os perfis em 1 clique pelo seletor **"Alternar Perfil de Acesso"** no topo da barra lateral esquerda (ou fazer login tradicional com senha **`ContaCRM@2026`** e código 2FA **`123456`**).

### Contas Disponíveis na Simulação

| Perfil | Usuário | E-mail | Papel / Comportamento Esperado |
| :--- | :--- | :--- | :--- |
| **Sócio / Admin** | Marina Souza | `marina@escritorio.com` | Visão global de todos os departamentos; abre no **Painel Operacional**. |
| **Analista Fiscal** | Carlos Lima | `carlos@escritorio.com` | Escopo restrito à própria carteira/departamento (`Fiscal`); abre direto na **Agenda Fiscal → Calendário**. |
| **Gerente Contábil** | Paula Reis | `paula@escritorio.com` | Visão irrestrita (gerente); abre no **Painel Operacional**. |
| **Gerente DP** | João Alves | `joao@escritorio.com` | Visão irrestrita (gerente); abre no **Painel Operacional**. |
| **Cliente (Simples)** | Padaria Pão Quente | `contato@paoquente.com` | Portal do Cliente (CNPJ `11.222.333/0001-81`). |
| **Cliente (Presumido)** | Tech Soluções Digitais | `fin@techsd.com` | Portal do Cliente (CNPJ alfanumérico RFB 2026 `12.ABC.345/01DE-35`). |
| **Cliente (MEI / CPF)** | Ana Beatriz Fontes | `ana@design.com` | Portal do Cliente (CPF `529.982.247-25`). |

---

## 2. Fluxo Mensal Completo no ContaCRM

```mermaid
flowchart TD
    A["1. Gestor configura Equipe, Regras Fiscais e Modelos de PDF\n(Jornadas 1 e 2)"] --> B["2. Novo Cliente entra na Carteira\n(Cadastro / CSV + Titular/Substituto + Onboarding)"]
    B --> C["3. Analista abre Agenda Fiscal no Calendário do Mês\n(Rotinas Internas + Guias + Docs)"]
    C --> D["4. Fechamento em Lote na Caixa de Entrada\n(Upload de até 30 PDFs -> Leitura pdfjs-dist + SHA-256)"]
    D --> E["5. Aprovação em Lote\n(Baixa na Agenda + Cofre APPROVED + Notificação ao Cliente)"]
    E --> F["6. Cliente acessa Portal Unificado\n(Baixa PDF, Marca Pago, Envia Comprovante)"]
    F --> G["7. Interação Rápida Escritório <-> Cliente\n(Solicitações, SLA Pause, Chat, WebRTC, Mobile PWA)"]
    G --> H["8. Governança e Auditoria\n(2FA, Sessões, Diff Antes/Depois Imutável)"]
```

---

## 3. Trilhas de Leitura por Perfil

- **Se você é Sócio / Gestor**: leia os **Guias 01, 02, 03 e 04** na ordem.
- **Se você é Analista (Fiscal / DP / Contábil)**: comece pelo **[Guia 02 — Fechamento Fiscal & DP](./02-JORNADA-FECHAMENTO-FISCAL-E-DP.md)** e depois **[Guia 03 — Atendimento, Cofre e Mobile](./03-JORNADA-ATENDIMENTO-COFRE-E-MOBILE.md)**.
- **Se você é Cliente**: vá direto ao **[Guia 04 — Portal do Cliente & Segurança](./04-JORNADA-CLIENTE-E-SEGURANCA.md)**.

---

## 4. Painel de Homologação — 8 Cenários Reais

Use este painel para acompanhar o progresso da sua validação ponta a ponta:

- [ ] **Cenário 1** — Setup do Escritório, Equipe/CRC, Tela Inicial e Configurações de E-mail (Gmail) & WhatsApp → [Guia 01](./01-JORNADA-GESTOR-CONFIGURACAO-E-CARTEIRA.md#cenário-1--setup-do-escritório-equipe-crc-e-tela-inicial-parametrizável)
- [ ] **Cenário 2** — Entrada de Novo Cliente (CNPJ/Alfanumérico, QSA, CSV, Saúde 360° e Onboarding) → [Guia 01](./01-JORNADA-GESTOR-CONFIGURACAO-E-CARTEIRA.md#cenário-2--entrada-de-novo-cliente-cadastro-carteira-e-onboarding)
- [ ] **Cenário 3** — Regras Fiscais (3 Níveis) e Modelos de Documentos com PDF Real → [Guia 02](./02-JORNADA-FECHAMENTO-FISCAL-E-DP.md#cenário-3--regras-fiscais-e-modelos-de-documentos-com-pdf-real)
- [ ] **Cenário 4** — Rotina Diária do Analista na Agenda Fiscal (`due_month`, `Sincronizar Mês`, Tarefa Única e Retificação) → [Guia 02](./02-JORNADA-FECHAMENTO-FISCAL-E-DP.md#cenário-4--rotina-diária-do-analista-na-agenda-fiscal)
- [ ] **Cenário 5** — Fechamento em Lote na Caixa de Entrada Inteligente (SHA-256 + Aprovação em Lote) → [Guia 02](./02-JORNADA-FECHAMENTO-FISCAL-E-DP.md#cenário-5--fechamento-em-lote-na-caixa-de-entrada-inteligente)
- [ ] **Cenário 6** — Solicitações, Pausa Real de SLA, Chat, WebRTC e Mobile PWA → [Guia 03](./03-JORNADA-ATENDIMENTO-COFRE-E-MOBILE.md#cenário-6--solicitações-pausa-real-de-sla-chat-webrtc-e-mobile-pwa)
- [ ] **Cenário 7** — Cofre Digital, Triagem, Pendências, Links Públicos (`/s/:token`) e Formulários (`/f/:slug`) → [Guia 03](./03-JORNADA-ATENDIMENTO-COFRE-E-MOBILE.md#cenário-7--cofre-digital-triagem-links-públicos-e-formulários)
- [ ] **Cenário 8** — Experiência do Cliente no Portal, Zero-Vazamento, 2FA e Auditoria → [Guia 04](./04-JORNADA-CLIENTE-E-SEGURANCA.md#cenário-8--experiência-do-cliente-no-portal-e-auditoria-zero-vazamento)
