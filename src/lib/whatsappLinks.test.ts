import test from 'node:test';
import assert from 'node:assert/strict';
import { keywordChatLink } from './whatsappLinks';

test('keyword links target the connected international phone with encoded text',()=>{
  assert.equal(keywordChatLink('+919999999999','  Price & कीमत?  '),
    'https://wa.me/919999999999?text='+encodeURIComponent('Price & कीमत?'));
  assert.equal(keywordChatLink('919999999999','Track order'),'https://wa.me/919999999999?text=Track%20order');
  for(const phone of ['',undefined,'+09123456789','1234','+91 9999999999','919999999999?text=bad','https://evil.invalid','1234567890123456']) {
    assert.equal(keywordChatLink(phone,'Price'),null);
  }
  assert.equal(keywordChatLink('919999999999','   '),null);
  assert.equal(keywordChatLink('919999999999','\ud800'),null);
});
