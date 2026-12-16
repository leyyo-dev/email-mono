import { DeveloperError, type HookSet } from '@leyyo/core';
import {
  EmailInvalidError,
  EmailSetup,
  type EmailHook,
  type EmailSent,
  type EmailSettings,
  type WireEmail,
} from '@leyyo/email';
import { EmailSes, type EmailSesNative, type EmailSesOptions } from '@leyyo/email-ses';
import {
  EMAIL_YANDEX_ENDPOINT,
  EMAIL_YANDEX_REGION,
  EmailYandexConfig,
  type EmailYandexOptions,
} from './config/yandex.config.ts';

/** The setup of `EmailYandex`: `.configure(...)`, `.native(...)` with the AWS SDK's config, `.attach()`. */
export class EmailYandexSetup extends EmailSetup<
  EmailYandex,
  EmailYandexOptions,
  EmailYandexOptions,
  EmailSesNative
> {}

/**
 * The headers Postbox refuses in `Content.Simple.Headers` besides those the base already refuses
 * (`From`, `To`, `Cc`, `Bcc`, `Reply-To`, `Subject`, `Date`, `Message-ID`, `MIME-Version`,
 * `Content-Type`).
 */
const REFUSED_HEADERS: ReadonlySet<string> = new Set(['content-disposition', 'return-path']);

/**
 * Yandex Cloud Postbox over `SendEmail` of its Amazon SES v2 compatible API: `EmailSes` of
 * `@leyyo/email-ses` (the AWS SDK, SigV4 signing) with Postbox's address and region, and the
 * static access key of a service account. `EmailYandex.configure(EMAIL_YANDEX_CONFIG)` reads
 * `EMAIL_YANDEX_*`, `.configure({ accessKeyId, secretAccessKey, from })` takes the options.
 *
 * Postbox's `SendEmail` has no reply-to address and no tags: a message with `replyTo` is refused
 * before the call (`EmailInvalidError`, `field: 'reply-to'`), tags are dropped. Opening makes no
 * call, as for SES.
 */
export class EmailYandex extends EmailSes {
  /** The options with Postbox's address and region filled in. */
  private _withDefaults: EmailSesOptions | undefined;

  /** The setup of a Postbox connection; `main` without a name. */
  static override create(name?: string): EmailYandexSetup {
    return new EmailYandexSetup(
      name,
      (settings, n, library, hooks) => new EmailYandex(n, settings, library, hooks),
      EmailYandexConfig,
    );
  }

  protected constructor(
    name: string,
    settings: EmailSettings<EmailYandexOptions, EmailYandexOptions>,
    library: EmailSesNative | undefined,
    hooks: HookSet<EmailHook> | undefined,
  ) {
    super(name, settings, library, hooks, 'yandex');
  }

  /**
   * The options of the SES driver: the given ones, Postbox's address and region when missing.
   * @throws {DeveloperError} `leyyo.email.yandex.missing-key` without the static access key.
   */
  protected override resolved(): EmailSesOptions {
    if (this._withDefaults === undefined) {
      const given = super.resolved();
      if (!given.accessKeyId || !given.secretAccessKey) {
        throw new DeveloperError(
          'leyyo.email.yandex.missing-key',
          'A Postbox connection needs the static access key of a service account',
          {
            connection: this.name,
            driver: this.tech,
            hint: 'Postbox signs with SigV4 and the static access key of a service account; it takes no AWS credential chain, and the SDK would otherwise read AWS_* of another cloud.',
            fix: 'Give accessKeyId and secretAccessKey (EMAIL_YANDEX_ACCESS_KEY_ID, EMAIL_YANDEX_SECRET_ACCESS_KEY) of a key of a service account with the postbox.sender role.',
          },
        );
      }
      this._withDefaults = {
        ...given,
        region: given.region ?? EMAIL_YANDEX_REGION,
        endpoint: given.endpoint ?? EMAIL_YANDEX_ENDPOINT,
      };
    }
    return this._withDefaults;
  }

  /**
   * Refuses what Postbox's `SendEmail` cannot take, drops the tags, and sends through the SES
   * driver.
   * @throws {EmailInvalidError} `field: 'reply-to'`, `'headers'` or `'attachments'`.
   */
  protected override deliver(
    native: EmailSes['native'],
    wire: WireEmail,
    signal: AbortSignal,
  ): Promise<EmailSent> {
    this.refuseTemplate(wire);
    this._check(wire);
    return super.deliver(native, { ...wire, tags: [] }, signal);
  }

  /**
   * The checks of Postbox: no reply-to address (`SendEmail` has no field for it and refuses the
   * header), no `Content-Disposition` or `Return-Path` header, an inline file only with an HTML
   * body.
   * @throws {EmailInvalidError}
   */
  private _check(wire: WireEmail): void {
    const refuse = (field: string): never => {
      throw new EmailInvalidError({ connection: this.name, driver: this.tech, op: 'send', field });
    };
    if (wire.replyTo !== undefined) {
      refuse('reply-to');
    }
    if (Object.keys(wire.headers).some((h) => REFUSED_HEADERS.has(h.toLowerCase()))) {
      refuse('headers');
    }
    if (wire.html === undefined && wire.attachments.some((a) => a.contentId !== undefined)) {
      refuse('attachments');
    }
  }
}
