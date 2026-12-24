import {
  type DigestGio,
  digestMail,
  lunarText,
  solarText,
} from './reminder-digest.js';

const gio: DigestGio = {
  fullName: 'Nguyễn Văn Tổ',
  term: 'ông nội',
  date: { year: 2026, month: 12, day: 24 },
  lunar: { year: 2026, month: 11, day: 16 },
  yearsSince: 2,
  deathYearCanChi: 'Giáp Thìn',
};
const unsubscribeUrl = 'https://giapha.example/reminders/unsubscribe?token=t';
const mail = (...gios: DigestGio[]) =>
  digestMail({ recipientName: 'An', gios, unsubscribeUrl });

describe('digestMail', () => {
  it('writes a solar day with its weekday, and a lunar one with its mùng', () => {
    expect(solarText({ year: 2026, month: 12, day: 24 })).toBe(
      'Thứ Năm, 24/12/2026',
    );
    expect(solarText({ year: 2026, month: 4, day: 26 })).toBe(
      'Chủ Nhật, 26/04/2026',
    );
    expect(lunarText({ year: 2026, month: 3, day: 10 })).toBe(
      'mùng 10 tháng 3',
    );
    expect(lunarText({ year: 2026, month: 3, day: 11 })).toBe(
      'ngày 11 tháng 3',
    );
  });

  it('names one giỗ in the subject, and counts several', () => {
    expect(mail(gio).subject).toBe(
      'Giỗ ông nội Nguyễn Văn Tổ: Thứ Năm, 24/12/2026',
    );
    expect(mail(gio, gio).subject).toBe('Nhắc giỗ: 2 giỗ sắp tới');
  });

  it('says the same in text and HTML, with the link that turns it off', () => {
    const { html, text } = mail(gio);
    for (const body of [html.value, text]) {
      expect(body).toContain('Giỗ ông nội Nguyễn Văn Tổ');
      expect(body).toContain(
        'Thứ Năm, 24/12/2026, ngày 16 tháng 11 âm lịch. Mất năm Giáp Thìn, tròn 2 năm.',
      );
      expect(body).toContain(unsubscribeUrl);
    }
  });

  it('calls the first one giỗ đầu, and leaves out a term there is no word for', () => {
    const { text, subject } = mail({ ...gio, term: null, yearsSince: 1 });
    expect(text).toContain('giỗ đầu');
    expect(subject).toMatch(/^Giỗ Nguyễn Văn Tổ:/);
  });

  it('carries the one-click headers of RFC 8058', () => {
    expect(mail(gio).headers).toEqual({
      'List-Unsubscribe': `<${unsubscribeUrl}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    });
  });

  it('escapes a name in HTML and keeps the subject on one line', () => {
    const { html, subject } = mail({ ...gio, fullName: 'Nguyễn\n<b>Tổ</b>' });
    expect(html.value).toContain('&lt;b&gt;Tổ&lt;/b&gt;');
    expect(html.value).not.toContain('<b>');
    expect(subject).not.toContain('\n');
  });
});
