import { McpServer } from '@modelcontextprotocol/server';
import type { Backend, TokenInfo } from '../api.js';
import { INSTRUCTIONS } from '../instructions.js';
import { toolbox } from './common.js';
import { generalTools } from './general.js';
import { orderTools } from './orders.js';
import { productionTools } from './production.js';
import { salesTools } from './sales.js';
import { stockTools } from './stock.js';

/**
 * Um servidor por requisição, com as ferramentas que o token permite.
 * REGRA: só operação e consulta da loja. Nunca login, cadastro, senha, perfil, usuários, convites ou tokens
 * (o backend também fecha essas rotas para o token do conector).
 */
export function buildServer(backend: Backend, token: string, info: TokenInfo): McpServer {
  const server = new McpServer(
    { name: 'chama-essencia', title: 'Chama & Essência', version: '1.0.0' },
    { instructions: INSTRUCTIONS },
  );
  const t = toolbox(server, backend, token, info);
  generalTools(t);
  stockTools(t);
  productionTools(t);
  orderTools(t);
  salesTools(t);
  return server;
}
