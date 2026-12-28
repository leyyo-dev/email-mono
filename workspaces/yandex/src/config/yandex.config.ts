import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailYandexConfig`, its token in `.configure(...)`. */
export const EMAIL_YANDEX_CONFIG = FQN.of('EmailYandexConfig');

/** The address of Postbox's SES-compatible API when the options give none. */
export const EMAIL_YANDEX_ENDPOINT = 'https://postbox.cloud.yandex.net';

/** The region requests are signed for when the options give none: Postbox has only this one. */
export const EMAIL_YANDEX_REGION = 'ru-central1';

/**
 * The options of a Yandex Cloud Postbox connection: the static access key of a service account
 * (with the `postbox.sender` role), signed with SigV4 as Postbox asks. Opening makes no call.
 */
export interface EmailYandexOptions extends EmailOptions {
  /**
   * The id of the static access key of the service account; required (Postbox takes no AWS
   * credential chain), optional in the type only so the options stay those of the SES driver.
   */
  readonly accessKeyId?: string | undefined;
  /** The secret of the static access key; required. */
  readonly secretAccessKey?: string | undefined;
  /** The region the requests are signed for; `ru-central1` when missing. */
  readonly region?: string | undefined;
  /** The address of the API; `https://postbox.cloud.yandex.net` when missing (a test server). */
  readonly endpoint?: string | undefined;
  /** The configuration every message is sent with; the one linked to the address when missing. */
  readonly configurationSetName?: string | undefined;
}

/**
 * The config of a Yandex Cloud Postbox connection, `EMAIL_YANDEX_*`, read only when a connection
 * uses it (`.configure(EMAIL_YANDEX_CONFIG)`). Postbox takes no AWS credential chain: the keys are
 * required.
 */
@Config(EMAIL_YANDEX_CONFIG, { prefix: 'EMAIL_YANDEX', onDemand: true })
export class EmailYandexConfig implements EmailYandexOptions {
  /** `EMAIL_YANDEX_ACCESS_KEY_ID`: the id of the static access key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  accessKeyId!: string;
  /** `EMAIL_YANDEX_SECRET_ACCESS_KEY`: the secret of the static access key. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  secretAccessKey!: string;
  /** `EMAIL_YANDEX_REGION`: the region the requests are signed for; `ru-central1` when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  region: string | undefined;
  /** `EMAIL_YANDEX_ENDPOINT`: the address of the API; Postbox's own when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  endpoint: string | undefined;
  /** `EMAIL_YANDEX_CONFIGURATION_SET_NAME`: the configuration of every message. */
  @Field('leyyo.core.PlainText | undefined')
  configurationSetName: string | undefined;
  /** `EMAIL_YANDEX_FROM`: the sender of the messages that give none (a verified address). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_YANDEX_CONNECT_TIMEOUT_MS`: how long connecting may take; 10 s when missing. */
  @Field('leyyo.core.Integer | undefined')
  connectTimeoutMs: number | undefined;
  /** `EMAIL_YANDEX_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_YANDEX_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_YANDEX_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
