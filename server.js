// Servidor sem dependências externas: Node.js 22+ (inclui node:sqlite).
const http=require("node:http"),fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto"),tls=require("node:tls");
const {DatabaseSync}=require("node:sqlite");
const PORT=Number(process.env.PORT||3000),ROOT=__dirname,OWNER_EMAIL="lf1105111@gmail.com",SESSION_TTL_MS=1000*60*60*12;
const SMTP_HOST=process.env.SMTP_HOST||"smtp.gmail.com",SMTP_PORT=Number(process.env.SMTP_PORT||465),SMTP_USER=process.env.SMTP_USER||process.env.GMAIL_USER||"",SMTP_PASS=process.env.SMTP_PASS||process.env.GMAIL_APP_PASSWORD||"";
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
sql.exec(`CREATE TABLE IF NOT EXISTS exams (
 id TEXT PRIMARY KEY, title TEXT NOT NULL, level INTEGER NOT NULL, points INTEGER NOT NULL,
 questions_json TEXT NOT NULL, created_by TEXT NOT NULL, published INTEGER NOT NULL DEFAULT 1,
 created_at TEXT NOT NULL, updated_at TEXT NOT NULL
)`);
sql.exec(`CREATE TABLE IF NOT EXISTS exam_results (
 id TEXT PRIMARY KEY, exam_id TEXT NOT NULL, user_id TEXT NOT NULL,
 correct INTEGER NOT NULL, errors INTEGER NOT NULL, score INTEGER NOT NULL,
 completed_at TEXT NOT NULL, UNIQUE(exam_id,user_id)
)`);
sql.exec(`CREATE TABLE IF NOT EXISTS password_reset_codes (
 email TEXT PRIMARY KEY, code_hash TEXT NOT NULL, expires_at TEXT NOT NULL,
 requested_at TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0
)`);
const json=(res,status,value,headers={})=>{res.writeHead(status,{"Content-Type":"application/json; charset=utf-8",...headers});res.end(JSON.stringify(value))};
const hash=pass=>crypto.scryptSync(pass,"rng-provas-password-v1",64).toString("hex");
const tokenHash=token=>crypto.createHash("sha256").update(token).digest("hex");
const resetCodeHash=(email,code)=>crypto.createHash("sha256").update(`${String(email).toLowerCase()}|${code}|rng-password-reset-v1`).digest("hex");
const clean=row=>row&&({id:row.id,name:row.name,email:row.email,role:row.role,level:row.level,createdAt:row.created_at,lastLogin:row.last_login,loginCount:row.login_count});
const role=r=>["membro","treinador","dono"].includes(String(r).toLowerCase())?String(r).toLowerCase():"membro";
const userById=id=>sql.prepare("SELECT * FROM users WHERE id=?").get(id);
const userByEmail=email=>sql.prepare("SELECT * FROM users WHERE lower(email)=lower(?)").get(email);
const examById=id=>sql.prepare("SELECT * FROM exams WHERE id=?").get(id);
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
const emailIsValid=email=>/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email||""));
const mailIsConfigured=()=>Boolean(SMTP_USER&&SMTP_PASS&&SMTP_PORT===465);
function smtpResponse(socket){return new Promise((resolve,reject)=>{let buffer="";const cleanup=()=>{socket.off("data",onData);socket.off("error",onError)};const onError=error=>{cleanup();reject(error)};const onData=chunk=>{buffer+=chunk.toString("utf8");const lines=buffer.trimEnd().split(/\r?\n/),last=lines[lines.length-1];if(/^\d{3} /.test(last)){cleanup();resolve({code:Number(last.slice(0,3)),text:buffer})}};socket.on("data",onData);socket.once("error",onError)})}
async function smtpCommand(socket,command,accepted=[250]){socket.write(`${command}\r\n`);const response=await smtpResponse(socket);if(!accepted.includes(response.code))throw new Error(`Servidor de e-mail recusou a solicitação (${response.code}).`);return response}
async function sendResetEmail(to,code){
 if(!mailIsConfigured())throw new Error("Envio de e-mail não configurado.");
 const socket=tls.connect({host:SMTP_HOST,port:SMTP_PORT,servername:SMTP_HOST});socket.setTimeout(15000,()=>socket.destroy(new Error("Tempo esgotado ao enviar e-mail.")));
 try{
   await new Promise((resolve,reject)=>{socket.once("secureConnect",resolve);socket.once("error",reject)});
   const greeting=await smtpResponse(socket);if(greeting.code!==220)throw new Error("Não foi possível conectar ao servidor de e-mail.");
   await smtpCommand(socket,"EHLO rng-sistema");await smtpCommand(socket,"AUTH LOGIN",[334]);await smtpCommand(socket,Buffer.from(SMTP_USER).toString("base64"),[334]);await smtpCommand(socket,Buffer.from(SMTP_PASS).toString("base64"),[235]);
   await smtpCommand(socket,`MAIL FROM:<${SMTP_USER}>`);await smtpCommand(socket,`RCPT TO:<${to}>`);await smtpCommand(socket,"DATA",[354]);
   const message=`To: ${to}\r\nFrom: RNG Sistema de Provas <${SMTP_USER}>\r\nSubject: Codigo para redefinir sua senha RNG\r\nMIME-Version: 1.0\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nSeu codigo de recuperacao e: ${code}\r\n\r\nEle expira em 15 minutos. Se voce nao solicitou a troca, ignore este e-mail.\r\n`;
   socket.write(`${message.replace(/\n/g,"\r\n").replace(/\r\r\n/g,"\r\n")}\r\n.\r\n`);const accepted=await smtpResponse(socket);if(accepted.code!==250)throw new Error("O servidor de e-mail não aceitou a mensagem.");
   socket.end("QUIT\r\n");
 }catch(error){socket.destroy();throw error}
}
function body(req){return new Promise((resolve,reject)=>{let text="",tooLarge=false;req.on("data",c=>{if(tooLarge)return;text+=c;if(text.length>1e6){tooLarge=true;reject(new Error("Payload excede o limite."))}});req.on("end",()=>{if(tooLarge)return;try{resolve(text?JSON.parse(text):{})}catch{reject(new Error("JSON inválido."))}});req.on("error",reject)})}
function saveUser({id=crypto.randomUUID(),name,email,pass,level=1,role:requested="membro",createdAt=new Date().toISOString(),lastLogin=null,loginCount=0}){
 const owner=String(email).toLowerCase()===OWNER_EMAIL,existing=userByEmail(email),userRole=owner?"dono":role(requested);
 if(existing)return clean(existing);
 sql.prepare("INSERT INTO users (id,name,email,password_hash,role,level,created_at,last_login,login_count) VALUES (?,?,?,?,?,?,?,?,?)").run(id,name,email.toLowerCase(),hash(pass),userRole,owner?100:Number(level)||1,createdAt,lastLogin,Number(loginCount)||0);
 return clean(userById(id));
}
function validExam(data){
 const title=String(data?.title||"").trim(),level=Number(data?.level),points=Number(data?.points),rawQuestions=Array.isArray(data?.questions)?data.questions:[];
 if(!title||title.length>160||!Number.isInteger(level)||level<1||level>100||!Number.isInteger(points)||points<1||points>100000||rawQuestions.length!==10)return null;
 const questions=[];
 for(let i=0;i<rawQuestions.length;i++){
   const raw=rawQuestions[i]||{},text=String(raw.text||"").trim(),options=Array.isArray(raw.options)?raw.options.map(option=>String(option||"").trim()):[],answer=Number(raw.answer);
   if(!text||text.length>1000||options.length!==4||options.some(option=>!option||option.length>500)||!Number.isInteger(answer)||answer<0||answer>3)return null;
   questions.push({number:i+1,text,options,answer});
 }
 return {title,level,points,questions};
}
function examClean(row,includeAnswers){
 if(!row)return null;let questions=[];try{questions=JSON.parse(row.questions_json)}catch{}
 if(!includeAnswers)questions=questions.map(({answer,...question})=>question);
 return {id:row.id,title:row.title,level:row.level,points:row.points,questions,createdBy:row.created_by,published:Boolean(row.published),createdAt:row.created_at,updatedAt:row.updated_at};
}
const cleanResult=row=>row&&({id:row.id,userId:row.user_id,examId:row.exam_id,correct:row.correct,errors:row.errors,score:row.score,date:row.completed_at,userName:row.user_name,examTitle:row.exam_title,examLevel:row.exam_level});
const resultRowsFor=actor=>sql.prepare(["treinador","dono"].includes(actor.role)?"SELECT r.*,u.name AS user_name,e.title AS exam_title,e.level AS exam_level FROM exam_results r LEFT JOIN users u ON u.id=r.user_id LEFT JOIN exams e ON e.id=r.exam_id ORDER BY r.completed_at DESC":"SELECT r.*,u.name AS user_name,e.title AS exam_title,e.level AS exam_level FROM exam_results r LEFT JOIN users u ON u.id=r.user_id LEFT JOIN exams e ON e.id=r.exam_id WHERE r.user_id=? ORDER BY r.completed_at DESC").all(...(["treinador","dono"].includes(actor.role)?[]:[actor.id]));
function insertExam({id=crypto.randomUUID(),title,level,points,questions,createdBy,published=true}){
 const now=new Date().toISOString();sql.prepare("INSERT INTO exams (id,title,level,points,questions_json,created_by,published,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?)").run(id,title,level,points,JSON.stringify(questions),createdBy,published?1:0,now,now);
 return examById(id);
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
 if(req.method==="POST"&&url.pathname==="/api/auth/password-reset/request"){
   const email=String(data.email||"").trim().toLowerCase();
   if(!emailIsValid(email))return json(res,400,{error:"Informe um e-mail válido."});
   if(!mailIsConfigured())return json(res,503,{error:"A recuperação por e-mail ainda não foi configurada no servidor."});
   const user=userByEmail(email);if(!user)return json(res,200,{ok:true,message:"Se existir uma conta com este e-mail, o código será enviado."});
   const now=Date.now(),existing=sql.prepare("SELECT requested_at FROM password_reset_codes WHERE email=?").get(email);
   if(existing&&now-Date.parse(existing.requested_at)<60000)return json(res,429,{error:"Aguarde um minuto antes de solicitar outro código."});
   const code=String(crypto.randomInt(100000,1000000)),requestedAt=new Date(now).toISOString(),expiresAt=new Date(now+15*60*1000).toISOString();
   sql.prepare("INSERT OR REPLACE INTO password_reset_codes (email,code_hash,expires_at,requested_at,attempts) VALUES (?,?,?,?,0)").run(email,resetCodeHash(email,code),expiresAt,requestedAt);
   try{await sendResetEmail(email,code)}catch(error){sql.prepare("DELETE FROM password_reset_codes WHERE email=?").run(email);console.error("Falha ao enviar código de recuperação:",error.message);return json(res,502,{error:"Não foi possível enviar o código agora. Tente novamente mais tarde."})}
   return json(res,200,{ok:true,message:"Se existir uma conta com este e-mail, o código será enviado."});
 }
 if(req.method==="POST"&&url.pathname==="/api/auth/password-reset/confirm"){
   const email=String(data.email||"").trim().toLowerCase(),code=String(data.code||"").trim(),newPass=String(data.newPass||"");
   if(!emailIsValid(email)||!/^\d{6}$/.test(code)||newPass.length<4)return json(res,400,{error:"Informe e-mail, código de 6 dígitos e uma senha com pelo menos 4 caracteres."});
   const stored=sql.prepare("SELECT * FROM password_reset_codes WHERE email=?").get(email),now=new Date().toISOString();
   if(!stored||stored.expires_at<=now){if(stored)sql.prepare("DELETE FROM password_reset_codes WHERE email=?").run(email);return json(res,400,{error:"Código inválido ou expirado. Solicite outro código."})}
   if(stored.code_hash!==resetCodeHash(email,code)){
     const attempts=Number(stored.attempts)+1;if(attempts>=5)sql.prepare("DELETE FROM password_reset_codes WHERE email=?").run(email);else sql.prepare("UPDATE password_reset_codes SET attempts=? WHERE email=?").run(attempts,email);
     return json(res,400,{error:"Código inválido ou expirado. Solicite outro código."});
   }
   const user=userByEmail(email);if(!user)return json(res,400,{error:"Código inválido ou expirado. Solicite outro código."});
   sql.prepare("UPDATE users SET password_hash=? WHERE id=?").run(hash(newPass),user.id);sql.prepare("DELETE FROM sessions WHERE user_id=?").run(user.id);sql.prepare("DELETE FROM password_reset_codes WHERE email=?").run(email);
   return json(res,200,{ok:true,message:"Senha alterada com sucesso. Agora faça login."});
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
 if(req.method==="GET"&&url.pathname==="/api/exams"){
   const actor=sessionUser(req);if(!actor)return json(res,401,{error:"Faça login para acessar as provas."});
   const canManage=["treinador","dono"].includes(actor.role),rows=sql.prepare(canManage?"SELECT * FROM exams ORDER BY created_at DESC":"SELECT * FROM exams WHERE published=1 ORDER BY created_at DESC").all();
   return json(res,200,{exams:rows.map(row=>examClean(row,canManage)),results:resultRowsFor(actor).map(cleanResult)});
 }
 if(req.method==="POST"&&url.pathname==="/api/exams/import"){
   const actor=sessionUser(req);if(!actor||!["treinador","dono"].includes(actor.role))return json(res,403,{error:"Acesso restrito."});
   for(const source of Array.isArray(data.exams)?data.exams:[]){
     const exam=validExam(source),id=typeof source?.id==="string"&&source.id?source.id:crypto.randomUUID();
     if(exam&&!examById(id))insertExam({...exam,id,createdBy:actor.id,published:source.published!==false});
   }
   for(const source of Array.isArray(data.results)?data.results:[]){
     const examId=String(source?.examId||""),userId=String(source?.userId||""),correct=Number(source?.correct),errors=Number(source?.errors),score=Number(source?.score);
     if(examById(examId)&&userById(userId)&&Number.isInteger(correct)&&Number.isInteger(errors)&&Number.isFinite(score)&&!sql.prepare("SELECT 1 FROM exam_results WHERE exam_id=? AND user_id=?").get(examId,userId))sql.prepare("INSERT INTO exam_results (id,exam_id,user_id,correct,errors,score,completed_at) VALUES (?,?,?,?,?,?,?)").run(typeof source.id==="string"&&source.id?source.id:crypto.randomUUID(),examId,userId,correct,errors,score,typeof source.date==="string"?source.date:new Date().toISOString());
   }
   return json(res,200,{ok:true});
 }
 if(req.method==="POST"&&url.pathname==="/api/exams"){
   const actor=sessionUser(req),exam=validExam(data);if(!actor||!["treinador","dono"].includes(actor.role))return json(res,403,{error:"Acesso restrito."});
   if(!exam)return json(res,400,{error:"Preencha nome, level, valor e as 10 questões corretamente."});
   return json(res,201,{exam:examClean(insertExam({...exam,createdBy:actor.id}),true)});
 }
 const gradeMatch=url.pathname.match(/^\/api\/exams\/([^/]+)\/grade$/);
 if(req.method==="POST"&&gradeMatch){
   const actor=sessionUser(req),target=examById(decodeURIComponent(gradeMatch[1])),canManage=actor&&["treinador","dono"].includes(actor.role);
   if(!actor||!target||(!canManage&&(!target.published||Number(actor.level)<Number(target.level))))return json(res,403,{error:"Esta prova não está disponível para sua conta."});
   if(sql.prepare("SELECT 1 FROM exam_results WHERE exam_id=? AND user_id=?").get(target.id,actor.id))return json(res,409,{error:"Esta prova já foi realizada por esta pessoa."});
   let questions=[];try{questions=JSON.parse(target.questions_json)}catch{}
   const answers=Array.isArray(data.answers)?data.answers:[];
   if(questions.length!==10||answers.length!==questions.length||answers.some(answer=>!Number.isInteger(Number(answer))||Number(answer)<0||Number(answer)>3))return json(res,400,{error:"Responda todas as questões antes de finalizar."});
   const correct=questions.reduce((total,question,index)=>total+(Number(answers[index])===Number(question.answer)?1:0),0),errors=questions.length-correct;
   const result={id:crypto.randomUUID(),examId:target.id,userId:actor.id,correct,errors,score:correct*Number(target.points),date:new Date().toISOString()};
   sql.prepare("INSERT INTO exam_results (id,exam_id,user_id,correct,errors,score,completed_at) VALUES (?,?,?,?,?,?,?)").run(result.id,result.examId,result.userId,result.correct,result.errors,result.score,result.date);
   return json(res,201,{result});
 }
 const examMatch=url.pathname.match(/^\/api\/exams\/([^/]+)$/);
 if(req.method==="PUT"&&examMatch){
   const actor=sessionUser(req),target=examById(decodeURIComponent(examMatch[1])),exam=validExam(data);if(!actor||!["treinador","dono"].includes(actor.role)||!target)return json(res,403,{error:"Acesso restrito."});
   if(!exam)return json(res,400,{error:"Preencha nome, level, valor e as 10 questões corretamente."});
   sql.prepare("UPDATE exams SET title=?,level=?,points=?,questions_json=?,published=1,updated_at=? WHERE id=?").run(exam.title,exam.level,exam.points,JSON.stringify(exam.questions),new Date().toISOString(),target.id);
   return json(res,200,{exam:examClean(examById(target.id),true)});
 }
 if(req.method==="DELETE"&&examMatch){
   const actor=sessionUser(req),target=examById(decodeURIComponent(examMatch[1]));if(!actor||!["treinador","dono"].includes(actor.role)||!target)return json(res,403,{error:"Acesso restrito."});
   sql.prepare("DELETE FROM exam_results WHERE exam_id=?").run(target.id);sql.prepare("DELETE FROM exams WHERE id=?").run(target.id);return json(res,200,{ok:true});
 }
 const retryMatch=url.pathname.match(/^\/api\/exams\/([^/]+)\/results\/([^/]+)$/);
 if(req.method==="DELETE"&&retryMatch){
   const actor=sessionUser(req),exam=examById(decodeURIComponent(retryMatch[1])),user=userById(decodeURIComponent(retryMatch[2]));
   if(!actor||!exam||!user||!["treinador","dono"].includes(actor.role))return json(res,403,{error:"Acesso restrito."});
   sql.prepare("DELETE FROM exam_results WHERE exam_id=? AND user_id=?").run(exam.id,user.id);return json(res,200,{ok:true});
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
