import { runtimeConfig } from './runtimeConfig';

/**
 * Whether a Soroban RPC client may use this URL over plain HTTP.
 *
 * The SDK throws on an `http:` URL unless told otherwise, so every client the
 * app builds has to agree: one that did not took the whole admin console down
 * on a local network. Only a local RPC in development qualifies; production
 * endpoints must be HTTPS.
 */
export function allowHttpRpc(url: string): boolean {
    return url.startsWith('http:') && !runtimeConfig.isProduction;
}
