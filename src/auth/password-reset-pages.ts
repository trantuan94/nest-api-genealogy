import { escapeHtml, page } from '../pages/html-page.js';
import { PASSWORD_MAX, PASSWORD_MIN } from './auth.schemas.js';

const field = (name: string, label: string) => `<p>
<label for="${name}">${label}</label><br>
<input id="${name}" name="${name}" type="password" autocomplete="new-password" minlength="${PASSWORD_MIN}" maxlength="${PASSWORD_MAX}" required>
</p>`;

/**
 * Asks for the new password, twice. The token goes back in the body, and
 * `action="?"` drops it from the address it is posted to.
 */
export const resetFormPage = (token: string, problem?: string): string =>
  page(
    'Đặt mật khẩu mới',
    `${problem ? `<p role="alert"><strong>${escapeHtml(problem)}</strong></p>\n` : ''}<form method="post" action="?">
<input type="hidden" name="token" value="${escapeHtml(token)}">
${field('password', `Mật khẩu mới (ít nhất ${PASSWORD_MIN} ký tự)`)}
${field('confirmation', 'Nhập lại mật khẩu mới')}
<button type="submit">Đặt mật khẩu</button>
</form>`,
  );

export const resetDonePage = (): string =>
  page(
    'Đã đổi mật khẩu',
    '<p>Mật khẩu mới đã có hiệu lực. Mọi thiết bị đã bị đăng xuất: hãy đăng nhập lại.</p>',
  );

export const resetLinkDeadPage = (): string =>
  page(
    'Liên kết không dùng được',
    '<p>Liên kết này không đúng, đã dùng rồi hoặc đã hết hạn. Hãy yêu cầu một liên kết mới.</p>',
  );

export const resetOffPage = (): string =>
  page(
    'Chưa đặt lại được mật khẩu',
    '<p>Dịch vụ hiện chưa đặt lại được mật khẩu qua email. Hãy liên hệ người quản trị.</p>',
  );
