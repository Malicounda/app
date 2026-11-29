import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateOpenApiSpec } from '../../scripts/validate-openapi.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OPENAPI_PATH = path.resolve(__dirname, '..', '..', 'docs', 'openapi.yaml');

describe('OpenAPI 3.1.0 specification', () => {
  test('docs/openapi.yaml is valid OpenAPI 3.1.0 with resolved $refs and Lot 1-3 contracts', () => {
    const result = validateOpenApiSpec(OPENAPI_PATH);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
    expect(result.stats).not.toBeNull();
    expect(result.stats!.paths).toBeGreaterThan(0);
    expect(result.stats!.operations).toBeGreaterThan(0);
  });
});
