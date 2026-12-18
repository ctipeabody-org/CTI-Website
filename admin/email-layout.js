/* Shared email export layout, based on the legacy Blue Tallitot table layout. */
window.CTIEmailLayout={render(article){
 const table=(width)=>{const t=document.createElement('table');for(const [k,v] of Object.entries({role:'presentation',cellpadding:'0',cellspacing:'0',border:'0',width}))t.setAttribute(k,v);return t};
 const outer=table('100%');outer.style.backgroundColor='#f6f4ef';outer.setAttribute('bgcolor','#f6f4ef');
 const cell=outer.insertRow().insertCell();cell.setAttribute('align','center');cell.style.padding='30px 12px';
 const inner=table('650');inner.style.cssText='width:100%;max-width:650px;background:#fffdf8;color:#244642;font-family:Arial,sans-serif';inner.setAttribute('bgcolor','#fffdf8');inner.setAttribute('align','center');cell.append(inner);
 for(const node of Array.from(article.children)){const td=inner.insertRow().insertCell();const left=node.classList.contains('body');td.setAttribute('align',left?'left':'center');td.style.cssText='padding:8px 28px;text-align:'+(left?'left':'center')+';color:#244642;font-family:Arial,sans-serif';if(node.tagName==='IMG'){td.style.padding='22px 20px 16px';node.setAttribute('width','225');node.style.cssText='width:225px;max-width:85%;height:auto;display:inline-block'}if(node.tagName==='HR'){td.style.padding='0 28px';node.style.margin='12px 0'}if(left){td.style.padding='20px 28px';td.style.fontFamily=node.style.fontFamily||'Arial,sans-serif';node.style.textAlign='left'}td.append(node)}
 return outer.outerHTML;
}};
