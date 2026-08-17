// Servidor sem dependências externas: Node.js 22+ (inclui node:sqlite).
const http=require("node:http"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
const {DatabaseSync}=require("node:sqlite");
const PORT=Number(process.env.PORT||3000),ROOT=__dirname,OWNER_EMAIL="lf1105111@gmail.com",SESSION_TTL_MS=1000*60*60*12;
const sql=new DatabaseSync(process.env.RNG_DB_PATH||path.join(ROOT,"rng-provas.db"));
sql.exec(`CREATE TABLE IF NOT EXISTS users (
 id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,
 role TEXT NOT NULL DEFAULT 'membro', level INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL, last_login TEXT, login_count INTEGER NOT NULL DEFAULT 0
)`);
// Mantém uma trilha centralizada dos eventos de conta sem guardar senhas em texto puro.
sql.exec(`CREATE TABLE IF NOT EXISTS member_events (
 id TEXT PRIMARY KEY, user_id TEXT NOT NULL, event_type TEXT NOT NULL CHECK(event_type IN ('cadastro','login')),
 occurred_at TEXT NOT NULL
)`);
sql.exec(`CREATE TABLE IF NOT EXISTS sessions (
 token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TEXT NOT NULL,
 created_at TEXT NOT NULL
)`);
const json=(res,status,value,headers={})=>{res.writeHead(status,{"Content-Type":"application/json; charset=utf-8",...headers});res.end(JSON.stringify(value))};
const hash=pass=>crypto.scryptSync(pass,"rng-provas-password-v1",64).toString("hex");
const tokenHash=token=>crypto.createHash("sha256").update(token).digest("hex");
const clean=row=>row&&({id:row.id,name:row.name,email:row.email,role:row.role,level:row.level,createdAt:row.created_at,lastLogin:row.last_login,loginCount:row.login_count});
const role=r=>["membro","treinador","dono"].includes(String(r).toLowerCase())?String(r).toLowerCase():"membro";
const userById=id=>sql.prepare("SELECT * FROM users WHERE id=?").get(id);
const userByEmail=email=>sql.prepare("SELECT * FROM users WHERE lower(email)=lower(?)").get(email);
const recordMemberEvent=(userId,eventType,occurredAt=new Date().toISOString())=>sql.prepare("INSERT INTO member_events (id,user_id,event_type,occurred_at) VALUES (?,?,?,?)").run(crypto.randomUUID(),userId,eventType,occurredAt);
const cookieValue=(req,name)=>String(req.headers.cookie||"").split(";").map(v=>v.trim()).find(v=>v.startsWith(`${name}=`))?.slice(name.length+1);
function startSession(userId){
 const token=crypto.randomBytes(32).toString("base64url"),now=new Date(),expiresAt=new Date(now.getTime()+SESSION_TTL_MS).toISOString();
 sql.prepare("DELETE FROM sessions WHERE expires_at<=?").run(now.toISOString());
 sql.prepare("INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)").run(tokenHash(token),userId,expiresAt,now.toISOString());
 return token;
}
const sessionHeaders=token=>({"Set-Cookie":`rng_session=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS/1000)}`});
const clearSessionHeaders={"Set-Cookie":"rng_session=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0"};
function sessionUser(req){
 const token=cookieValue(req,"rng_session");if(!token)return null;
 const session=sql.prepare("SELECT user_id FROM sessions WHERE token_hash=? AND expires_at>? ").get(tokenHash(token),new Date().toISOString());
 return session&&userById(session.user_id);
}
function body(req){return new Promise((resolve,reject)=>{let text="",tooLarge=false;req.on("data",c=>{if(tooLarge)return;text+=c;if(text.length>1e6){tooLarge=true;reject(new Error("Payload excede o limite."))}});req.on("end",()=>{if(tooLarge)return;try{resolve(text?JSON.parse(text):{})}catch{reject(new Error("JSON inválido."))}});req.on("error",reject)})}
function saveUser({id=crypto.randomUUID(),name,email,pass,level=1,role:requested="membro",createdAt=new Date().toISOString(),lastLogin=null,loginCount=0}){
 const owner=String(email).toLowerCase()===OWNER_EMAIL,existing=userByEmail(email),userRole=owner?"dono":role(requested);
 if(existing)return clean(existing);
 sql.prepare("INSERT INTO users (id,name,email,password_hash,role,level,created_at,last_login,login_count) VALUES (?,?,?,?,?,?,?,?,?)").run(id,name,email.toLowerCase(),hash(pass),userRole,owner?100:Number(level)||1,createdAt,lastLogin,Number(loginCount)||0);
 return clean(userById(id));
}
async function api(req,res,url){
 let data;try{data=await body(req)}catch{return json(res,400,{error:"Dados inválidos."})}
 if(req.method==="POST"&&url.pathname==="/api/auth/register"){
   const name=String(data.name||"").trim(),email=String(data.email||"").trim().toLowerCase(),pass=String(data.pass||"");
   if(!name||name.length>80||!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>160||pass.length<4)return json(res,400,{error:"Preencha nome, e-mail e senha válida."});
   if(userByEmail(email))return json(res,409,{error:"E-mail já cadastrado."});
   // Cadastro e login são eventos diferentes: uma conta nova começa sem acesso registrado.
   const user=saveUser({name,email,pass});recordMemberEvent(user.id,"cadastro");
   return json(res,201,{user},sessionHeaders(startSession(user.id)));
 }
 if(req.method==="POST"&&url.pathname==="/api/auth/login"){
   const login=String(data.login||"").trim(),pass=String(data.pass||"");
   const row=sql.prepare("SELECT * FROM users WHERE lower(email)=lower(?) OR lower(name)=lower(?) LIMIT 1").get(login,login);
   const actual=row&&Buffer.from(row.password_hash,"hex"),candidate=Buffer.from(hash(pass),"hex");
   if(!row||actual.length!==candidate.length||!crypto.timingSafeEqual(actual,candidate))return json(res,401,{error:"Usuário/e-mail ou senha incorretos."});
   const now=new Date().toISOString();sql.prepare("UPDATE users SET last_login=?, login_count=login_count+1 WHERE id=?").run(now,row.id);recordMemberEvent(row.id,"login",now);
   return json(res,200,{user:clean(userById(row.id))},sessionHeaders(startSession(row.id)));
 }
 if(req.method==="GET"&&url.pathname==="/api/auth/me"){
   const user=sessionUser(req);if(!user)return json(res,401,{error:"Sessão não encontrada. Faça login novamente."});
   return json(res,200,{user:clean(user)});
 }
 if(req.method==="POST"&&url.pathname==="/api/auth/logout"){
   const token=cookieValue(req,"rng_session");if(token)sql.prepare("DELETE FROM sessions WHERE token_hash=?").run(tokenHash(token));
   return json(res,200,{ok:true},clearSessionHeaders);
 }
 if(req.method==="POST"&&url.pathname==="/api/users/import"){
   for(const u of Array.isArray(data.users)?data.users:[]){
     const name=String(u?.name||"").trim(),email=String(u?.email||"").trim().toLowerCase(),pass=String(u?.pass||"");
     if(name&&name.length<=80&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)&&email.length<=160&&pass.length>=4&&!userByEmail(email)){
       // Dados antigos só podem virar MEMBRO; cargos continuam sendo concedidos pela gestão.
       const user=saveUser({id:typeof u.id==="string"&&u.id?u.id:undefined,name,email,pass,role:"membro",level:1});
       recordMemberEvent(user.id,"cadastro",user.createdAt);
     }
   }
   return json(res,200,{ok:true});
 }
 if(req.method==="GET"&&url.pathname==="/api/users"){
   const actor=sessionUser(req);if(!actor||!["treinador","dono"].includes(actor.role))return json(res,403,{error:"Acesso restrito."});
   const rows=sql.prepare("SELECT * FROM users ORDER BY name COLLATE NOCASE").all().map(clean);
   const summary=sql.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN last_login IS NOT NULL THEN 1 ELSE 0 END) AS logged_in FROM users").get();
   return json(res,200,{users:rows,summary:{total:Number(summary.total)||0,loggedIn:Number(summary.logged_in)||0}});
 }
 const match=url.pathname.match(/^\/api\/users\/([^/]+)\/role$/);
 if(req.method==="PUT"&&match){
   const actor=sessionUser(req),target=userById(decodeURIComponent(match[1])),next=role(data.role);
   if(!actor||!target||!["treinador","dono"].includes(actor.role))return json(res,403,{error:"Acesso restrito."});
   if(String(target.email).toLowerCase()===OWNER_EMAIL)return json(res,403,{error:"O Dono Principal não pode ter o cargo alterado."});
   if(actor.role!=="dono"&&(next!=="treinador"||target.role==="dono"))return json(res,403,{error:"Treinadores só podem conceder Treinador e não alteram Donos."});
   sql.prepare("UPDATE users SET role=?, level=CASE WHEN ?='dono' THEN 100 ELSE level END WHERE id=?").run(next,next,target.id);
   return json(res,200,{user:clean(userById(target.id))});
 }
 const resetMatch=url.pathname.match(/^\/api\/users\/([^/]+)\/password$/);
 if(req.method==="PUT"&&resetMatch){
   const actor=sessionUser(req),target=userById(decodeURIComponent(resetMatch[1])),newPass=String(data.newPass||"");
   if(!actor||actor.role!=="dono"||!target)return json(res,403,{error:"Apenas o Dono pode redefinir senhas."});
   if(target.role==="dono"&&target.id!==actor.id)return json(res,403,{error:"Um Dono só pode redefinir a própria senha."});
   if(newPass.length<4)return json(res,400,{error:"A nova senha precisa ter pelo menos 4 caracteres."});
   sql.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hash(newPass),target.id);
   sql.prepare("DELETE FROM sessions WHERE user_id=?").run(target.id);
   // Quando o próprio Dono troca a senha, ele continua conectado com uma sessão nova.
   const headers=target.id===actor.id?sessionHeaders(startSession(target.id)):{};
   return json(res,200,{user:clean(userById(target.id))},headers);
 }
 return json(res,404,{error:"Rota não encontrada."});
}
const types={".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8"};
http.createServer((req,res)=>{const url=new URL(req.url,`http://${req.headers.host}`);if(url.pathname.startsWith("/api/"))return api(req,res,url);const file=path.resolve(ROOT,url.pathname==="/"?"index.html":"."+url.pathname);if((file!==ROOT&&!file.startsWith(ROOT+path.sep))||!fs.existsSync(file))return res.writeHead(404).end("Não encontrado");res.writeHead(200,{"Content-Type":types[path.extname(file)]||"application/octet-stream"});fs.createReadStream(file).pipe(res)}).listen(PORT,()=>console.log(`RNG disponível em http://localhost:${PORT}`));
