// leyyo-define:literal
const ITEMS = ['process', 'request'] as const;
/**
 * How long the client of an e-mail connection lives (`connectionScope` of the options): `process`,
 * opened once (at bootstrap when eager, else on the first send) and shared by every send until
 * shutdown (Node.js); `request`, one per request, for a runtime that forbids reusing a socket across
 * requests (Cloudflare Workers).
 */
export type EmailConnectionScope = (typeof ITEMS)[number];
/** Every `EmailConnectionScope`. */
export const EmailConnectionScopeItems: readonly [EmailConnectionScope, ...EmailConnectionScope[]] =
  ITEMS;
