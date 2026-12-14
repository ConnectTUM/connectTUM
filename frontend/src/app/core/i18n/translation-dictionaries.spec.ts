/**
 * Checks parity of the English and German dictionary keys and verifies that
 * leaves are nonempty strings. Translation quality and coverage of keys
 * referenced by templates require separate evidence.
 */
import { describe, expect, it } from 'vitest';
import en from '../../../../public/i18n/en.json';
import de from '../../../../public/i18n/de.json';

// Flatten nested objects into dotted keys. Arrays and empty objects stay visible as leaves so the
// value checks can flag them.
function flattenTranslations(
  dictionary: Record<string, unknown>,
  prefix = ''
): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  for (const [key, value] of Object.entries(dictionary)) {
    const fullKey = prefix ? `${prefix}.${key}` : key;

    if (
      typeof value === 'object' &&
      value !== null &&
      !Array.isArray(value) &&
      Object.keys(value).length > 0
    ) {
      Object.assign(
        result,
        flattenTranslations(
          value as Record<string, unknown>,
          fullKey
        )
      );
    } else {
      result[fullKey] = value;
    }
  }

  return result;
}

describe('Translation dictionaries', () => {
  const english = flattenTranslations(en);
  const german = flattenTranslations(de);

  it('should contain English translations', () => {
    expect(Object.keys(english).length).toBeGreaterThan(0);
  });

  it('should contain German translations', () => {
    expect(Object.keys(german).length).toBeGreaterThan(0);
  });

  it('should contain identical translation keys in both languages', () => {
    expect(Object.keys(german).sort())
      .toEqual(Object.keys(english).sort());
  });

  it('should contain only non-empty English translation strings', () => {
    for (const [key, value] of Object.entries(english)) {
      expect(typeof value, `Invalid English translation: ${key}`)
        .toBe('string');

      expect(String(value).trim(), `Empty English translation: ${key}`)
        .not.toBe('');
    }
  });

  it('should contain only non-empty German translation strings', () => {
    for (const [key, value] of Object.entries(german)) {
      expect(typeof value, `Invalid German translation: ${key}`)
        .toBe('string');

      expect(String(value).trim(), `Empty German translation: ${key}`)
        .not.toBe('');
    }
  });
});
