import { html } from '@nestjs/mail';
import { RESET_LINK_HOURS } from './password-reset-options.js';

/**
 * The mail that carries a reset link. It names nobody: anyone can register
 * another's address under a name of their choosing, and would so get words of
 * theirs, a link included, mailed to a stranger.
 */
export const passwordResetMail = (url: string) => ({
  subject: 'Đặt lại mật khẩu Gia phả',
  html: html`<!DOCTYPE html>
    <html lang="vi">
      <body>
        <p>Chào bạn,</p>
        <p>Có người vừa yêu cầu đặt lại mật khẩu cho tài khoản Gia phả này.</p>
        <p><a href="${url}">Đặt mật khẩu mới</a></p>
        <p>
          Liên kết dùng được một lần, trong ${RESET_LINK_HOURS} giờ. Nếu không
          phải bạn yêu cầu, hãy bỏ qua thư này: mật khẩu của bạn không thay đổi.
        </p>
      </body>
    </html> `,
  text: [
    'Chào bạn,',
    'Có người vừa yêu cầu đặt lại mật khẩu cho tài khoản Gia phả này.',
    `Đặt mật khẩu mới: ${url}`,
    `Liên kết dùng được một lần, trong ${RESET_LINK_HOURS} giờ. Nếu không phải bạn yêu cầu, hãy bỏ qua thư này: mật khẩu của bạn không thay đổi.`,
  ].join('\n\n'),
});
