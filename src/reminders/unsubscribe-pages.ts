/**
 * The pages a reminder's unsubscribe link opens: plain HTML, no script, the
 * same origin as the form they post — what the security headers allow.
 */
const page = (title: string, body: string): string => `<!DOCTYPE html>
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

/**
 * Asks before turning off: a link a mail client opens by itself (to preview
 * it, or scan it) must change nothing, so only the button's POST does.
 * `token` has been verified, so it is `<uuid>.<base64url>` and safe in an
 * attribute; it is encoded all the same.
 */
export const confirmPage = (token: string): string =>
  page(
    'Tắt nhắc giỗ',
    `<p>Bạn sẽ không nhận thư nhắc giỗ nữa. Có thể bật lại bất cứ lúc nào.</p>
<form method="post" action="?token=${encodeURIComponent(token)}">
<button type="submit">Tắt nhắc giỗ</button>
</form>`,
  );

export const donePage = (): string =>
  page('Đã tắt nhắc giỗ', '<p>Bạn sẽ không nhận thư nhắc giỗ nữa.</p>');

export const invalidLinkPage = (): string =>
  page(
    'Liên kết không hợp lệ',
    '<p>Liên kết tắt nhắc giỗ này không đúng hoặc đã hết hiệu lực.</p>',
  );
