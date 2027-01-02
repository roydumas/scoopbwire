import sanitizeHtml from 'sanitize-html';

const tableCell=(tag,attrs)=>{const safe={};if(tag==='th'&&['row','col','rowgroup','colgroup'].includes(attrs.scope))safe.scope=attrs.scope;for(const key of ['colspan','rowspan'])if(/^[1-9][0-9]?$/.test(attrs[key]||''))safe[key]=attrs[key];return {tagName:tag,attribs:safe}};

const progressMeter=(tag,attrs)=>{if(attrs.role!=='meter')return {tagName:tag,attribs:{}};const value=Number(attrs['aria-valuenow']),min=Number(attrs['aria-valuemin']),max=Number(attrs['aria-valuemax']);if(!Number.isFinite(value)||!Number.isFinite(min)||!Number.isFinite(max)||min>=max||value<min||value>max)return {tagName:tag,attribs:{}};return {tagName:'meter',attribs:{min:String(min),max:String(max),value:String(value),...(attrs['aria-label']?{'aria-label':String(attrs['aria-label']).slice(0,200)}:{})}}};

// Feed HTML is untrusted; preserve readable structure, not scripts, embeds, images or styles.
export function sanitizeEditorialHtml(raw,{preserveTables=true}={}) {
 return sanitizeHtml(String(raw||''),{
  allowedTags:['p','br','h2','h3','h4','strong','b','em','i','blockquote','ul','ol','li','a',...(preserveTables?['table','caption','thead','tbody','tfoot','tr','th','td','figure','figcaption','meter']:[])],
  allowedAttributes:{a:['href','title','rel'],th:['scope','colspan','rowspan'],td:['colspan','rowspan'],meter:['min','max','value','aria-label']},
  allowedSchemes:['https'],
  allowProtocolRelative:false,
  transformTags:{th:tableCell,td:tableCell,...(preserveTables?{div:progressMeter}:{}),a:(tag,attrs)=>({tagName:'a',attribs:{...(attrs.href?{href:attrs.href}:{}),...(attrs.title?{title:attrs.title}:{}),rel:'noopener noreferrer nofollow'}})},
  disallowedTagsMode:'discard',
  nonTextTags:['script','style','textarea','option','iframe','object','embed','svg','math']
 });
}
export const escapeEditorial=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
export function articleBodyHtml(content,excerpt,options) {
 const sanitized=sanitizeEditorialHtml(content,options);
 return sanitized.trim()?sanitized:`<p>${escapeEditorial(excerpt||'')}</p>`;
}
