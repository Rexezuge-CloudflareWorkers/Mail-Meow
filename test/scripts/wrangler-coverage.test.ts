import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { ensureConfigCoversTemplate, findCoverageGaps } from '../../scripts/deploy/check-wrangler-coverage';

const template = {
  d1_databases: [{ binding: 'DB' }],
  kv_namespaces: [{ binding: 'OAUTH2_TOKEN_CACHE' }],
  durable_objects: { bindings: [{ name: 'CRON_TASKS' }] },
  secrets_store_secrets: [{ binding: 'AES_ENCRYPTION_KEY_SECRET' }],
  migrations: [{ new_sqlite_classes: ['CronTasksWorker'] }],
  vars: { DEBUG_MODE: 'false', TEAM_DOMAIN: 'https://team.example.com' },
};

describe('findCoverageGaps', () => {
  it('passes a config that carries every key, whatever the values', () => {
    const config = { ...template, vars: { DEBUG_MODE: 'true', TEAM_DOMAIN: 'https://real.example.com', EXTRA: '1' } };
    expect(findCoverageGaps(template, config)).toEqual([]);
  });

  it('names every missing binding, class and var at once', () => {
    const config = { d1_databases: [{ binding: 'DB' }], vars: { TEAM_DOMAIN: 'x' } };
    expect(findCoverageGaps(template, config)).toEqual([
      { field: 'kv_namespaces[].binding', missing: ['OAUTH2_TOKEN_CACHE'] },
      { field: 'durable_objects.bindings[].name', missing: ['CRON_TASKS'] },
      { field: 'secrets_store_secrets[].binding', missing: ['AES_ENCRYPTION_KEY_SECRET'] },
      { field: 'migrations[].new_sqlite_classes', missing: ['CronTasksWorker'] },
      { field: 'vars', missing: ['DEBUG_MODE'] },
    ]);
  });
});

describe('ensureConfigCoversTemplate', () => {
  let dir = '';
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  function write(configBody: unknown): [string, string] {
    dir = mkdtempSync(path.join(tmpdir(), 'mail-meow-coverage-'));
    const templatePath = path.join(dir, 'template.jsonc');
    const configPath = path.join(dir, 'wrangler.jsonc');
    writeFileSync(templatePath, `// comment\n${JSON.stringify(template)}`);
    writeFileSync(configPath, JSON.stringify(configBody));
    return [templatePath, configPath];
  }

  it('accepts a config copied from the template', () => {
    const [templatePath, configPath] = write(template);
    expect(() => ensureConfigCoversTemplate(templatePath, configPath)).not.toThrow();
  });

  it('refuses a config that fell behind the template, with the vars hint', () => {
    const [templatePath, configPath] = write({ d1_databases: [{ binding: 'DB' }] });
    expect(() => ensureConfigCoversTemplate(templatePath, configPath)).toThrow(/OAUTH2_TOKEN_CACHE[\s\S]*WRANGLER_VARS_PATCH_JSON/);
  });
});
