import test from 'node:test';
import assert from 'node:assert/strict';
import {
  maskBrazilianPhone,
  maskCep,
  maskCnae,
  maskCnpj,
  maskCpf,
  maskCrcNumber,
  maskDocumentByType,
  maskUf,
} from './inputMasks';

test('maskCpf and maskCnpj format numeric CPF, numeric CNPJ, and RFB 2026 alphanumeric CNPJ', () => {
  assert.equal(maskCpf('52998224725'), '529.982.247-25');
  assert.equal(maskCpf('52998'), '529.98');
  assert.equal(maskCnpj('38002762000108'), '38.002.762/0001-08');
  assert.equal(maskCnpj('12abc34501de35'), '12.ABC.345/01DE-35');
  assert.equal(maskDocumentByType('CNPJ', '38002762000108'), '38.002.762/0001-08');
  assert.equal(maskDocumentByType('CPF', '52998224725'), '529.982.247-25');
});

test('maskBrazilianPhone formats 10-digit landline, 11-digit mobile, and strips +55 prefix', () => {
  assert.equal(maskBrazilianPhone('6130281821'), '(61) 3028-1821');
  assert.equal(maskBrazilianPhone('61998765432'), '(61) 99876-5432');
  assert.equal(maskBrazilianPhone('+55 61 99876-5432'), '(61) 99876-5432');
  assert.equal(maskBrazilianPhone('61'), '(61');
});

test('maskCnae, maskUf, maskCep, and maskCrcNumber normalize accounting fields cleanly', () => {
  assert.equal(maskCnae('6920601'), '6920-6/01');
  assert.equal(
    maskCnae('6920601 - Atividades de contabilidade'),
    '6920-6/01 - Atividades de contabilidade',
  );
  assert.equal(maskUf('df123'), 'DF');
  assert.equal(maskCep('01310100'), '01310-100');
  assert.equal(maskCrcNumber('pr-012345/o-6'), 'PR-012345/O-6');
});
