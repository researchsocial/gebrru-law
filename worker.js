const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const STATUSES = ['received','screening','consultation','active','waiting_client','court_filed','hearing','judgment','closed','declined'];
const STATUS_LABELS = {received:'Request received',screening:'Initial screening',consultation:'Consultation pending',active:'Matter accepted / active',waiting_client:'Awaiting client information',court_filed:'Filed at court',hearing:'Hearing / proceedings',judgment:'Decision / judgment',closed:'Closed',declined:'Not accepted'};
const json = (data, status=200) => new Response(JSON.stringify(data), {status,headers:JSON_HEADERS});
const clean = (v,max=500) => String(v ?? '').trim().replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g,'').slice(0,max);
const uuid = () => crypto.randomUUID();
function refCode(){ return 'GLO-' + new Date().getUTCFullYear() + '-' + crypto.randomUUID().replace(/-/g,'').slice(0,8).toUpperCase(); }
async function digest(value){const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));return [...new Uint8Array(bytes)].map(x=>x.toString(16).padStart(2,'0')).join('');}
function sameOrigin(request){const origin=request.headers.get('Origin');return !origin || origin===new URL(request.url).origin;}
async function accessIdentity(request, env){
  const token=request.headers.get('Cf-Access-Jwt-Assertion');
  if(!token || !env.CF_ACCESS_TEAM_DOMAIN || !env.CF_ACCESS_AUD) return null;
  const [h,p,s]=token.split('.'); if(!s) return null;
  let header,payload; try{header=JSON.parse(atob(h.replace(/-/g,'+').replace(/_/g,'/')));payload=JSON.parse(atob(p.replace(/-/g,'+').replace(/_/g,'/')))}catch{return null}
  if(header.alg!=='RS256' || !(Array.isArray(payload.aud) ? payload.aud.includes(env.CF_ACCESS_AUD) : payload.aud===env.CF_ACCESS_AUD) || payload.iss!==`https://${env.CF_ACCESS_TEAM_DOMAIN}` || !payload.exp || payload.exp*1000<Date.now()) return null;
  try{
    const jwks=await fetch(`https://${env.CF_ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`,{cf:{cacheTtl:300}}).then(r=>r.json());
    const jwk=jwks.keys.find(k=>k.kid===header.kid); if(!jwk)return null;
    const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    const sig=Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
    const valid=await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,sig,new TextEncoder().encode(`${h}.${p}`));
    return valid ? clean(payload.email,180) : null;
  }catch{return null;}
}
async function rateLimit(request,env){
  const ip=request.headers.get('CF-Connecting-IP')||'unknown'; const key=await digest(ip); const now=Math.floor(Date.now()/60000); const bucket=`${key}:${now}`;
  await env.DB.prepare('INSERT INTO rate_limits(bucket, hits, expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET hits=hits+1').bind(bucket,(now+20)*60).run();
  const row=await env.DB.prepare('SELECT hits FROM rate_limits WHERE bucket=?').bind(bucket).first();
  if(now%10===0) await env.DB.prepare('DELETE FROM rate_limits WHERE expires_at < ?').bind(now*60).run();
  return (row?.hits||0)<=5;
}
async function intake(request,env){
  if(!env.DB) return json({error:'The office case database is not configured yet. Please contact the office by phone.'},503);
  if(!sameOrigin(request)) return json({error:'Origin not allowed'},403);
  if(Number(request.headers.get('Content-Length')||0)>12000) return json({error:'Request too large'},413);
  if(!await rateLimit(request,env)) return json({error:'Too many requests. Please try again later.'},429);
  let data; try{data=await request.json()}catch{return json({error:'Invalid request'},400)}
  const name=clean(data.name,80), phone=clean(data.phone,30), phoneLast4=phone.replace(/\D/g,'').slice(-4), email=clean(data.email,120), matter=clean(data.matter,80), stage=clean(data.stage,60), court=clean(data.court,120), deadline=clean(data.deadline,100), message=clean(data.message,700);
  if(name.length<2 || phone.replace(/\D/g,'').length<7 || phoneLast4.length!==4 || !matter || !stage || message.length<5 || data.consent!==true) return json({error:'Please complete all required fields and accept the privacy notice.'},400);
  if(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json({error:'Please enter a valid email address.'},400);
  const ref=refCode(), id=uuid(), now=new Date().toISOString();
  await env.DB.prepare(`INSERT INTO cases(id,reference,name,phone,phone_last4,email,matter,stage,court_info,deadline,message,status,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).bind(id,ref,name,phone,phoneLast4,email||null,matter,stage,court||null,deadline||null,message,'received',now,now).run();
  await env.DB.prepare('INSERT INTO case_events(id,case_id,event_type,description,actor,created_at) VALUES(?,?,?,?,?,?)').bind(uuid(),id,'created','Initial enquiry received','system',now).run();
  return json({ok:true,reference:ref,status:'received',statusLabel:STATUS_LABELS.received,message:'Your request has been securely received. Keep this reference number for status tracking.'},201);
}
async function track(request,env){
  if(!env.DB) return json({error:'The case tracking service is temporarily unavailable. Please contact the office.'},503);
  if(!await rateLimit(request,env)) return json({error:'Too many requests. Please try again later.'},429);
  const u=new URL(request.url), ref=clean(u.searchParams.get('ref'),30).toUpperCase(), last4=clean(u.searchParams.get('phone'),4);
  if(!/^GLO-\d{4}-[A-F0-9]{8}$/.test(ref)||!/^\d{4}$/.test(last4)) return json({error:'Enter a valid reference and the last four digits of your phone number.'},400);
  const row=await env.DB.prepare('SELECT reference,status,next_date,created_at,updated_at FROM cases WHERE reference=? AND phone_last4=?').bind(ref,last4).first();
  if(!row) return json({error:'No matching request was found. Check the reference and phone digits.'},404);
  const events=await env.DB.prepare('SELECT description,created_at FROM case_events WHERE case_id=(SELECT id FROM cases WHERE reference=?) AND is_client_visible=1 ORDER BY created_at DESC LIMIT 20').bind(ref).all();
  return json({reference:row.reference,status:row.status,statusLabel:STATUS_LABELS[row.status]||'In progress',nextDate:row.next_date,createdAt:row.created_at,updatedAt:row.updated_at,events:events.results||[]});
}
async function adminApi(request,env,email){
  const url=new URL(request.url), path=url.pathname;
  if(request.method==='GET' && path==='/api/admin/summary'){
    const [total,active,newRequests,closed,recent] = await Promise.all([
      env.DB.prepare('SELECT COUNT(*) AS n FROM cases').first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM cases WHERE status NOT IN ('closed','declined')").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM cases WHERE status IN ('received','screening')").first(),
      env.DB.prepare("SELECT COUNT(*) AS n FROM cases WHERE status='closed'").first(),
      env.DB.prepare('SELECT reference,name,status,created_at FROM cases ORDER BY created_at DESC LIMIT 6').all()
    ]);
    const byStatus=await env.DB.prepare('SELECT status,COUNT(*) AS count FROM cases GROUP BY status').all();
    return json({total:total?.n||0,active:active?.n||0,newRequests:newRequests?.n||0,closed:closed?.n||0,byStatus:byStatus.results||[],recent:recent.results||[]});
  }
  if(request.method==='GET' && path==='/api/admin/cases'){
    const q=clean(url.searchParams.get('q'),80), status=clean(url.searchParams.get('status'),30), page=Math.max(0,Math.min(1000,Number(url.searchParams.get('page'))||0));
    let where=' WHERE 1=1', args=[];
    if(STATUSES.includes(status)){where+=' AND status=?';args.push(status)}
    if(q){where+=' AND (instr(lower(reference),lower(?))>0 OR instr(lower(name),lower(?))>0 OR instr(phone,?)>0)';args.push(q,q,q)}
    const rows=await env.DB.prepare('SELECT id,reference,name,phone,email,matter,stage,court_info,deadline,message,status,assigned_to,created_at,updated_at FROM cases'+where+' ORDER BY created_at DESC LIMIT 50 OFFSET ?').bind(...args,page*50).all();
    const count=await env.DB.prepare('SELECT COUNT(*) AS n FROM cases'+where).bind(...args).first();
    return json({cases:rows.results||[],total:count?.n||0,page,hasMore:(page+1)*50<(count?.n||0),statuses:STATUSES.map(value=>({value,label:STATUS_LABELS[value]}))});
  }
  if(request.method==='GET' && path==='/api/admin/agenda'){
    const from=clean(url.searchParams.get('from'),10), to=clean(url.searchParams.get('to'),10);
    let sql='SELECT * FROM appointments', args=[];
    if(from && to){sql+=' WHERE appointment_date BETWEEN ? AND ?';args.push(from,to)}
    sql+=' ORDER BY appointment_date ASC, appointment_time ASC LIMIT 300';
    const rows=await env.DB.prepare(sql).bind(...args).all();
    return json({appointments:rows.results||[]});
  }
  if(request.method==='POST' && path==='/api/admin/agenda'){
    if(!sameOrigin(request))return json({error:'Origin not allowed'},403);
    let data;try{data=await request.json()}catch{return json({error:'Invalid request'},400)}
    const title=clean(data.title,160), client=clean(data.clientName,120), ref=clean(data.caseReference,40), date=clean(data.date,10), time=clean(data.time,5), location=clean(data.location,180), notes=clean(data.notes,1200);
    if(title.length<2 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || (time && !/^\d{2}:\d{2}$/.test(time)))return json({error:'Enter a title and valid appointment date/time.'},400);
    const id=uuid(), now=new Date().toISOString();
    await env.DB.prepare('INSERT INTO appointments(id,title,client_name,case_reference,appointment_date,appointment_time,location,notes,status,created_by,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)').bind(id,title,client||null,ref||null,date,time||null,location||null,notes||null,'scheduled',email,now,now).run();
    await env.DB.prepare('INSERT INTO audit_log(id,actor,action,entity_id,created_at) VALUES(?,?,?,?,?)').bind(uuid(),email,'agenda.create',id,now).run();
    return json({ok:true,id},201);
  }
  const agendaMatch=path.match(/^\/api\/admin\/agenda\/([0-9a-f-]+)$/i);
  if(agendaMatch && request.method==='PATCH'){
    if(!sameOrigin(request))return json({error:'Origin not allowed'},403);
    let data;try{data=await request.json()}catch{return json({error:'Invalid request'},400)}
    const title=clean(data.title,160), client=clean(data.clientName,120), ref=clean(data.caseReference,40), date=clean(data.date,10), time=clean(data.time,5), location=clean(data.location,180), notes=clean(data.notes,1200), status=clean(data.status,20);
    if(title.length<2 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || (time && !/^\d{2}:\d{2}$/.test(time)) || !['scheduled','completed','cancelled'].includes(status))return json({error:'Invalid appointment details.'},400);
    const now=new Date().toISOString();
    const result=await env.DB.prepare('UPDATE appointments SET title=?,client_name=?,case_reference=?,appointment_date=?,appointment_time=?,location=?,notes=?,status=?,updated_at=? WHERE id=?').bind(title,client||null,ref||null,date,time||null,location||null,notes||null,status,now,agendaMatch[1]).run();
    if(!result.meta?.changes)return json({error:'Appointment not found'},404);
    await env.DB.prepare('INSERT INTO audit_log(id,actor,action,entity_id,created_at) VALUES(?,?,?,?,?)').bind(uuid(),email,'agenda.update',agendaMatch[1],now).run();
    return json({ok:true});
  }
  if(agendaMatch && request.method==='DELETE'){
    if(!sameOrigin(request))return json({error:'Origin not allowed'},403);
    const result=await env.DB.prepare('DELETE FROM appointments WHERE id=?').bind(agendaMatch[1]).run();
    if(!result.meta?.changes)return json({error:'Appointment not found'},404);
    await env.DB.prepare('INSERT INTO audit_log(id,actor,action,entity_id,created_at) VALUES(?,?,?,?,?)').bind(uuid(),email,'agenda.delete',agendaMatch[1],new Date().toISOString()).run();
    return json({ok:true});
  }
  const match=path.match(/^\/api\/admin\/cases\/([0-9a-f-]+)$/i);
  if(match && request.method==='GET'){
    const row=await env.DB.prepare('SELECT * FROM cases WHERE id=?').bind(match[1]).first();
    if(!row)return json({error:'Case not found'},404);
    const events=await env.DB.prepare('SELECT event_type,description,actor,is_client_visible,created_at FROM case_events WHERE case_id=? ORDER BY created_at DESC LIMIT 100').bind(match[1]).all();
    return json({case:row,events:events.results||[]});
  }
  if(match && request.method==='PATCH'){
    if(!sameOrigin(request))return json({error:'Origin not allowed'},403);
    let data;try{data=await request.json()}catch{return json({error:'Invalid request'},400)}
    const status=clean(data.status,30), note=clean(data.note,1000), assigned=clean(data.assignedTo,180), nextDate=clean(data.nextDate,10);
    if(nextDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDate))return json({error:'Invalid date'},400);
    if(!STATUSES.includes(status))return json({error:'Invalid status'},400);
    const now=new Date().toISOString();
    const before=await env.DB.prepare('SELECT status FROM cases WHERE id=?').bind(match[1]).first();
    if(!before)return json({error:'Case not found'},404);
    await env.DB.prepare('UPDATE cases SET status=?,assigned_to=?,next_date=?,updated_at=? WHERE id=?').bind(status,assigned||null,nextDate||null,now,match[1]).run();
    if(before.status!==status)await env.DB.prepare('INSERT INTO case_events(id,case_id,event_type,description,actor,is_client_visible,created_at) VALUES(?,?,?,?,?,?,?)').bind(uuid(),match[1],'status',`Status updated: ${STATUS_LABELS[status]}`,'admin:'+email,1,now).run();
    if(note)await env.DB.prepare('INSERT INTO case_events(id,case_id,event_type,description,actor,is_client_visible,created_at) VALUES(?,?,?,?,?,?,?)').bind(uuid(),match[1],'note',note,'admin:'+email,data.clientVisible===true?1:0,now).run();
    await env.DB.prepare('INSERT INTO audit_log(id,actor,action,entity_id,created_at) VALUES(?,?,?,?,?)').bind(uuid(),email,'case.update',match[1],now).run();
    return json({ok:true,status,statusLabel:STATUS_LABELS[status]});
  }
  return json({error:'Not found'},404);
}
export default {
 async fetch(request,env){
  const url=new URL(request.url), path=url.pathname;
  try{
   if(path==='/admin' || path==='/admin/'){
     const email=await accessIdentity(request,env);
     if(!email)return new Response('Administrator access required. Sign in through the office Cloudflare Access portal.',{status:401,headers:{'content-type':'text/plain; charset=utf-8','cache-control':'no-store'}});
     return env.ASSETS.fetch(new Request(new URL('/admin.html',request.url),request));
   }
   if(path==='/api/health'){
     if(!env.DB) return json({ok:false,service:'Gebrru Law Office API',database:'not_configured'},503);
     try{await env.DB.prepare('SELECT next_date FROM cases LIMIT 1').first();return json({ok:true,service:'Gebrru Law Office API',database:'connected'});}
     catch{return json({ok:false,service:'Gebrru Law Office API',database:'migration_required'},503);}
   }
   if(path==='/api/intake' && request.method==='POST')return await intake(request,env);
   if(path==='/api/track' && request.method==='GET')return await track(request,env);
   if(path.startsWith('/api/admin/')){
     const email=await accessIdentity(request,env); if(!email)return json({error:'Administrator access required. Sign in through the office Cloudflare Access portal.'},401);
     if(!env.DB)return json({error:'Database is not configured'},503);
     return await adminApi(request,env,email);
   }
   return env.ASSETS.fetch(request);
  }catch(error){console.error('API error',error);return json({error:'A server error occurred. Please contact the office.'},500)}
 }
};
