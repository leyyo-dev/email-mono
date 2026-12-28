import { Config, Field, Sealed, Secret, TransportInsecureConfig } from '@leyyo/core';
import type { EmailOptions } from '@leyyo/email';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailOracleConfig`, its token in `.configure(...)`. */
export const EMAIL_ORACLE_CONFIG = FQN.of('EmailOracleConfig');

/**
 * The options of an Oracle Cloud (OCI) Email Delivery connection: the API signing key of an IAM
 * user allowed to send in the compartment of the approved senders, and the region of the
 * senders. Opening makes no call, so `connectTimeoutMs` is not used.
 */
export interface EmailOracleOptions extends EmailOptions {
  /** The OCID of the tenancy. */
  readonly tenancyId: string;
  /** The OCID of the user of the API signing key. */
  readonly userId: string;
  /** The fingerprint of the API signing key. */
  readonly fingerprint: string;
  /**
   * The private key of the API signing key, PEM; a value with escaped line breaks (`\n`), as an
   * environment variable holds it, is taken too.
   */
  readonly privateKey: string;
  /** The passphrase of the private key, when it has one. */
  readonly passphrase?: string | undefined;
  /** The region of the approved senders (`eu-frankfurt-1`). */
  readonly region: string;
  /** The OCID of the compartment of the approved senders. */
  readonly compartmentId: string;
  /**
   * The address of the submission API instead of the region's
   * (`https://cell0.submit.email.{region}.oci.oraclecloud.com`; a test server).
   */
  readonly endpoint?: string | undefined;
}

/**
 * The config of an OCI Email Delivery connection, `EMAIL_ORACLE_*`, read only when a connection
 * uses it (`.configure(EMAIL_ORACLE_CONFIG)`). The driver reads no `~/.oci/config`.
 */
@Config(EMAIL_ORACLE_CONFIG, { prefix: 'EMAIL_ORACLE', onDemand: true })
export class EmailOracleConfig implements EmailOracleOptions {
  /** `EMAIL_ORACLE_TENANCY_ID`: the OCID of the tenancy. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  tenancyId!: string;
  /** `EMAIL_ORACLE_USER_ID`: the OCID of the user. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  userId!: string;
  /** `EMAIL_ORACLE_FINGERPRINT`: the fingerprint of the API signing key. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  fingerprint!: string;
  /** `EMAIL_ORACLE_PRIVATE_KEY`: the private key, PEM. */
  @Field('leyyo.core.PlainText')
  @Secret()
  @Sealed()
  privateKey!: string;
  /** `EMAIL_ORACLE_PASSPHRASE`: the passphrase of the private key. */
  @Field('leyyo.core.PlainText | undefined')
  @Secret()
  @Sealed()
  passphrase: string | undefined;
  /** `EMAIL_ORACLE_REGION`: the region of the approved senders. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  region!: string;
  /** `EMAIL_ORACLE_COMPARTMENT_ID`: the compartment of the approved senders. */
  @Field('leyyo.core.PlainText')
  @Sealed()
  compartmentId!: string;
  /** `EMAIL_ORACLE_ENDPOINT`: the address of the submission API; the region's when missing. */
  @Field('leyyo.core.PlainText | undefined')
  @Sealed()
  endpoint: string | undefined;
  /** `EMAIL_ORACLE_FROM`: the sender of the messages that give none (an approved sender). */
  @Field('leyyo.core.PlainText | undefined')
  from: string | undefined;
  /** `EMAIL_ORACLE_CALL_TIMEOUT_MS`: how long one send may take; 1 minute when missing, `0` for no limit. */
  @Field('leyyo.core.Integer | undefined')
  callTimeoutMs: number | undefined;
  /**
   * `EMAIL_ORACLE_EAGER`: the connection opens at start; off when missing (it opens on its first
   * send). `EMAIL_EAGER` wins over it.
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
  /** `EMAIL_ORACLE_INSECURE_REASON`: the exception from the transport policy, with its reason. */
  @Field(TransportInsecureConfig)
  insecure!: TransportInsecureConfig;
}
