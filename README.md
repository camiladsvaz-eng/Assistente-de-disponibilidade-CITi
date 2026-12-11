# Simulador de Disponibilidade CITi

Aplicação web full-stack (Node.js + SQLite + frontend em JavaScript puro, **sem dependências npm**) para calcular a disponibilidade dos membros do CITi e dar à área de Gente e Gestão (GG) uma visão organizacional respeitando a privacidade.

## Rodar localmente
```bash
node --version   # 22.13 ou superior (usa node:sqlite embutido)
npm start        # http://localhost:3000  (cria o banco e os dados de demonstração na primeira execução)
npm test         # 46 testes de API (cenários 1–8 do desafio) usando banco temporário
node tests/ui_smoke.mjs   # navega por todas as telas em Edge/Chrome headless e falha se houver erro de console
```

## Primeiro acesso (produção)
Sem dados fictícios: o servidor cria apenas **uma conta de GG** na primeira execução (`ADMIN_EMAIL` / `ADMIN_PASSWORD`; sem `ADMIN_PASSWORD` usa `gg@citi.demo` / `Demo@1234` — **troque em produção**).
- **Acesso de GG é restrito:** em *Membros → Equipe de GG*, quem já é GG gera um convite (link de uso único, 7 dias). A pessoa abre o link, cria a conta e define a senha.
- **Membros** criam a própria conta pela tela de login e cadastram a agenda.
- `SEED_DEMO_DATA=true` (só desenvolvimento/testes) popula 3 squads, 21 membros e dados fictícios (`membro@citi.demo`, `novo@citi.demo`, senha `Demo@1234`).

## Banco de dados permanente (Supabase)
Sem Supabase, os dados ficam só no arquivo SQLite (`DB_PATH`). No Render gratuito esse disco é apagado a cada deploy/reinício.
1. Crie um projeto em supabase.com. Em **SQL Editor → New query**, cole `supabase/schema.sql` e clique em **Run**. O script só cria tabelas e nunca apaga dados; pode rodar de novo sem problema.
2. Em **Project Settings → API**, copie a **Project URL** e a chave **service_role** (secreta).
3. Na hospedagem, configure `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` e faça o deploy.

O Supabase passa a ser a fonte da verdade: na inicialização o servidor carrega tudo de lá para um cache SQLite local. Cada alteração é gravada no Supabase antes de o usuário receber a confirmação; se o Supabase falhar, aparece uma mensagem de erro e a alteração é reenviada automaticamente. Se o Supabase estiver vazio e houver um banco local com dados, eles são copiados uma única vez (sem duplicar). `/api/health` mostra `storage`, `pending` e `lastError`. Use uma única instância do servidor.

## Regras de cálculo
Só conta a janela configurada (padrão **segunda a sexta, 8h–19h**; editável em Configurações). Horários de prova entram como ocupados; semanas de prova/intensas têm meta de 10h. Feriados nacionais e de Recife/PE (Data Magna, São João, N. Sra. do Carmo, N. Sra. da Conceição, 24/12 e 31/12 facultativos) são descontados.

## Variáveis de ambiente
| Variável | Padrão | Função |
|---|---|---|
| `PORT` | 3000 | Porta HTTP |
| `DB_PATH` | `./data/citi.db` | Arquivo SQLite (use um volume persistente em produção) |
| `DEMO_MODE` | ligado | `false` desliga seed de demonstração, credenciais na tela e exibição do link de redefinição de senha |
| `COOKIE_SECURE` | — | `true` marca o cookie de sessão como Secure (atrás de HTTPS) |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | — | Conta GG inicial |
| `PUBLIC_URL` | — | URL pública usada nos links de convite / OAuth |
| `SEED_DEMO_DATA` | — | `true` cria dados fictícios (apenas dev) |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | — | Habilita Google Agenda (redirect: `PUBLIC_URL/api/google/callback`) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | — | Banco permanente (recomendado em produção) |
| `ANTHROPIC_API_KEY` | — | Opcional. Habilita a leitura de PDF/imagem da grade (OCR com IA). Modelo via `ANTHROPIC_MODEL` |

## Publicação
Há um `Dockerfile` (Node 24, volume `/data`). Em qualquer plataforma com Docker (Railway, Render, Fly.io…): suba o repositório, monte um volume em `/data` e defina `DEMO_MODE=true` para a avaliação. **O deploy não foi feito por este ambiente** (exige conta/credenciais na plataforma).

## Arquitetura
- `public/shared/calc.js`: motor de cálculo único usado pelo servidor e pelo navegador (75%/25%, metas 20h/10h, feriados nacionais fixos e móveis, dias pesados, janelas livres, planejador, recomendador, semáforo).
- `public/shared/nlp.js`: interpretador de rotina em português (texto e voz transcrita) e de grades coladas.
- `server/`: API HTTP (`server.js`), SQLite (`db.js`), agregações de GG (`analytics.js`), seed (`seed.js`).
- `public/js/`: SPA (`app.js`, `member.js`, `gg.js`, `core.js`).

## Segurança e privacidade
- Autenticação por e-mail/senha (scrypt com salt), sessão em cookie HttpOnly/SameSite, limite de tentativas de login, CSP e demais cabeçalhos.
- **RBAC no backend:** cada rota declara o papel exigido; rotas `/api/gg/*` retornam 403 para membros, e as rotas de membro só leem/gravam dados do usuário da sessão (nunca recebem um `user_id`). Testado em `tests/run.js` (cenário 7). *Observação honesta:* SQLite não possui Row-Level Security; a autorização é aplicada na camada de API/consultas, e não por políticas do banco.
- GG recebe apenas números, status e janelas livres. O match de horários usa só intervalos livres e nunca revela o que ocupa os horários indisponíveis. Texto livre do check-in só é visível a GG se o membro o compartilhar.
- Validação no frontend e no backend (atividades, datas, impacto, senhas etc.).

## Limitações conhecidas (sem simulações)
- **OCR de PDF/imagem** só funciona com `ANTHROPIC_API_KEY` (não testado sem chave real). Alternativa funcional sempre disponível: colar o texto da grade, com tela de conferência obrigatória.
- **E-mail:** não há SMTP; lembretes e confirmações vão para a central de notificações. A recuperação de senha mostra o link na tela apenas em `DEMO_MODE`; fora dele o link vai para o log do servidor.
- **Voz** usa a Web Speech API (Chrome/Edge/Safari); em outros navegadores o botão fica desabilitado e o texto continua disponível.
- **Logotipo:** `public/logo.png` é a logo do CITi fornecida (fundo removido; resolução original pequena, 76×57 px — se tiver uma versão maior ou em SVG, substitua o arquivo).
- **Google Agenda:** exige credenciais OAuth próprias (Google Cloud); não testado sem elas. Exportar/importar `.ics` funciona sempre.
- **Render gratuito:** o disco é efêmero; para persistir dados use disco/volume persistente.
- O assistente de IA usa interpretação por regras em português (determinística), não um LLM; cobre os padrões de rotina descritos no desafio e correções por conversa, mas frases muito livres podem exigir reformulação.
