/**
 * The form body of an Alibaba Cloud RPC call (`application/x-www-form-urlencoded`): each name and
 * value percent-encoded as RFC 3986 says (UTF-8, a space is `%20`, never `+`), joined with `&`.
 * Signature V3 signs the body by its SHA-256 and reads the parameters of `in: formData` from it.
 * @see https://www.alibabacloud.com/help/en/sdk/product-overview/v3-request-structure-and-signature
 */
class FormEncoder {
  /** The form body of the parameters: `name=value&...`. */
  encode(params: Readonly<Record<string, string>>): string {
    return Object.entries(params)
      .map(([name, value]) => `${this.escape(name)}=${this.escape(value)}`)
      .join('&');
  }

  /**
   * Percent-encoding of RFC 3986: everything but `A-Z a-z 0-9 - _ . ~`, UTF-8; a space is `%20`,
   * never `+`.
   * @see RFC 3986 2.3
   */
  escape(value: string): string {
    return encodeURIComponent(value).replace(
      /[!'()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  }
}

/** The form body of an Alibaba Cloud RPC call. */
export const formEncoder = new FormEncoder();
