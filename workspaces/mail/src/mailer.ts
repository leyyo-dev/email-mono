import { texts } from '@leyyo/common-i18n';
import { DeveloperError, provider, testResets } from '@leyyo/core';
import { EMAIL_DEFAULT_NAME, emails, type EmailMessage, type EmailSent } from '@leyyo/email';
import { TemplateProvider, type TemplateData } from '@leyyo/template';
import type { Mail, MailSubject } from './mail.ts';

/** A template engine given to the mailer: its name in the template area, or the engine itself. */
export type MailEngineRef = string | TemplateProvider;

/** How the mailer renders and sends mails (`mailer.configure(...)`). */
export interface MailerOptions {
  /** The e-mail connection of a mail that names none; `main` by default. */
  readonly connection?: string;
  /**
   * The engine of the HTML bodies; by default the only attached template engine that escapes
   * HTML (`escape: 'html'`, the default of every engine).
   */
  readonly html?: MailEngineRef;
  /**
   * The engine of the plain text bodies, which writes values as they are (`escape: 'none'`) and
   * reads its own extension (`.text`), so `emails/order-shipped.text` stands next to
   * `emails/order-shipped.mustache`. By default the only attached template engine with
   * `escape: 'none'`; without such an engine or template the connection writes the text part from
   * the HTML (`@leyyo/email`), and `false` sends HTML bodies only.
   */
  readonly text?: MailEngineRef | false;
}

/**
 * A mail rendered and not sent: the message `send` would give the connection, with the connection
 * and the name of the mail's template (never a stored template of the provider).
 */
export interface MailPreview extends Omit<EmailMessage, 'template'> {
  /** The e-mail connection it would go through. */
  readonly connection: string;
  /** The template of `@leyyo/template` it was rendered from: `emails/order-shipped`. */
  readonly template: string;
  /** The subject, the text key shown in the language of the call. */
  readonly subject: string;
  /** The HTML body. */
  readonly html: string;
}

/** Renders mails (`Mail`) from their templates and sends them through the e-mail connections. */
export interface Mailer {
  /** The options in force. */
  readonly options: MailerOptions;
  /**
   * Sets how mails are rendered and sent, once at startup; the options not given keep their
   * defaults.
   */
  configure(options: MailerOptions): void;
  /**
   * Renders the mail and sends it through its connection (`emails.get(name)`).
   * @throws {DeveloperError} `leyyo.email.mail.no-engine`, `leyyo.email.mail.many-engines`, those of
   * `render` of `@leyyo/template` (`leyyo.template.not-found` for a missing HTML template) and
   * `leyyo.email.not-found` for an unknown connection.
   * @throws {TemplateRenderError} When a template cannot be rendered with the mail's data.
   * @throws {EmailInvalidError} and the other errors of `EmailBase.send`.
   */
  send<D extends object>(mail: Mail<D>): Promise<EmailSent>;
  /**
   * Renders the mail without sending it: its subject, bodies, recipients and files as `send` would
   * give them to the connection, for development and tests. The message is not checked; the
   * connection checks it when it is sent.
   * @throws {DeveloperError} As `send`, but for the connection, which is not asked for.
   * @throws {TemplateRenderError} When a template cannot be rendered with the mail's data.
   */
  preview<D extends object>(mail: Mail<D>): Promise<MailPreview>;
  /** Only for tests: back to the default options. */
  $testReset(): void;
}

/** A rendered message: its own subject and HTML body, never a stored template. */
type RenderedMessage = Omit<MailPreview, 'connection' | 'template'>;

class MailerImpl implements Mailer {
  private _options: MailerOptions = {};

  get options(): MailerOptions {
    return this._options;
  }

  configure(options: MailerOptions): void {
    this._options = { ...this._options, ...options };
  }

  async send<D extends object>(mail: Mail<D>): Promise<EmailSent> {
    const { connection, message } = await this._render(mail);
    return await emails.get(connection).send(message);
  }

  async preview<D extends object>(mail: Mail<D>): Promise<MailPreview> {
    const { connection, template, message } = await this._render(mail);
    return { ...message, connection, template };
  }

  $testReset(): void {
    this._options = {};
  }

  /** The mail rendered: its connection, its template and the message for the connection. */
  private async _render<D extends object>(
    mail: Mail<D>,
  ): Promise<{ connection: string; template: string; message: RenderedMessage }> {
    const { subject, ...head } = mail.envelope();
    const { template, data } = mail.content();
    const html = await this._html().render(template, data as TemplateData);
    const text = await this._text(template, data as TemplateData);
    const attachments = await mail.attachments();
    return {
      connection: mail.connection ?? this._options.connection ?? EMAIL_DEFAULT_NAME,
      template,
      message: {
        ...head,
        subject: typeof subject === 'string' ? subject : this._subject(subject),
        html,
        // Without a text template the connection writes the text part from the HTML; `text: false`
        // of the mailer sends the HTML alone.
        ...(text === undefined ? (this._options.text === false ? { text: false } : {}) : { text }),
        ...(attachments.length === 0 ? {} : { attachments }),
      },
    };
  }

  /** The text of a subject given as a text key, in the language of the call. */
  private _subject(subject: MailSubject): string {
    return texts.show(
      subject.root,
      subject.key,
      subject.params === undefined ? {} : { params: subject.params },
    );
  }

  /** The engine of the HTML bodies. */
  private _html(): TemplateProvider {
    const engine = this._engine(this._options.html, 'html');
    if (engine === undefined) {
      throw new DeveloperError(
        'leyyo.email.mail.no-engine',
        'The mailer has no template engine for the HTML bodies',
        {
          engines: this._engines().map((e) => e.name),
          hint: 'A mail renders its HTML body with an attached template engine that escapes HTML.',
          fix: "Attach one at startup: TemplateMustache.create().attach() of @leyyo/template-mustache\nor name it: mailer.configure({ html: 'mustache' })",
        },
      );
    }
    return engine;
  }

  /**
   * The text body of the template from the text engine; `undefined` without a text engine or
   * when it has no template of the name.
   */
  private async _text(template: string, data: TemplateData): Promise<string | undefined> {
    const ref = this._options.text;
    const engine = ref === false ? undefined : this._engine(ref, 'none');
    if (engine === undefined) {
      return undefined;
    }
    try {
      return await engine.render(template, data);
    } catch (e) {
      if (e instanceof DeveloperError && e.code === 'leyyo.template.not-found') {
        return undefined;
      }
      throw e;
    }
  }

  /**
   * The engine given by its name or itself; without one, the only attached engine that escapes as
   * asked, `undefined` when none does.
   * @throws {DeveloperError} `leyyo.email.mail.no-engine` for a name no engine has,
   * `leyyo.email.mail.many-engines` when several engines escape as asked.
   */
  private _engine(
    ref: MailEngineRef | undefined,
    escape: 'html' | 'none',
  ): TemplateProvider | undefined {
    if (ref instanceof TemplateProvider) {
      return ref;
    }
    const body = escape === 'html' ? 'html' : 'text';
    if (ref !== undefined) {
      const found = provider.find(TemplateProvider, ref);
      if (found === undefined) {
        throw new DeveloperError(
          'leyyo.email.mail.no-engine',
          `The mailer renders the ${body} bodies with the template engine ${ref}, which is not attached`,
          {
            engine: ref,
            engines: this._engines().map((e) => e.name),
            hint: 'mailer.configure names an engine of the template area, attached at startup.',
            fix: `Attach it: TemplateMustache.create('${ref}').attach(), or name one of the attached engines.`,
          },
        );
      }
      return found;
    }
    const candidates = this._engines().filter((e) => e.escape === escape);
    if (candidates.length > 1) {
      throw new DeveloperError(
        'leyyo.email.mail.many-engines',
        `Several template engines could render the ${body} bodies of mails; name one`,
        {
          engines: candidates.map((e) => e.name),
          hint: `The mailer takes the only engine with escape: '${escape}' when none is named.`,
          fix: `mailer.configure({ ${body}: '${candidates[0]?.name ?? 'mustache'}' })`,
        },
      );
    }
    return candidates[0];
  }

  /** The attached template engines. */
  private _engines(): TemplateProvider[] {
    return provider.list().filter((p): p is TemplateProvider => p instanceof TemplateProvider);
  }
}

/**
 * Renders mails from their templates and sends them: `await mailer.send(new OrderShippedMail(order))`.
 */
export const mailer: Mailer = new MailerImpl();

// Back to the start in a test: testResets.$testRun() of @leyyo/core.
testResets.register('leyyo.email.mail.mailer', () => {
  mailer.$testReset();
});
