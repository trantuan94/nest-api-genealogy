import { searchWordsOf } from './name-search.js';

describe('searchWordsOf', () => {
  it('folds a word typed without marks, and lowercases it', () => {
    expect(searchWordsOf('Nguyen')).toEqual([{ text: 'nguyen', exact: false }]);
  });

  it('keeps a word typed with marks as written', () => {
    expect(searchWordsOf('Lân')).toEqual([{ text: 'Lân', exact: true }]);
  });

  it('counts đ as a mark: "Đang" is not "Đặng"', () => {
    expect(searchWordsOf('Đang')).toEqual([{ text: 'Đang', exact: true }]);
  });

  it('decides word by word', () => {
    expect(searchWordsOf('  nguyen   Văn\tan ')).toEqual([
      { text: 'nguyen', exact: false },
      { text: 'Văn', exact: true },
      { text: 'an', exact: false },
    ]);
  });

  it('composes a decomposed term, so it matches names kept in NFC', () => {
    const [word] = searchWordsOf('Nguyê\u0303n');
    expect(word).toEqual({ text: 'Nguyễn', exact: true });
    expect(word!.text).toHaveLength(6);
  });

  it('keeps Hán characters as written', () => {
    expect(searchWordsOf('文安')).toEqual([{ text: '文安', exact: true }]);
  });

  it('has no words for a blank term', () => {
    expect(searchWordsOf(' \t ')).toEqual([]);
  });
});
