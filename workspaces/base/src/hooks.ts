import { HookSet, type SourceHook } from '@leyyo/core';

/**
 * The hook of the e-mail connections (`docs/hooks.md` of leyyo/common-mono): `opened` when a
 * connection opens, `closed` when it closes. Attached with `emails.hook(...)`.
 */
export type EmailHook = SourceHook;

/** The hooks attached with `emails.hook(...)`; the base sends them its events. */
export const emailHooks = new HookSet<EmailHook>('email', '@leyyo/email');
