/**
 * A person's code, `P12`: its `number`, as people write and read it. Given
 * once and never again, to anyone (`people.number`).
 */
export const personCodeOf = (number: number): string => `P${number}`;

/** The number a code names, or undefined for anything that is not a code. */
export const personNumberOf = (code: string): number | undefined => {
  // Nine digits: past any clan, and within PostgreSQL's integer.
  const [, digits] = /^P([1-9]\d{0,8})$/i.exec(code.trim()) ?? [];
  return digits === undefined ? undefined : Number(digits);
};

/**
 * Whether a text means a person's code, `P 12` and `P012` included: those name
 * nobody (`personNumberOf`), but may not be given to someone new either.
 */
export const resemblesPersonCode = (text: string): boolean =>
  /^P\s*\d+$/i.test(text.trim());
