/* Canonical Markdown bridge for direct, formatted CTI preview editing.
   Only the markup supported by the shared Reader renderer is persisted. */
(function(root){'use strict';
const tag=n=>n.nodeType===1?n.tagName.toLowerCase():'';
const clean=s=>String(s||'').replace(/\u00a0/g,' ');
function inline(n){
 if(n.nodeType===3)return clean(n.nodeValue);
 if(n.nodeType!==1)return '';
 const t=tag(n),v=[...n.childNodes].map(inline).join('');
 if(t==='br')return '\n';
 if(t==='a'){const href=n.getAttribute('href')||'';return /^https?:\/\/[^\s)]+$/i.test(href)&&v&&!/[\]\n]/.test(v)?'['+v+']('+href+')':v}
 if(t==='strong'||t==='b'||n.style.fontWeight==='bold'||Number(n.style.fontWeight)>=600)return v.trim()?'**'+v+'**':v;
 if(t==='em'||t==='i'||n.style.fontStyle==='italic')return v.trim()?'*'+v+'*':v;
 if(t==='code')return v?'\x60'+v+'\x60':v;
 return v;
}
function body(el,separator='\n\n'){
 const blocks=[];let pending='';
 const flush=()=>{if(pending.trim())blocks.push(pending.trim());pending=''};
 for(const n of el.childNodes){
  const t=tag(n);
  if(['p','div','h1','h2','h3','h4','h5','h6','blockquote','ul','ol','hr'].includes(t)){
   flush();
   if(t==='hr'){blocks.push('---');continue}
   if(t==='ul'||t==='ol'){blocks.push([...n.children].filter(c=>tag(c)==='li').map((c,i)=>(t==='ul'?'- ':i+1+'. ')+[...c.childNodes].map(inline).join('').trim()).join('\n'));continue}
   if(t==='blockquote'){blocks.push(body(n).split('\n').map(l=>'> '+l).join('\n'));continue}
   const v=[...n.childNodes].map(inline).join('').trim();
   if(/^h[1-6]$/.test(t))blocks.push('#'.repeat(Number(t[1]))+' '+v);else blocks.push(v);
  }else pending+=inline(n);
 }
 flush();return blocks.join(separator).trim();
}
function bind(el,onChange,toolbar){
 const doc=el.ownerDocument;el.contentEditable='true';el.spellcheck=true;el.setAttribute('role','textbox');el.setAttribute('aria-multiline','true');el.setAttribute('aria-label','Editable message body');
 el.style.cursor='text';el.style.outlineOffset='4px';
 const sync=()=>onChange(el);
 el.addEventListener('input',sync);
 el.addEventListener('click',e=>{if(e.target.closest('a'))e.preventDefault()});
 el.addEventListener('paste',e=>{e.preventDefault();const value=e.clipboardData?.getData('text/plain')||'';doc.execCommand('insertText',false,value);sync()});
 el.addEventListener('drop',e=>e.preventDefault());
 if(toolbar){
  toolbar.replaceChildren();
  for(const [label,command] of [['Bold','bold'],['Italic','italic'],['Link','createLink']]){
   const button=toolbar.ownerDocument.createElement('button');button.type='button';button.textContent=label;button.setAttribute('aria-label',label);button.addEventListener('mousedown',e=>e.preventDefault());
   button.onclick=()=>{const selection=doc.getSelection();if(!selection?.rangeCount||!el.contains(selection.anchorNode)||!el.contains(selection.focusNode)||selection.isCollapsed)return;const range=selection.getRangeAt(0).cloneRange();let value=null;if(command==='createLink'){value=toolbar.ownerDocument.defaultView.prompt('Link URL (https:// or http://)');if(!value||!/^https?:\/\/[^\s)]+$/i.test(value))return;}el.focus();selection.removeAllRanges();selection.addRange(range);doc.execCommand(command,false,value);sync()};
   toolbar.append(button);
  }
 }
}
root.CTIPreviewEditor={body,inline,bind};
})(window);
