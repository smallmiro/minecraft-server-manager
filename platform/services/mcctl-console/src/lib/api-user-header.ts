/**
 * The X-User header value for mcctl-api: the display name when it is printable
 * ASCII, else the email. fetch rejects header values outside Latin-1, so a name
 * such as '오준환' would make the whole request fail.
 */
export function apiUserHeader(user: { name?: string | null; email: string }): string {
  return user.name && /^[\x20-\x7E]+$/.test(user.name) ? user.name : user.email;
}
