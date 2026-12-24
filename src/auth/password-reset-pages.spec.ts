import { resetFormPage } from './password-reset-pages.js';

describe('resetFormPage', () => {
  it('escapes a token taken from the address', () => {
    const html = resetFormPage('"><script>alert(1)</script>');
    expect(html).not.toContain('<script>');
    expect(html).toContain('value="&quot;&gt;&lt;script&gt;');
  });
});
