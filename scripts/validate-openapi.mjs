import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const OPTIMISTIC_LOCK_ROUTES = [
  ['put', '/hunters/{id}'],
  ['put', '/hunters/{id}/activate'],
  ['put', '/hunters/{id}/suspend'],
  ['put', '/permits/{id}'],
  ['patch', '/permits/{id}/suspend'],
  ['patch', '/reboisement/reports/{id}/status'],
  ['put', '/infractions/infractions/{id}'],
  ['patch', '/messages/{id}/content'],
];

const HTTP_METHODS = new Set(['get', 'post', 'put', 'patch', 'delete', 'options', 'head']);

function resolveJsonPointer(root, ref) {
  if (!ref.startsWith('#/')) {
    return { ok: false, reason: `External or relative $ref not supported: ${ref}` };
  }
  const segments = ref
    .slice(2)
    .split('/')
    .map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));

  let current = root;
  for (const segment of segments) {
    if (current == null || typeof current !== 'object' || !(segment in current)) {
      return { ok: false, reason: `Unresolved $ref: ${ref}` };
    }
    current = current[segment];
  }
  return { ok: true };
}

function collectRefs(node, refs = []) {
  if (Array.isArray(node)) {
    for (const item of node) {
      collectRefs(item, refs);
    }
    return refs;
  }
  if (node && typeof node === 'object') {
    for (const [key, value] of Object.entries(node)) {
      if (key === '$ref' && typeof value === 'string') {
        refs.push(value);
      } else {
        collectRefs(value, refs);
      }
    }
  }
  return refs;
}

export function validateOpenApiSpec(specPath) {
  const raw = fs.readFileSync(specPath, 'utf8');
  const spec = yaml.load(raw);
  const errors = [];

  if (!spec || typeof spec !== 'object') {
    return { valid: false, errors: ['OpenAPI document is empty or not an object'], stats: null };
  }

  if (spec.openapi !== '3.1.0') {
    errors.push(`Expected openapi: "3.1.0", got ${JSON.stringify(spec.openapi)}`);
  }

  if (!spec.info?.title || !spec.info?.version) {
    errors.push('Missing info.title or info.version');
  }

  const serverUrls = Array.isArray(spec.servers) ? spec.servers.map((s) => s?.url) : [];
  if (!serverUrls.includes('/api/v1') || !serverUrls.includes('/api')) {
    errors.push(`servers must include both "/api/v1" and "/api", got ${JSON.stringify(serverUrls)}`);
  }

  const securitySchemes = spec.components?.securitySchemes;
  if (!securitySchemes || typeof securitySchemes !== 'object' || Object.keys(securitySchemes).length === 0) {
    errors.push('components.securitySchemes must define at least one security scheme');
  }

  const paths = spec.paths;
  if (!paths || typeof paths !== 'object' || Object.keys(paths).length === 0) {
    errors.push('paths must be a non-empty object');
  } else {
    let operationCount = 0;

    for (const [routePath, pathItem] of Object.entries(paths)) {
      if (!routePath.startsWith('/')) {
        errors.push(`Path "${routePath}" must start with "/"`);
        continue;
      }
      if (!pathItem || typeof pathItem !== 'object') {
        errors.push(`Path item for "${routePath}" must be an object`);
        continue;
      }
      for (const [method, operation] of Object.entries(pathItem)) {
        if (!HTTP_METHODS.has(method)) continue;
        operationCount += 1;
        if (!operation || typeof operation !== 'object' || !operation.responses) {
          errors.push(`Operation ${method.toUpperCase()} ${routePath} is missing responses`);
          continue;
        }
        if (method === 'get' && operation.responses['409']) {
          errors.push(`GET ${routePath} must not declare 409 VERSION_CONFLICT`);
        }
      }
    }

    for (const [method, routePath] of OPTIMISTIC_LOCK_ROUTES) {
      const op = paths[routePath]?.[method];
      if (!op) {
        errors.push(`Missing optimistic-lock operation: ${method.toUpperCase()} ${routePath}`);
      } else if (!op.responses?.['409']) {
        errors.push(`Optimistic-lock operation ${method.toUpperCase()} ${routePath} must declare 409 response`);
      }
    }

    if (!paths['/sync/batch']?.post) {
      errors.push('Missing POST /sync/batch operation');
    }
    if (!paths['/attachments/chunk']?.post) {
      errors.push('Missing POST /attachments/chunk operation');
    }

    const refs = collectRefs(spec);
    for (const ref of refs) {
      const res = resolveJsonPointer(spec, ref);
      if (!res.ok) {
        errors.push(res.reason);
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      stats: {
        paths: Object.keys(paths).length,
        operations: operationCount,
        refs: refs.length,
        schemas: Object.keys(spec.components?.schemas ?? {}).length,
      },
    };
  }

  return { valid: errors.length === 0, errors, stats: null };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const defaultSpecPath = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'openapi.yaml');
  const result = validateOpenApiSpec(defaultSpecPath);
  if (!result.valid) {
    console.error('OpenAPI validation failed:');
    for (const err of result.errors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }
  console.log(
    `OpenAPI 3.1.0 spec valid: ${result.stats.paths} paths, ${result.stats.operations} operations, ${result.stats.schemas} schemas, ${result.stats.refs} $refs.`
  );
}
