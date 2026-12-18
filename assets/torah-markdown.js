/* Shared safe Markdown renderer for CTI Reader and publisher previews. */
(function(root){'use strict';
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
function inline(value){
 const source=String(value);
 const pattern=/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|\*\*([^*\n]+)\*\*|__([^_\n]+)__|\*([^*\n]+)\*|_([^_\n]+)_|`([^`\n]+)`/g;
 let out='',last=0;
 for(const m of source.matchAll(pattern)){out+=esc(source.slice(last,m.index));if(m[1]!==undefined)out+='<a href="'+esc(m[2])+'" target="_blank" rel="noopener noreferrer">'+esc(m[1])+'</a>';else if(m[3]!==undefined||m[4]!==undefined)out+='<strong>'+esc(m[3]??m[4])+'</strong>';else if(m[5]!==undefined||m[6]!==undefined)out+='<em>'+esc(m[5]??m[6])+'</em>';else out+='<code>'+esc(m[7])+'</code>';last=m.index+m[0].length}
 return out+esc(source.slice(last));
}
function render(source){
 const lines=String(source||'').replace(/\r\n?/g,'\n').split('\n');let out=[],i=0;
 while(i<lines.length){
  let line=lines[i];if(!line.trim()){i++;continue}
  if(/^\s*([-*_]\s*){3,}$/.test(line)){out.push('<hr>');i++;continue}
  let m=line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
  if(m){out.push('<h'+m[1].length+'>'+inline(m[2])+'</h'+m[1].length+'>');i++;continue}
  if(i+1<lines.length&&/^\s*(=+|-+)\s*$/.test(lines[i+1])){const level=lines[i+1].trim()[0]==='='?1:2;out.push('<h'+level+'>'+inline(line.trim())+'</h'+level+'>');i+=2;continue}
  if(/^\s*>/.test(line)){let block=[];while(i<lines.length&&/^\s*>/.test(lines[i]))block.push(lines[i++].replace(/^\s*>\s?/,''));out.push('<blockquote>'+render(block.join('\n'))+'</blockquote>');continue}
  if(/^\s*([-*+] |\d+\. )/.test(line)){const ordered=/^\s*\d+\. /.test(line);let items=[];while(i<lines.length&&/^\s*([-*+] |\d+\. )/.test(lines[i]))items.push('<li>'+inline(lines[i++].replace(/^\s*([-*+] |\d+\. )/,''))+'</li>');out.push('<'+(ordered?'ol':'ul')+'>'+items.join('')+'</'+(ordered?'ol':'ul')+'>');continue}
  let para=[line.trim()];i++;
  while(i<lines.length&&lines[i].trim()&&!/^\s*(#{1,6}\s|>|[-*+] |\d+\. )/.test(lines[i]))para.push(lines[i++].trim());
  out.push('<p>'+inline(para.join(' '))+'</p>');
 }
 return out.join('\n');
}
root.CTITorahMarkdown={render,inline,escape:esc};
})(window);
