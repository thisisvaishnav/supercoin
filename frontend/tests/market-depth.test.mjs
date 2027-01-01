import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBook, acceptBook } from '../src/lib/market-depth.ts';
test('partial depth snapshot is sorted, bounded and computes midpoint', () => {
  const book=parseBook({lastUpdateId:8,bids:[['49','2'],['48','3']],asks:[['51','1'],['52','4']]});
  assert.equal(book.midpoint,50); assert.equal(book.spread,2);
  assert.equal(book.bids[1].total,5); assert.equal(book.asks[1].total,5);
});
test('invalid or older snapshot cannot replace a valid book',()=>{
  assert.throws(()=>parseBook({lastUpdateId:1,bids:[['51','1']],asks:[['50','1']]}),/book/i);
  const b=parseBook({lastUpdateId:8,bids:[['49','2']],asks:[['51','1']]});
  const older=parseBook({lastUpdateId:7,bids:[['48','2']],asks:[['50','1']]});
  assert.equal(acceptBook(b,older),b);
});
