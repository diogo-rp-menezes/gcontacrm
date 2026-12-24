# Arquivo Histórico e Documentos Legados (`docs/legacy/`)

Este diretório preserva a **memória arquitetural e decisória** do ContaCRM. Nenhum documento aqui deve ser usado como referência operacional do código atual — mas todos são mantidos para rastreabilidade completa de **o que era, por que mudou e o que virou**.

| Documento Arquivado | Período Original | O que era | Por que mudou | Documento Atual Equivalente |
| :--- | :--- | :--- | :--- | :--- |
| [00-ESPECIFICACAO-INICIAL-AISTUDIO.md](./00-ESPECIFICACAO-INICIAL-AISTUDIO.md) | Origem do projeto (AI Studio) | Proposta inicial prevendo NestJS + PostgreSQL + Redis/BullMQ + Google OIDC + Google Drive Proxy + Google Chat/Meet. Estava exposta indevidamente em `public/assets/aistudio/`. | O projeto evoluiu para uma **arquitetura 100% nativa e autossuficiente** (Express + SQLite WAL + WebSocket/WebRTC + Cofre Digital próprio + TOTP/Scrypt + Render Free), eliminando dependências pagas e acoplamento com o Google Workspace. | [01 — Documentação Técnica](../01-DOCUMENTACAO-TECNICA.md) |
| [03-AUDITORIA-PRE-HARDENING-2026-12-19.md](./03-AUDITORIA-PRE-HARDENING-2026-12-19.md) | 19/12/2026 (Pré-P0/P3) | Diagnóstico de bugs e vulnerabilidades antes do ciclo de hardening (WebRTC, SLA sem pausa, `demo_mode = 1`, ausência de `helmet`/rate-limit, uploads sem filtro, falta de feriados/recorrência). | **100% dos itens P0, P1, P2 e P3 foram implementados e validados.** Manter o texto no tempo presente causava a falsa impressão de que vulnerabilidades já sanadas ainda existiam. | [03 — Análise Crítica, Evolução Histórica e Roadmap](../03-ANALISE-CRITICA-E-MELHORIAS.md) |

---

> **Regra de Manutenção Documental**: sempre que uma decisão arquitetural mudar de direção ou um módulo for substituído, mova a versão anterior para `docs/legacy/` com um cabeçalho explicando **O que era → Por que mudou → O que virou**, e atualize esta tabela.
