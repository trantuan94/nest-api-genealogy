import { html } from '@nestjs/mail';
import {
  type DeathAnniversary,
  julianDayOf,
  type LunarDay,
  type SolarDay,
} from '../events/event-date.js';

/** One giỗ as a reminder names it. */
export interface DigestGio extends DeathAnniversary {
  fullName: string;
  /** What the recipient calls the deceased, when the convention has a word. */
  term: string | null;
  deathYearCanChi: string;
}

export interface Digest {
  recipientName: string;
  /** Soonest first; never empty. */
  gios: DigestGio[];
  unsubscribeUrl: string;
}

const WEEKDAYS = [
  'Chủ Nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];

const pad = (value: number) => String(value).padStart(2, '0');

/** "Thứ Năm, 24/12/2026". */
export const solarText = (day: SolarDay): string =>
  `${WEEKDAYS[(julianDayOf(day) + 1) % 7]}, ${pad(day.day)}/${pad(day.month)}/${day.year}`;

/** "mùng 5 tháng 3", "ngày 16 tháng 11": the first ten days are mùng. */
export const lunarText = ({ day, month }: LunarDay): string =>
  `${day <= 10 ? 'mùng' : 'ngày'} ${day} tháng ${month}`;

const titleOf = ({ term, fullName }: DigestGio) =>
  ['Giỗ', term, fullName].filter(Boolean).join(' ');

const detailOf = ({ lunar, yearsSince, deathYearCanChi }: DigestGio) =>
  `${lunarText(lunar)} âm lịch. Mất năm ${deathYearCanChi}, ${
    yearsSince === 1 ? 'giỗ đầu' : `tròn ${yearsSince} năm`
  }.`;

/** The mail of one recipient: every giỗ due, in HTML and in plain text. */
export const digestMail = ({ recipientName, gios, unsubscribeUrl }: Digest) => {
  const subject =
    gios.length === 1
      ? `${titleOf(gios[0]!)}: ${solarText(gios[0]!.date)}`
      : `Nhắc giỗ: ${gios.length} giỗ sắp tới`;
  return {
    // A header is one line, whatever white space a name was typed with.
    subject: subject.replace(/\s+/g, ' '),
    html: html`<!DOCTYPE html>
      <html lang="vi">
        <body>
          <p>Chào ${recipientName},</p>
          <p>Gia đình mình sắp có giỗ:</p>
          <ul>
            ${gios.map(
              (gio) =>
                html`<li>
                  <strong>${titleOf(gio)}</strong><br />
                  ${solarText(gio.date)}, ${detailOf(gio)}
                </li> `,
            )}
          </ul>
          <p>
            Bạn nhận thư này vì đã bật nhắc giỗ.
            <a href="${unsubscribeUrl}">Tắt nhắc giỗ</a>
          </p>
        </body>
      </html> `,
    text: [
      `Chào ${recipientName},`,
      'Gia đình mình sắp có giỗ:',
      gios
        .map(
          (gio) =>
            `- ${titleOf(gio)}\n  ${solarText(gio.date)}, ${detailOf(gio)}`,
        )
        .join('\n'),
      `Bạn nhận thư này vì đã bật nhắc giỗ. Tắt nhắc giỗ: ${unsubscribeUrl}`,
    ].join('\n\n'),
    // RFC 8058: the mail client's own unsubscribe button, one POST.
    headers: {
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  };
};
