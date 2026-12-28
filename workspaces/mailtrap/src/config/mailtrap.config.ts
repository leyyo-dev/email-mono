import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailMailtrapConfig`, its token in `.configure(...)`. */
export const EMAIL_MAILTRAP_CONFIG = FQN.of('EmailMailtrapConfig');

/** The address of Mailtrap's sending API (its transactional stream) when the options give none. */
export const EMAIL_MAILTRAP_BASE_URL = 'https://send.api.mailtrap.io';

/** The address of Mailtrap's sandbox API, the default with an `inboxId`. */
export const EMAIL_MAILTRAP_SANDBOX_URL = 'https://sandbox.api.mailtrap.io';

/** The options of a Mailtrap connection. Opening makes no call, so `connectTimeoutMs` is not used. */
export interface EmailMailtrapOptions extends EmailOptions {
  /** The API token, sent as `Authorization: Bearer ...`. */
  readonly apiToken: string;
  /**
   * The sandbox inbox: messages go to `POST /api/send/{inboxId}` of the sandbox API and land in
   * that inbox instead of being delivered. Sending for real when missing.
   */
  readonly inboxId?: number | undefined;
  /**
   * The address of the API; `https://send.api.mailtrap.io` when missing,
   * `https://sandbox.api.mailtrap.io` with an `inboxId`. The bulk stream is
   * `https://bulk.api.mailtrap.io`.
   */
  readonly baseUrl?: string | undefined;
}

/**
 * The config of a Mailtrap connection, `EMAIL_MAILTRAP_*`, read only when a connection uses it
 * (`.configure(EMAIL_MAILTRAP_CONFIG)`). The driver uses no SDK, so there are no aliases.
 */
@Config(EMAIL_MAILTRAP_CONFIG, { prefix: 'EMAIL_MAILTRAP', onDemand: true })
export class EmailMailtrapConfig implements EmailMailtrapOptions {
  /** `EMAIL_MAILTRAP_API_TOKEN`: the API token. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  apiToken!: string;
  /** `EMAIL_MAILTRAP_INBOX_ID`: the sandbox inbox; sending for real when missing. */
  @Field('leyyo.core.Integer | undefined')
  @Sealed()
  inboxId: number | undefined;
  /** `EMAIL_MAILTRAP_BASE_URL`: the address of the API; Mailtrap's sending or sandbox API when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  baseUrl: string | undefined;
  /** `EMAIL_MAILTRAP_FROM`: the sender of the messages that give none (a verified sending domain). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_MAILTRAP_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_MAILTRAP_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_MAILTRAP_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
