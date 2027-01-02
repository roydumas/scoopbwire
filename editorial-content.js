import sanitizeHtml from 'sanitize-html';

// Feed HTML is untrusted; preserve readable structure, not scripts, embeds, images or styles.
export function sanitizeEditorialHtml(raw) {
 return sanitizeHtml(String(raw||''),{
  allowedTags:['p','br','h2','h3','h4','strong','b','em','i','blockquote','ul','ol','li','a'],
  allowedAttributes:{a:['href','title','rel']},
  allowedSchemes:['https'],
  allowProtocolRelative:false,
  transformTags:{a:(tag,attrs)=>({tagName:'a',attribs:{...(attrs.href?{href:attrs.href}:{}),...(attrs.title?{title:attrs.title}:{}),rel:'noopener noreferrer nofollow'}})},
  disallowedTagsMode:'discard',
  nonTextTags:['script','style','textarea','option','iframe','object','embed','svg','math']
 });
}
export const escapeEditorial=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function articleBodyHtml(content,excerpt) {
 const sanitized=sanitizeEditorialHtml(content);
 return sanitized.trim()?sanitized:`<p>${escapeEditorial(excerpt||'')}</p>`;
}
