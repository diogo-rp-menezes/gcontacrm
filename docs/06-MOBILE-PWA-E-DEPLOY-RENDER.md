# 06 — Versão Mobile-First PWA, Identidade Enterprise e Deploy no Render

Este documento descreve a experiência **Mobile-First PWA** (voltada para agilidade no atendimento escritório ↔ cliente), o **Brand Kit Enterprise** e o passo a passo de hospedagem gratuita no **Render**.

---

## 1. Versão Mobile-First PWA

Em vez de manter um segundo código de aplicativo nativo separado, o ContaCRM oferece uma **experiência dedicada para celular instalável (PWA)** servida pelo mesmo frontend React + API REST/WebSocket:

- **Detecção Responsiva**: `src/hooks/useIsMobile.ts` (`< 1024px`) ativa automaticamente o layout mobile em **Solicitações** e adapta a navegação.
- **Componentes Mobile (`src/components/mobile/`)**:
  - `MobileBottomNav.tsx`: barra inferior fixa com acesso rápido (Início, Solicitações, Cofre, Menu).
  - `MobileRequestsInbox.tsx`: caixa de entrada limpa com filtro rápido `Urgentes`, busca e cards otimizados para toque.
  - `MobileRequestChat.tsx`: chat em tela cheia com envio rápido, anexos, alternância de nota interna (equipe) e chips de **Respostas Rápidas** (`src/lib/mobileQuickReplies.ts`).
  - `MobileBottomSheet.tsx`: gaveta inferior nativa para ações secundárias e abertura rápida de solicitações.
- **Manifesto e Service Worker**:
  - `public/manifest.webmanifest`: nome, cores (`#090D16` / `#D97706`), `display: "standalone"` e ícone vetorial.
  - `public/push-sw.js`: Service Worker para notificações Web Push e deep-link (`/?openRequest=<id>`).

---

## 2. Identidade Visual Enterprise

- **Logotipo Oficial**: `public/pwa-icon.svg` e componente `ContaCrmLogo` (*Camadas Ledger* — camadas geométricas em Obsidian Navy, Ouro Escovado e Esmeralda com alta nitidez em qualquer tamanho).
- **Pacote de Ícones Duotone**: `src/components/icons/EnterpriseIcons.tsx` (12 ícones SVG duotone aplicados na barra lateral, login, portal do cliente e navegação mobile).
- **Assets Visuais**: `public/brand/login-hero.jpg` (capa editorial do login) e `public/brand/vault-3d.jpg` (ilustração 3D do Cofre Digital).

---

## 3. Deploy Gratuito de Demonstração no Render (Sem Cartão de Crédito)

O repositório inclui o Blueprint [`render.yaml`](../render.yaml) pronto para publicar uma instância de demonstração gratuita no **Render**:

### Como funciona o `render.yaml`
- **Build Command**: `npm install --legacy-peer-deps && npm run build`
- **Start Command**: `npm start`
- **Variáveis configuradas**:
  - `NODE_ENV=production`
  - `JWT_SECRET` (gerado automaticamente pelo Render via `generateValue: true`)
  - `DEMO_AUTO_SEED=true` (habilita o `seedIfEmpty()` opt-in no boot em `server.ts` e o seletor de contas de demonstração em `server/routes/auth.ts`, **somente** quando explicitamente definido como `true`)
  - `APP_URL=https://contacrm-demo.onrender.com`

### Observações do Plano Gratuito (Render Free)
- O serviço entra em hibernação após ~15 minutos sem tráfego (primeiro acesso após hibernação leva ~30–50s para acordar).
- O disco no plano gratuito é efêmero: a cada redeploy/restart, `DEMO_AUTO_SEED=true` recria automaticamente o banco de demonstração com as contas de teste (`ContaCRM@2026` / PIN `123456`).
- Para **produção real** (com dados persistentes de clientes), mantenha `DEMO_AUTO_SEED` desativado (`false` ou ausente), configure um disco persistente ou banco PostgreSQL + storage S3/R2 (`STORAGE_DRIVER=s3`).
