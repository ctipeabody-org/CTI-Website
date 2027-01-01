(()=>{const s=document.createElement('script');s.src=new URL('error-report.js?v=1',document.currentScript.src).href;document.head.appendChild(s)})();

// CTI theme: the original palette remains untouched unless a published custom scheme exists.
(async function(){
 try{
  const response=await fetch(new URL('../content/site-colors.json',document.querySelector('script[src*="assets/site.js"]')?.src||document.baseURI),{cache:'no-cache'});
  if(!response.ok)return;
  const data=await response.json(),c=data.colors||{};
  const original={primary:'#244642',background:'#fffdf8',accent:'#a78042'};
  if(!Object.keys(original).every(k=>typeof c[k]==='string'&&/^#[0-9a-f]{6}$/i.test(c[k])))return;
  if(Object.keys(original).every(k=>c[k].toLowerCase()===original[k]))return;
  const root=document.documentElement.style;
  root.setProperty('--deep',c.primary);
  root.setProperty('--site-background',c.background);
  root.setProperty('--gold',c.accent);
  root.setProperty('--site-background-alt',`color-mix(in srgb, ${c.background} 92%, ${c.primary})`);
  root.setProperty('--site-card-background',`color-mix(in srgb, ${c.background} 90%, white)`);
  root.setProperty('--site-header-background',`color-mix(in srgb, ${c.background} 95%, transparent)`);
  root.setProperty('--site-footer-background',`color-mix(in srgb, ${c.primary} 88%, black)`);
  root.setProperty('--line',`color-mix(in srgb, ${c.primary} 18%, ${c.background})`);
  root.setProperty('--site-archive-thumbnail-background',`color-mix(in srgb, ${c.background} 88%, ${c.accent})`);
  root.setProperty('--site-gallery-thumbnail-background',`color-mix(in srgb, ${c.background} 92%, ${c.primary})`);
  root.setProperty('--site-gallery-image-background',`color-mix(in srgb, ${c.background} 94%, ${c.primary})`);
  root.setProperty('--site-image-placeholder-background',`color-mix(in srgb, ${c.background} 84%, ${c.primary})`);
  root.setProperty('--site-album-placeholder-background',`color-mix(in srgb, ${c.background} 76%, ${c.primary})`);
  root.setProperty('--site-embed-placeholder-background',`color-mix(in srgb, ${c.background} 90%, ${c.accent})`);
  root.setProperty('--site-rotated-photo-background',`var(--site-image-placeholder-background)`);
  root.setProperty('--site-history-connector-background',`color-mix(in srgb, ${c.primary} 22%, transparent)`);
  root.setProperty('--photo-placeholder-overlay',`linear-gradient(180deg,transparent 30%,color-mix(in srgb, ${c.background} 65%,transparent))`);
  root.setProperty('--site-notice-background',`color-mix(in srgb, ${c.background} 90%, ${c.accent})`);
  root.setProperty('--photo-placeholder-gradient',`linear-gradient(135deg,color-mix(in srgb, ${c.background} 78%, ${c.primary}),color-mix(in srgb, ${c.background} 85%, ${c.accent}))`);
  root.setProperty('--leader-photo-placeholder-gradient','var(--photo-placeholder-gradient)');
  const style=document.createElement('style');
  style.textContent='.hero{background:linear-gradient(120deg,var(--deep),color-mix(in srgb,var(--deep) 78%,black))}';
  document.head.appendChild(style);
 }catch(e){console.warn('CTI theme unavailable; using original colors',e)}
})();

// Use the CTI menorah logo as the browser tab and bookmark icon on every page.
(function(){
  const icon=document.querySelector('link[rel="icon"]')||document.createElement('link');
  icon.rel='icon';
  icon.type='image/png';
  icon.href=new URL('site/branding/CTI-WEB-001-logo-primary.png',document.querySelector('script[src*="assets/site.js"]')?.src||document.baseURI).href;
  if(!icon.parentNode)document.head.appendChild(icon);
})();

const btn=document.querySelector('.menu');
const nav=document.querySelector('.links');
if(btn&&nav){btn.addEventListener('click',()=>{const open=nav.classList.toggle('open');btn.setAttribute('aria-expanded',open);});}

// One canonical header navigation on every CTI page.
// Page HTML may be older; JavaScript normalizes it so clicking between sections never changes headings or spacing.
const canonicalNav=[
  ['about.html','About CTI'],
  ['history.html','Our History'],
  ['leadership.html','Leadership Team'],
  ['services.html',"What's Happening"],
  ['meldados.html','Meldathos'],
  ['html/rabbi/torah.html',"Rabbi's Corner"],
  ['resources.html','Congregational Resources'],
];
document.querySelectorAll('nav.links').forEach(nav=>{
  nav.replaceChildren(...canonicalNav.map(([href,label,cls])=>{
    const a=document.createElement('a');
    a.href=href; a.textContent=label;
    if(cls) a.className=cls;
    return a;
  }));
});

document.querySelectorAll('.footer-grid').forEach(footer=>{
  const cols=footer.querySelectorAll(':scope > div');
  const target=cols[1]||cols[0];
  if(target&&!target.querySelector('a[href="history-collections.html"]')){
    const a=document.createElement('a');a.href='history-collections.html';a.textContent='Collections';target.appendChild(a);
  }
  const connect=cols[2]||target;
  if(connect&&!connect.querySelector('a[href="html/rabbi/rabbi-bio.html#zoom-torah-class"]')){
    const a=document.createElement('a');a.href='html/rabbi/rabbi-bio.html#zoom-torah-class';a.textContent='Weekly Zoom Torah Class';connect.appendChild(a);
  }
});


// Canonical archive/gallery interaction behavior.
// Any image wrapped by .gallery-image-link or .archive-image-link opens full-screen in-page.
// Titles/captions remain ordinary links to their related article/archive/history page.
(function(){
  const selectors='.gallery-image-link, .archive-image-link';
  const links=[...document.querySelectorAll(selectors)];
  if(!links.length) return;
  let box=document.getElementById('cti-image-lightbox');
  if(!box){
    box=document.createElement('div');
    box.id='cti-image-lightbox';
    box.className='gallery-lightbox';
    box.hidden=true;
    box.setAttribute('role','dialog');
    box.setAttribute('aria-modal','true');
    box.setAttribute('aria-label','Full-size image');
    box.innerHTML='<button class="gallery-lightbox-close" type="button" aria-label="Close full-size image">×</button><img alt="">';
    document.body.appendChild(box);
  }
  const full=box.querySelector('img');
  const close=()=>{box.hidden=true;full.removeAttribute('src');document.body.style.overflow='';};
  links.forEach(a=>{
    a.removeAttribute('target');
    a.addEventListener('click',e=>{
      e.preventDefault();
      full.src=a.href;
      full.alt=(a.querySelector('img')||{}).alt||'Full-size image';
      box.hidden=false;
      document.body.style.overflow='hidden';
    });
  });
  box.querySelector('button').addEventListener('click',close);
  box.addEventListener('click',e=>{if(e.target===box) close();});
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!box.hidden) close();});
})();

/* Canonical public footer: identical links and labels on all pages.
   Keep the existing footer-grid design; replace legacy footer markup at runtime. */
(function(){
  const footerHtml='<div class="wrap"><div class="footer-grid">'+
    '<div><h4>Congregation Tifereth Israel</h4><p>8 Pierpont Street<br>Peabody, Massachusetts 01960</p><p><a href="mailto:info@ctipeabody.org">info@ctipeabody.org</a><br><a href="tel:+19785318135">978-531-8135</a></p></div>'+
    '<div><h4>Explore</h4><a href="about.html">About</a><a href="history.html">Our History</a><a href="leadership.html">Leadership Team</a><a href="services.html">What’s Happening</a><a href="meldados.html">Meldathos</a><a href="html/rabbi/torah.html">Rabbi’s Corner</a></div>'+
    '<div><h4>Connect</h4><a href="newsletter.html">Newsletter</a><a href="contact.html">Contact</a><a href="resources.html">Resources</a><a href="give.html">Give</a></div>'+
    '</div><div class="copyright">© Congregation Tifereth Israel. All rights reserved.</div></div>';
  function updateFooter(){
    if(document.body.closest('body')?.classList.contains('admin'))return;
    let footer=document.querySelector('body > footer');
    if(!footer){footer=document.createElement('footer');document.body.appendChild(footer);}
    footer.innerHTML=footerHtml;
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',updateFooter);
  else updateFooter();
})();

// Shared site-wide account location. Never revoke on navigation.
(()=>{
 const script=document.currentScript?.src||document.querySelector('script[src*="assets/site.js"]')?.src;
 const header=document.querySelector('body > header .nav');
 if(!header||!script||header.querySelector('.cti-site-account'))return;
 const root=new URL('../',script),key='ctiPersonSessionV2';
 const account=document.createElement('div');account.className='cti-site-account';
 const identity=document.createElement('span');identity.id='cti-site-account-name';identity.setAttribute('aria-live','polite');
 const signIn=document.createElement('a');signIn.textContent='Sign in';signIn.className='cti-account-action';
 const login=new URL('admin/login.html',root);login.searchParams.set('next',location.pathname+location.search+location.hash);signIn.href=login.href;
 const signOut=document.createElement('button');signOut.type='button';signOut.textContent='Sign out';signOut.setAttribute('aria-label','Sign out of CTI');signOut.className='cti-account-action';signOut.hidden=true;
 account.append(identity,signIn,signOut);
 const menu=header.querySelector('.menu');if(menu)header.insertBefore(account,menu);else header.appendChild(account);
 const style=document.createElement('style');style.textContent=`
 .nav:has(.cti-site-account){position:relative}
 .cti-site-account{display:flex;align-items:center;justify-content:flex-end;gap:10px;color:var(--deep);font-size:14px;line-height:1.3}
 .cti-site-account [hidden]{display:none!important}
 .cti-site-account .cti-account-action{display:inline-flex;align-items:center;justify-content:center;min-height:34px;padding:5px 12px;border:1px solid var(--deep);border-radius:7px;background:transparent;color:var(--deep);text-decoration:none;font:inherit;font-weight:650;white-space:nowrap;cursor:pointer}
 .cti-site-account .cti-account-action:hover,.cti-site-account .cti-account-action:focus-visible{background:var(--deep);color:white}
 .cti-site-account .cti-account-action:disabled{opacity:.6;cursor:wait}
 @media(min-width:821px){.cti-site-account{position:absolute;right:0;top:3px}.nav:has(.cti-site-account) .links{padding-top:26px}}
 @media(max-width:820px){.nav:has(.cti-site-account){gap:8px}.cti-site-account{margin-left:auto;flex-wrap:wrap;gap:4px 8px;max-width:min(46vw,260px)}.cti-site-account span{text-align:right;overflow-wrap:anywhere}.cti-site-account .cti-account-action{min-height:34px;padding:5px 9px}}
 `;document.head.appendChild(style);
 let driver,revision=0;
 function sessionApi(){
  if(window.CTIPersonSession)return Promise.resolve(window.CTIPersonSession);
  if(!driver)driver=new Promise((resolve,reject)=>{
   const el=document.createElement('script');el.src=new URL('person-session.js?v=20270101-session',script).href;
   el.onload=()=>resolve(window.CTIPersonSession);el.onerror=()=>{driver=null;reject(Error('Sign-in service unavailable'))};document.head.appendChild(el);
  });
  return driver;
 }
 async function refresh(){
  const version=++revision;
  if(!localStorage.getItem(key)){identity.textContent='';signIn.hidden=false;signOut.hidden=true;return}
  signIn.hidden=true;
  try{
   const session=await (await sessionApi()).current();
   if(version!==revision)return;
   if(!session){identity.textContent='';signIn.hidden=false;signOut.hidden=true;return}
   identity.textContent=session.name?'Signed in as '+session.name:'Signed in';signIn.hidden=true;signOut.hidden=false;
   if(location.pathname===new URL('website-admin.html',root).pathname&&['rabbi','administrator','torah-author','president','secretary','board'].includes(session.role))location.replace(new URL('admin/index.html',root).href);
  }catch{
   if(version!==revision)return;
   identity.textContent='Unable to verify sign-in';signIn.hidden=true;signOut.hidden=false;
  }
 }
 signOut.onclick=async()=>{
  signOut.disabled=true;
  try{await (await sessionApi()).logout();location.reload()}
  catch(e){identity.textContent=e.message;signOut.disabled=false}
 };
 window.addEventListener('cti:session-changed',refresh);
 window.addEventListener('storage',e=>{
  if(e.key!==key&&e.key!==null)return;
  // An explicit account change in another tab must also clear private editors in this tab.
  if(e.oldValue&&e.oldValue!==e.newValue){location.reload();return}
  refresh();
 });
 window.addEventListener('pageshow',e=>{if(e.persisted)refresh()});
 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',refresh,{once:true});
 else refresh();
})();
