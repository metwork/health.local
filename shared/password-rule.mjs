// The browser and the server apply the same Unicode rules.
export const passwordLength = { min: 16, max: 200 };
export function passwordRules(input) {
  const value = typeof input === 'string' ? input : '';
  const count = [...value].length;
  return {
    length: count >= passwordLength.min && count <= passwordLength.max,
    letter: /\p{L}/u.test(value),
    number: /\p{N}/u.test(value),
    symbol: /[^\p{L}\p{N}\s]/u.test(value)
  };
}
export const validPassword = value => Object.values(passwordRules(value)).every(Boolean);
