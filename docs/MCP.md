# Conector de IA (servidor MCP)

Com o conector, você fala com o Claude, o ChatGPT ou outro assistente compatível com MCP, no celular ou no
computador, e ele consulta e registra no Chama & Essência. Por exemplo:

- "registra as compras desse recibo"
- "quanto fica uma vela de baunilha com 90 g de cera, um pote e um pavio?"
- "a Ana pediu 2 velas do pacote 5 com 10% de desconto"
- "quantas velas ainda consigo fazer com o estoque?"

Caminho: **assistente → `https://chamaeessencia.gkodex.cloud/mcp` (servidor MCP) → backend**. O servidor MCP não
tem banco; as regras do sistema continuam sendo aplicadas pelo backend.

## Publicar na VPS (uma vez)

```bash
cd ~/code/chama-essencia
./chama.sh backup
git pull --ff-only
./chama.sh start
```

Nesta primeira vez, use `git pull` + `./chama.sh start` (e não `./chama.sh update`): é o `start` da versão nova que
cria a chave `MCP_TOKEN_KEY` no `.env`. Das próximas vezes, `./chama.sh update` já faz tudo.

Confira:

```bash
./chama.sh logs mcp-server      # "Chama & Essência MCP em :8090 (público: https://.../mcp)"
curl -s https://chamaeessencia.gkodex.cloud/.well-known/oauth-protected-resource
curl -s -o /dev/null -w "%{http_code}\n" -X POST https://chamaeessencia.gkodex.cloud/mcp     # 401 = protegido
```

Com `TRAEFIK_ENABLED=true`, o endereço público é `https://APP_DOMAIN`. Atrás de outro proxy, defina
`MCP_PUBLIC_URL=https://...` no `.env`. Os assistentes na nuvem só conectam em endereço público com HTTPS.

## Conectar (uma vez em cada assistente)

1. No site, abra **Meu perfil → Acesso por IA** e crie um token. Escolha **Consultar e alterar** ou
   **Só consultar** e a validade. A senha atual é pedida, e o token aparece uma única vez.
2. No assistente, adicione um servidor MCP com o endereço `https://chamaeessencia.gkodex.cloud/mcp`:
   - **Claude** (web, desktop e celular): Configurações → Conectores → Adicionar conector personalizado. Deixe o
     tipo de cliente OAuth no padrão. Depois clique em **Conectar**.
   - **ChatGPT:** Plugins → botão de adicionar → servidor MCP personalizado, com autenticação OAuth. A
     disponibilidade depende do plano e das políticas da conta.
   - **Claude Code:** `claude mcp add --transport http chama-essencia https://chamaeessencia.gkodex.cloud/mcp` e
     depois `/mcp` para autorizar.
3. Abre a tela do Chama & Essência: confira quem está pedindo, cole o token e toque em **Autorizar**.

### Outros provedores

- **Programas no seu computador** (Cursor, VS Code, Gemini CLI etc.) que usam retorno `http://localhost` já são
  aceitos. Também estão liberados os retornos web do VS Code e do Cursor.
- **Clientes que só aceitam um cabeçalho fixo** (ou chamadas por API): use o próprio token em
  `Authorization: Bearer ce_...`, sem OAuth.
- **Outro assistente na nuvem** com OAuth: ao tentar conectar, o log (`./chama.sh logs mcp-server`) mostra o
  endereço de retorno recusado. Confira na documentação do provedor se ele é mesmo dele e acrescente no `.env`:
  `MCP_EXTRA_REDIRECT_URIS=https://provedor.exemplo/callback`. Se o provedor se identificar por um documento
  próprio (CIMD), acrescente o domínio em `MCP_EXTRA_CLIENT_HOSTS`. Depois, `./chama.sh start`.

Só libere endereços do próprio provedor: quem recebe o retorno pode receber o acesso.

## Ferramentas

São 45: 20 de consulta e 25 que alteram dados. Com um token **só de consulta**, as 25 nem aparecem.

| Área | Consulta | Altera |
|---|---|---|
| Geral | `obter_contexto`, `ver_balanco` | `editar_configuracoes` |
| Preços | `calcular_preco`, `calcular_orcamento`, `estimar_producao`, `simular_pacote` | |
| Insumos e compras | `listar_insumos`, `ver_insumo`, `listar_compras` | `criar_insumo`, `editar_insumo`, `remover_insumo`\*, `registrar_compras`, `editar_compra`, `remover_compra`\* |
| Produção | `listar_pacotes`, `ver_pacote`, `previa_conclusao_pacote`, `listar_velas` | `criar_pacote`, `editar_pacote`, `concluir_pacote`\*, `remover_pacote`\* |
| Pedidos | `listar_pedidos`, `ver_pedido` | `criar_pedido`, `editar_pedido`, `mudar_status_pedido`, `cancelar_pedido`\*, `vender_pedido`\*, `estornar_venda_pedido`\*, `informar_entrega_pedido`\*, `produzir_item_pedido` |
| Vendas | `listar_vendas`, `ver_venda`, `listar_clientes` | `registrar_venda`, `editar_venda`, `remover_venda`\* |
| Margens e config. | `listar_margens`, `ver_configuracoes` | `criar_margem`, `editar_margem`, `remover_margem`\* |

\* Remove, trava ou é definitivo: exige um campo de confirmação, que o assistente só deve enviar depois do seu
"sim".

**Fora do conector, de propósito:** login, cadastro, senha, perguntas de segurança, perfil, usuários, convites e
tokens. Não há ferramenta para isso, e o backend recusa o token do conector nessas rotas.

### Proteções ao registrar

- **Sem repetir:** compra, pacote, pedido e venda iguais a um já existente são recusados (`allowDuplicate` só com
  a sua confirmação). Uma gravação sem resposta pede para consultar antes de tentar de novo.
- **Campo que não existe é recusado** (por exemplo, preço numa venda), em vez de ignorado.
- **Conclusão de pacote** exige o resultado da prévia: se os pedidos afetados mudarem, o sistema recusa.
- **Avisos:** preço de compra muito diferente do último (vírgula ou unidade errada) e preço de venda abaixo do
  custo.

O assistente recebe, ao conectar, as regras de uso (`mcp-server/src/instructions.ts`).

**Atenção:** a confirmação depende de o assistente perguntar antes e de você conferir. Ele pode entender errado
uma frase, uma foto ou um recibo. Mantenha ativado o pedido de aprovação de ferramentas no assistente, ao menos
para as que alteram dados, e use um token **Só consultar** quando quiser apenas perguntar.

## Segurança

- **Credencial:** o token pessoal (`ce_...`, 256 bits). O banco guarda só o SHA-256. Validade obrigatória, no
  máximo 10 ativos, revogação imediata. **Recuperar a senha revoga todos.** Alterar a senha pelo perfil não revoga:
  revogue na própria tela, se for o caso.
- **Alcance:** lista fechada de rotas operacionais no `SecurityConfig`. Rota nova fica fechada para o token até
  ser incluída. O gateway apaga o cabeçalho interno `X-Api-Token` de tudo que vem de fora.
- **OAuth 2.1:** descoberta (RFC 9728 e 8414), identidade do cliente por documento (CIMD) ou registro dinâmico
  (RFC 7591), PKCE S256 obrigatório, `iss` nas respostas (RFC 9207), código de uso único por 5 minutos, access
  token de 1 hora e refresh token de 30 dias com rotação.
- **Retornos:** só os dos provedores conhecidos, `localhost` e os acrescentados no `.env`. Os documentos CIMD só
  são baixados de domínios conhecidos, sem seguir redirecionamento.
- **Sem estado:** o servidor MCP não grava nada. Os tokens OAuth são envelopes AES-256-GCM com a
  `MCP_TOKEN_KEY`; trocar essa chave desconecta todos os assistentes.
- **Telas:** sem script, com CSP restrita, sem iframe e com limite de requisições no gateway.
- **Registro:** o que o assistente alterou (ou tentou) aparece em **Meu perfil → Acesso por IA**, por 180 dias.
- **Privacidade:** o que o assistente consulta (clientes, contatos, vendas) é enviado ao provedor escolhido.
  Conecte só serviços em que você confia.

**Limitação conhecida:** os códigos e refresh tokens já usados ficam em memória. Depois de um reinício do servidor
MCP, um código ainda dentro dos 5 minutos poderia ser trocado de novo (o PKCE continua exigindo o
`code_verifier`), e um refresh token antigo voltaria a valer até vencer. Revogar o token pessoal encerra tudo.

## Protocolo

Streamable HTTP, sem sessão. O mesmo endereço atende a revisão **2026-07-28** do MCP e as de 2025
(`@modelcontextprotocol/server` 2.x).

## Desenvolvimento

```bash
docker compose build mcp-server     # compila e roda os testes
docker compose up -d --build        # sistema local; conector em http://localhost:8090/mcp
npx @modelcontextprotocol/inspector # cliente de teste, com o mesmo OAuth
```

Ao criar uma rota operacional nova no backend: inclua-a em `SecurityConfig.OPERATIONAL` (se o caminho for novo),
dê um texto em `ActivityLabels` (se alterar dados), crie a ferramenta em `mcp-server/src/tools/` e atualize os
testes e esta página.
