import {
  personCodeOf,
  personNumberOf,
  resemblesPersonCode,
} from './person-code.js';

describe('a person code', () => {
  it('reads back as the number it was written from, in either case', () => {
    expect(personCodeOf(12)).toBe('P12');
    expect(personNumberOf('P12')).toBe(12);
    expect(personNumberOf(' p12 ')).toBe(12);
  });

  it.each(['', 'P', 'P0', 'P012', '12', 'P1.5', 'P-1', 'AP12', 'P1234567890'])(
    'is not %o',
    (text) => expect(personNumberOf(text)).toBeUndefined(),
  );

  it.each(['P12', ' p12 ', 'P 12', 'P012', 'P0'])('is meant by %o', (text) =>
    expect(resemblesPersonCode(text)).toBe(true),
  );

  it.each(['', 'P', 'A12', 'AP12', 'P12a', '12'])(
    'is not meant by %o',
    (text) => expect(resemblesPersonCode(text)).toBe(false),
  );
});
