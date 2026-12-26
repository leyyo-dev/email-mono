/** Elements whose content is never text of the mail. */
const HIDDEN = /<(head|style|script|title|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi;

/** A comment, a `<!DOCTYPE>` or a CDATA section. */
const MARKUP = /<!--[\s\S]*?-->|<![^>]*>/g;

/** A line break: `<br>`, `<br/>`, `<br />`. */
const BREAK = /<br\b[^>]*>/gi;

/** The start of an item of a list. */
const ITEM = /<li\b[^>]*>/gi;

/** The end of a block: a paragraph, a heading, a row, a list. */
const BLOCK_END =
  /<\/(p|div|h[1-6]|tr|table|ul|ol|blockquote|section|article|header|footer|pre|dl|dt|dd)\s*>/gi;

/** The start of a block that starts a new paragraph. */
const BLOCK_START = /<(p|div|h[1-6]|tr|table|ul|ol|blockquote|section|article|pre|hr)\b[^>]*>/gi;

/** A link with a target: its text, then the target in square brackets when it differs. */
const LINK = /<a\b[^>]*?\bhref\s*=\s*(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a\s*>/gi;

/** Any other tag. */
const TAG = /<\/?[a-z][^>]*>/gi;

/** A character reference: named, decimal or hexadecimal. */
const ENTITY = /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi;

/** The named references a mail body uses; others stay as they are. */
const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  copy: '©',
  reg: '®',
  hellip: '…',
  ndash: '–',
  mdash: '—',
  laquo: '«',
  raquo: '»',
  euro: '€',
};

/**
 * Writes the plain text part of an HTML body, for a message that gives only HTML: a mail without
 * a text part is read worse by spam filters (SpamAssassin's `MIME_HTML_ONLY`) and shown as nothing
 * by text-only readers. Blocks become paragraphs, `<br>` a line break, an item of a list a line
 * with `- `, a link its text with the target in square brackets; the rest of the markup is dropped
 * and character references are decoded.
 * @see RFC 2046 5.1.4
 */
class HtmlText {
  /** The plain text of `html`; empty when it holds no text. */
  of(html: string): string {
    const text = html
      .replace(HIDDEN, '')
      .replace(MARKUP, '')
      .replace(/\s+/g, ' ')
      .replace(LINK, (_m, _q, href: string, label: string) => this._link(href, label))
      .replace(BREAK, '\n')
      .replace(ITEM, '\n- ')
      .replace(BLOCK_START, '\n\n')
      .replace(BLOCK_END, '\n\n')
      .replace(TAG, '');
    return this._decode(text)
      .split('\n')
      .map((line) => line.replace(/[ \t]+/g, ' ').trim())
      .join('\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  }

  /** A link: its text, and its target when the text does not say it. */
  private _link(href: string, label: string): string {
    const target = this._decode(href).trim();
    const text = this._decode(label.replace(TAG, '')).trim();
    if (target === '' || target.startsWith('#') || target === text) {
      return label;
    }
    const shown = target.startsWith('mailto:') ? target.slice('mailto:'.length) : target;
    return text === '' || text === shown ? shown : `${label} [${shown}]`;
  }

  /** The text with its character references decoded; an unknown one stays. */
  private _decode(text: string): string {
    return text.replace(ENTITY, (whole, ref: string) => {
      if (ref.startsWith('#')) {
        const code =
          ref[1] === 'x' || ref[1] === 'X' ? parseInt(ref.slice(2), 16) : Number(ref.slice(1));
        return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
      }
      return NAMED[ref.toLowerCase()] ?? whole;
    });
  }
}

/** The plain text of an HTML body. */
export const htmlText = new HtmlText();
