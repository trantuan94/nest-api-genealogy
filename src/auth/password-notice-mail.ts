import { html } from '@nestjs/mail';

const WHEN = new Intl.DateTimeFormat('vi-VN', {
  dateStyle: 'short',
  timeStyle: 'short',
  timeZone: 'Asia/Ho_Chi_Minh',
});

/**
 * Tells an account its password was changed. No link: a mail about a password
 * that asks to be clicked is what a phishing mail looks like. No name either,
 * as in `passwordResetMail`.
 */
export const passwordNoticeMail = (changedAt: Date) => {
  const lines = [
    'Chào bạn,',
    `Mật khẩu của tài khoản Gia phả này vừa được đổi lúc ${WHEN.format(changedAt)} (giờ Việt Nam). Mọi thiết bị đã bị đăng xuất.`,
    'Nếu bạn vừa đổi, bạn không cần làm gì thêm.',
    'Nếu không phải bạn, hãy báo ngay cho người quản trị gia phả.',
  ];
  return {
    subject: 'Mật khẩu Gia phả của bạn vừa được đổi',
    html: html`<!DOCTYPE html>
      <html lang="vi">
        <body>
          ${lines.map((line) => html`<p>${line}</p>`)}
        </body>
      </html> `,
    text: lines.join('\n\n'),
  };
};
