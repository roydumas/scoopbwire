import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sanitizeEditorialHtml,articleBodyHtml} from '../editorial-content.js';
test('publisher HTML preserves basic formatting and strips active and unsafe content',()=>{
 const html=sanitizeEditorialHtml('<p>Hello <strong>world</strong><script>alert(1)</script><img src=x onerror=alert(1)><svg onload=alert(2)></svg><iframe src="https://evil.test"></iframe><a href="javascript:alert(1)" onclick="evil()">bad</a><a href="https://example.com/s">safe</a><a href="//evil.test">scheme-relative</a></p>');
 assert.match(html,/<strong>world<\/strong>/);assert.doesNotMatch(html,/<script|<iframe|<img|<svg|onclick|javascript:|onerror|onload|\/\/evil\.test/i);assert.match(html,/href="https:\/\/example\.com\/s"/);assert.match(html,/rel="noopener noreferrer nofollow"/);
});
test('empty feed body falls back to escaped excerpt',()=>{assert.equal(articleBodyHtml('', '<script>bad</script>'),'<p>&lt;script&gt;bad&lt;/script&gt;</p>')});
