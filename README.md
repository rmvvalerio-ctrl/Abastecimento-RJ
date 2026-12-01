# Processador de dados públicos do Abastecimento RJ

Preparação para GitHub Actions gratuito em repositório público exclusivo. Sem cron próprio. O cron existente do Worker só solicita o processamento quando detecta mudança verificável.

1. Associar um repositório público dedicado, com branch main. Os arquivos deste diretório contêm código de importação de fontes públicas.
2. Criar um token de GitHub de escopo fino limitado a esse repositório, com Actions: Read and write e Metadata: Read. Alternativa: instalar um GitHub App dedicado com a mesma permissão e usar token de instalação de curta validade. Armazenar o segredo diretamente no Cloudflare como RADAR_GITHUB_TOKEN. Nunca inserir o valor em arquivos ou na conversa. O workflow tem apenas Contents read e id-token write.
3. Fixar no recebedor o ID numérico do repositório em GITHUB_REPO_ID e o ref integral owner/repo/.github/workflows/processar.yml@refs/heads/main em GITHUB_WORKFLOW_REF. Configurar RADAR_RECEIVER como URL HTTPS /ingest no repositório. Para testar, usar D1 isolado compatível com as tabelas editions e runs.
4. Homologar uma execução real, rejeição de token de outro repositório, SHA divergente e reaplicação idempotente antes de instalar o recebedor na produção. O job não recebe credencial D1. O Worker valida o JWT do GitHub e é o único que escreve no banco.
5. Acompanhar o retorno confirmado no D1. Em falha, manter a última edição íntegra. O marcador de despacho limita repetições por seis horas, o SHA da origem evita reconversão e a chave de edição impede duplicação no D1. PDF externo fica em referência parcial até homologar completude do conversor. Publicar alterações somente depois de conferir Worker e Pages.

## Ponto de retomada de 01/12/2026

- O workflow está ativo em `main`. O destino `RADAR_RECEIVER` permanece no Worker de teste com D1 isolado. O retorno usa OIDC do GitHub, com verificação de assinatura, repositório, workflow, branch e prazo. O token de disparo tem função distinta.
- [Primeiro retorno autenticado](https://github.com/rmvvalerio-ctrl/Abastecimento-RJ/actions/runs/46694930298) gravou 1.918 linhas do Prohort de outubro de 2026 com SHA-256 `a7f5abc0b13bdf89e8a2b4ecce6daa1beaeaaebaf13cad8d29ae4cab2206c4f9`. O [reenvio](https://github.com/rmvvalerio-ctrl/Abastecimento-RJ/actions/runs/46695961502) retornou `inserted:false` com uma única edição no D1 de teste.
- O [teste do PDF oficial de 30/11](https://github.com/rmvvalerio-ctrl/Abastecimento-RJ/actions/runs/46696005403) parou no download da fonte oficial, com HTTP 500 e falha TLS. A edição parcial oficial 505 em produção preserva as 164 linhas já verificadas.
- Próximo passo. Disponibilizar `RADAR_GITHUB_TOKEN` diretamente como Secret no Worker de teste, validar o disparo Cloudflare → GitHub por evento e conferir a publicação automática somente após retorno confirmado. A promoção deve manter a última edição íntegra e permitir reversão do recebedor e do destino do workflow de forma independente.
