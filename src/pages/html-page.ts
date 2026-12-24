import { applyDecorators, Header } from '@nestjs/common';

/**
 * The few pages a mail's link opens: plain HTML, no script, the same origin
 * as the form they post — what the security headers allow. `body` is markup:
 * anything not written here goes through `escapeHtml` first.
 */
export const page = (title: string, body: string): string => `<!DOCTYPE html>
<html lang="vi">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title}</title>
</head>
<body>
<main>
<h1>${title}</h1>
${body}
</main>
</body>
</html>
`;

const ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export const escapeHtml = (text: string): string =>
  text.replace(/[&<>"']/g, (character) => ENTITIES[character]!);

/**
 * A handler that answers a page, never cached. `Referrer-Policy: same-origin`
 * in place of `no-referrer`, under which a browser posts the page's form with
 * `Origin: null`: one that sends no `Sec-Fetch-Site` (an old one, or any over
 * plain http) would then be refused by the CSRF check.
 */
export const HtmlPage = () =>
  applyDecorators(
    Header('Content-Type', 'text/html; charset=utf-8'),
    Header('Cache-Control', 'no-store'),
    Header('Referrer-Policy', 'same-origin'),
  );
