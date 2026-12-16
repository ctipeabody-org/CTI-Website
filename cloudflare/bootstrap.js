// Safe initial deployment: no production data or credentials.
export default { async fetch(request) { const path = new URL(request.url).pathname; return Response.json(path === '/health' ? {ok:true,service:'CTI institutional backend',mode:'bootstrap'} : {error:'Backend not activated'}, {status:path === '/health' ? 200 : 503,headers:{'cache-control':'no-store'}}); } };
