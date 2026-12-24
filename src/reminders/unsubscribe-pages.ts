import { page } from '../pages/html-page.js';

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
