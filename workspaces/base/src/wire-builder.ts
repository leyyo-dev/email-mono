import { htmlText } from './html-text.ts';
import { EmailInvalidError } from './email-invalid.error.ts';
import type {
  EmailAttachment,
  EmailMessage,
  EmailRecipient,
  EmailTemplate,
  WireAddress,
  WireAttachment,
  WireEmail,
  WireTemplate,
} from './message.ts';

/** A mailbox with a name: `Ada <ada@mail.example>`, `"Lovelace, Ada" <ada@mail.example>`. */
const NAMED = /^(.*?)\s*<([^<>]*)>$/;

/**
 * An address: a local part and a domain without spaces, brackets, quotes or separators; the
 * domain has no empty label. Quoted local parts and address literals are not taken.
 */
const ADDRESS = /^[^\s@<>()[\]\\,;:"]+@(?!\.)(?!.*\.\.)[^\s@<>()[\]\\,;:"]+(?<!\.)$/;

/** A header name: printable ASCII without a colon or a space. */
const HEADER_NAME = /^[!-9;-~]+$/;

/** A media type: `type/subtype`, parameters after a `;`. */
const MEDIA_TYPE = /^[\w.+-]+\/[\w.+-]+(\s*;.*)?$/;

/** A `Message-ID`: `<left@right>`, no space, no line break, no second `<`, `>` or `@`. */
const MESSAGE_ID = /^<[^<>@\s]+@[^<>@\s]+>$/;

/** A dot-atom of RFC 5322 (section 3.2.3): the left part of a `Message-ID` as it is. */
const DOT_ATOM = /^[\w!#$%&'*+/=?^`{|}~-]+(\.[\w!#$%&'*+/=?^`{|}~-]+)*$/;

/** A line break, which would start a new header. */
const LINE_BREAK = /[\r\n]/;

/** The headers the fields of a message set; a message never gives them in `headers`. */
const OWN_HEADERS: ReadonlySet<string> = new Set([
  'from',
  'sender',
  'to',
  'cc',
  'bcc',
  'reply-to',
  'subject',
  'date',
  'message-id',
  'mime-version',
  'content-type',
  'content-transfer-encoding',
]);

/** The part of a message `EmailInvalidError` names. */
type WireField =
  | 'from'
  | 'to'
  | 'cc'
  | 'bcc'
  | 'reply-to'
  | 'subject'
  | 'body'
  | 'attachments'
  | 'headers'
  | 'tags'
  | 'template'
  | 'message-id';

const encoder = new TextEncoder();

/**
 * Turns a message into the `WireEmail` every driver gets, checking it on the way, so every
 * driver gets the same input and no invalid message reaches a provider.
 * @see RFC 5322 section 3.4
 * @see RFC 5321 section 2.4
 */
class WireBuilder {
  /**
   * The mailbox of a recipient; `undefined` when it is not one. The domain is lower case, the
   * local part as it was given (it may be case sensitive).
   */
  address(recipient: EmailRecipient): WireAddress | undefined {
    const given = typeof recipient === 'string' ? this._parse(recipient) : recipient;
    const address = given.address.trim();
    const name = given.name?.trim();
    if (!ADDRESS.test(address) || (name !== undefined && LINE_BREAK.test(name))) {
      return undefined;
    }
    const at = address.lastIndexOf('@');
    const plain = `${address.slice(0, at)}@${address.slice(at + 1).toLowerCase()}`;
    return name === undefined || name === ''
      ? { address: plain, formatted: plain }
      : { address: plain, name, formatted: `"${this._quote(name)}" <${plain}>` };
  }

  /**
   * The message as drivers get it, its sender the message's or `from`.
   * @throws {EmailInvalidError} for the first part of the message that is wrong.
   */
  build(message: EmailMessage, from: WireAddress | undefined, connection: string): WireEmail {
    const fail = (field: WireField): never => {
      throw new EmailInvalidError({ connection, field });
    };
    const sender = this._one(message.from, 'from', fail) ?? from ?? fail('from');
    const to = this._list(message.to, 'to', fail);
    const cc = this._list(message.cc, 'cc', fail);
    const bcc = this._list(message.bcc, 'bcc', fail);
    const replyTo = this._one(message.replyTo, 'reply-to', fail);
    if (to.length + cc.length + bcc.length === 0) {
      return fail('to');
    }
    const head = {
      from: sender,
      to,
      cc,
      bcc,
      ...(replyTo === undefined ? {} : { replyTo }),
      recipients: [...new Set([...to, ...cc, ...bcc].map((a) => a.address))],
      attachments: (message.attachments ?? []).map((a) => this._attachment(a, fail)),
      headers: this._headers(message.headers ?? {}, fail),
      tags: this._tags(message.tags ?? [], fail),
      ...this._ownMessageId(message, sender, fail),
    };
    if (message.template !== undefined) {
      const template = this._template(message.template, fail);
      // A message carries a template or its own content, never both.
      if (this._hasBody(message)) {
        return fail('body');
      }
      const subject =
        message.subject === undefined ? undefined : this._subject(message.subject, fail);
      return { ...head, ...(subject === undefined ? {} : { subject }), template };
    }
    const { subject, text, html } = this._content(message, fail);
    return {
      ...head,
      subject,
      ...(text === undefined ? {} : { text }),
      ...(html === undefined ? {} : { html }),
    };
  }

  /** The mailbox of a field of one recipient; `undefined` when the field is missing. */
  private _one(
    given: EmailRecipient | undefined,
    field: WireField,
    fail: (field: WireField) => never,
  ): WireAddress | undefined {
    return given === undefined ? undefined : (this.address(given) ?? fail(field));
  }

  /** Whether a message gives a body of its own: a text or an HTML that is not empty. */
  private _hasBody(message: EmailMessage): boolean {
    const text = message.text === false ? undefined : message.text;
    return this._body(text) !== undefined || this._body(message.html) !== undefined;
  }

  /** The subject and the bodies: a subject of one line, and a text or an HTML body. */
  private _content(
    message: EmailMessage,
    fail: (field: WireField) => never,
  ): { subject: string; text: string | undefined; html: string | undefined } {
    const subject = this._subject(message.subject ?? '', fail);
    const html = this._body(message.html);
    const given = message.text;
    // Only HTML: a text part written from it, unless the message says `text: false`.
    const text =
      given === false
        ? undefined
        : (this._body(given) ?? (html === undefined ? undefined : this._body(htmlText.of(html))));
    if (text === undefined && html === undefined) {
      return fail('body');
    }
    return { subject, text, html };
  }

  /** A subject of one line, without surrounding spaces. */
  private _subject(given: string, fail: (field: WireField) => never): string {
    const subject = given.trim();
    if (subject === '' || LINE_BREAK.test(subject)) {
      return fail('subject');
    }
    return subject;
  }

  /** A template: an id of one line and its variables as a plain object (empty without them). */
  private _template(given: EmailTemplate, fail: (field: WireField) => never): WireTemplate {
    const id = given.id.trim();
    const { data } = given;
    if (id === '' || LINE_BREAK.test(id) || (data !== undefined && !this._isObject(data))) {
      return fail('template');
    }
    return { id, data: { ...data } };
  }

  /** Whether a value is an object of keys, not an array or a primitive (JavaScript callers). */
  private _isObject(value: unknown): boolean {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
  }

  /** The mailbox of a string: `Name <address>`, `"Name" <address>`, or the address alone. */
  private _parse(text: string): { address: string; name?: string } {
    const named = NAMED.exec(text.trim());
    if (named === null) {
      return { address: text };
    }
    const [, name = '', address = ''] = named;
    const quoted = /^"(.*)"$/.exec(name.trim());
    return {
      address,
      name: quoted === null ? name : (quoted[1] ?? '').replace(/\\(.)/g, '$1'),
    };
  }

  /** A name as the content of a quoted string: its backslashes and quotes escaped. */
  private _quote(name: string): string {
    return name.replace(/[\\"]/g, '\\$&');
  }

  /** The mailboxes of a field of recipients. */
  private _list(
    given: EmailRecipient | readonly EmailRecipient[] | undefined,
    field: WireField,
    fail: (field: WireField) => never,
  ): WireAddress[] {
    const list = given === undefined ? [] : this._isList(given) ? given : [given];
    return list.map((r) => this.address(r) ?? fail(field));
  }

  /** Whether recipients are a list, not one recipient. */
  private _isList(
    given: EmailRecipient | readonly EmailRecipient[],
  ): given is readonly EmailRecipient[] {
    return Array.isArray(given);
  }

  /** A body, `undefined` when missing or empty. */
  private _body(body: string | undefined): string | undefined {
    return body === undefined || body.trim() === '' ? undefined : body;
  }

  /** A file, its content in bytes. */
  private _attachment(given: EmailAttachment, fail: (field: WireField) => never): WireAttachment {
    const filename = given.filename.trim();
    const { contentType, contentId } = given;
    if (
      filename === '' ||
      LINE_BREAK.test(filename) ||
      (contentType !== undefined && !MEDIA_TYPE.test(contentType)) ||
      (contentId !== undefined && (contentId.trim() === '' || /[\r\n<>]/.test(contentId)))
    ) {
      return fail('attachments');
    }
    return {
      filename,
      content: typeof given.content === 'string' ? encoder.encode(given.content) : given.content,
      ...(contentType === undefined ? {} : { contentType }),
      ...(contentId === undefined ? {} : { contentId }),
    };
  }

  /** The `Message-ID` the message gives itself or by its `idempotencyKey`; none otherwise. */
  private _ownMessageId(
    message: EmailMessage,
    sender: WireAddress,
    fail: (field: WireField) => never,
  ): { messageId?: string } {
    const key = message.idempotencyKey;
    if (key === undefined) {
      return message.messageId === undefined
        ? {}
        : { messageId: this._messageId(message.messageId, fail) };
    }
    if (message.messageId !== undefined || key.trim() === '') {
      return fail('message-id');
    }
    const left = DOT_ATOM.test(key) ? key : `b64.${Buffer.from(key).toString('base64url')}`;
    const domain = sender.address.slice(sender.address.lastIndexOf('@') + 1).toLowerCase();
    return { messageId: this._messageId(`<${left}@${domain}>`, fail) };
  }

  /** The `Message-ID` of the message, checked; at most a line of RFC 5322 (998 characters). */
  private _messageId(given: string, fail: (field: WireField) => never): string {
    return MESSAGE_ID.test(given) && given.length <= 998 ? given : fail('message-id');
  }

  /** The headers, each a name of its own and a value of one line. */
  private _headers(
    given: Readonly<Record<string, string>>,
    fail: (field: WireField) => never,
  ): Readonly<Record<string, string>> {
    for (const [name, value] of Object.entries(given)) {
      if (
        !HEADER_NAME.test(name) ||
        OWN_HEADERS.has(name.toLowerCase()) ||
        LINE_BREAK.test(value)
      ) {
        return fail('headers');
      }
    }
    return { ...given };
  }

  /** The tags, each a word of one line. */
  private _tags(given: readonly string[], fail: (field: WireField) => never): readonly string[] {
    for (const tag of given) {
      if (tag.trim() === '' || LINE_BREAK.test(tag)) {
        return fail('tags');
      }
    }
    return [...given];
  }
}

/** Builds the `WireEmail` of a message; not exported from the package. */
export const wireBuilder = new WireBuilder();
