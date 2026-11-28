/** Configuração vinda do ambiente (docker-compose / .env). */
export interface Config {
  port: number;
  /** URL pública do sistema (ex.: https://chamaeessencia.gkodex.cloud). O conector fica em <publicUrl>/mcp. */
  publicUrl: string;
  /** Backend na rede interna do Docker. */
  backendUrl: string;
  /** Chave que cifra códigos e tokens OAuth (mínimo 32 caracteres). */
  tokenKey: string;
  /** Endereços de retorno extras (exatos), para outros provedores. */
  extraRedirectUris: string[];
  /** Domínios extras aceitos como identidade de cliente (CIMD). */
  extraClientHosts: string[];
}

const list = (value: string | undefined) => (value ?? '').split(/[\s,]+/).filter(Boolean);

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const tokenKey = env.MCP_TOKEN_KEY ?? '';
  if (tokenKey.length < 32) {
    throw new Error('MCP_TOKEN_KEY precisa ter pelo menos 32 caracteres. Rode ./chama.sh start para criá-la no .env.');
  }
  return {
    port: Number(env.PORT || 8090),
    publicUrl: (env.PUBLIC_URL || 'http://localhost:8090').replace(/\/+$/, ''),
    backendUrl: (env.BACKEND_URL || 'http://backend:8080').replace(/\/+$/, ''),
    tokenKey,
    extraRedirectUris: list(env.MCP_EXTRA_REDIRECT_URIS),
    extraClientHosts: list(env.MCP_EXTRA_CLIENT_HOSTS),
  };
}
