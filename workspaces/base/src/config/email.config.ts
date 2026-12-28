import { Config, Field } from '@leyyo/core';
import { FQN } from '../leyyo/namespace.ts';

/** The FQN of `EmailConfig`. */
export const EMAIL_CONFIG = FQN.of('EmailConfig');

/**
 * The settings of every e-mail connection of the process, `EMAIL_*`: operations force the open at
 * start without code. It wins over the same key of a connection's own config
 * (`EMAIL_SMTP_EAGER`) and over its `.configure(...)`.
 */
@Config(EMAIL_CONFIG, { prefix: 'EMAIL' })
export class EmailConfig {
  /**
   * `EMAIL_EAGER`: every e-mail connection opens at start; when unset each connection's own
   * `eager` decides (off by default: a connection opens on its first send).
   */
  @Field('boolean | undefined')
  eager: boolean | undefined;
}
