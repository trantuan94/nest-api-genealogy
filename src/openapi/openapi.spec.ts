import { isOpenApiEnabled, openApiConfig } from './openapi.js';

describe('isOpenApiEnabled', () => {
  it.each([
    ['development', undefined, true],
    ['test', undefined, true],
    ['production', undefined, false],
    ['production', true, true],
    ['development', false, false],
  ] as const)(
    '%s with OPENAPI_ENABLED=%s is %s',
    (NODE_ENV, OPENAPI_ENABLED, expected) => {
      expect(isOpenApiEnabled({ NODE_ENV, OPENAPI_ENABLED })).toBe(expected);
    },
  );
});

describe('openApiConfig', () => {
  it('is OpenAPI 3 with a fixed title and version', () => {
    expect(openApiConfig()).toMatchObject({
      openapi: '3.0.0',
      info: { title: 'Genealogy API', version: '0.0.1' },
    });
  });
});
