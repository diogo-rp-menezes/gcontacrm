import test from 'node:test';
import assert from 'node:assert/strict';
import { buildAppPath, parseAppLocation } from './router';

test('buildAppPath generates clean semantic URLs with optional entity deep links', () => {
  assert.equal(buildAppPath('dash'), '/painel');
  assert.equal(buildAppPath('clients'), '/clientes');
  assert.equal(buildAppPath('clients', 'cli-123'), '/clientes/cli-123');
  assert.equal(buildAppPath('docs', 'cli-123'), '/cofre/cli-123');
  assert.equal(buildAppPath('reqs', 'req-456'), '/solicitacoes/req-456');
  assert.equal(buildAppPath('cal'), '/agenda-fiscal');
  assert.equal(buildAppPath('aud'), '/auditoria');
  assert.equal(buildAppPath('unknown'), '/painel');
});

test('parseAppLocation resolves public routes, deep links, query fallbacks and root path', () => {
  assert.deepEqual(parseAppLocation('/s/token-abc'), {
    publicRoute: { type: 'share', param: 'token-abc' },
    view: 'dash',
    selectedClientId: null,
    selectedRequestId: null,
  });

  assert.deepEqual(parseAppLocation('/f/coleta-mensal'), {
    publicRoute: { type: 'form', param: 'coleta-mensal' },
    view: 'dash',
    selectedClientId: null,
    selectedRequestId: null,
  });

  assert.deepEqual(parseAppLocation('/solicitacoes/req-999'), {
    publicRoute: null,
    view: 'reqs',
    selectedClientId: null,
    selectedRequestId: 'req-999',
  });

  assert.deepEqual(parseAppLocation('/clientes/cli-777'), {
    publicRoute: null,
    view: 'clients',
    selectedClientId: 'cli-777',
    selectedRequestId: null,
  });

  assert.deepEqual(parseAppLocation('/', '?openRequest=req-sw-1'), {
    publicRoute: null,
    view: 'reqs',
    selectedClientId: null,
    selectedRequestId: 'req-sw-1',
  });

  assert.deepEqual(parseAppLocation('/'), {
    publicRoute: null,
    view: 'dash',
    selectedClientId: null,
    selectedRequestId: null,
  });
});
