const $=id=>document.getElementById(id),STORE="rng_provas_v2",SESSION="rng_provas_session",OWNER_EMAIL="lf1105111@gmail.com";
const ROLES=["membro","treinador","dono"];
const API="/api";
const seed=[{id:"seed1",title:"Prova de Exemplo — Level 1",level:1,points:10,questions:[
{text:"Pergunta 1: objetivo do sistema?",options:["Avaliar treinamentos","Alterar level","Apagar cadastros","Nenhuma"],answer:0},
{text:"Pergunta 2: quem pode criar provas?",options:["Membro","Treinador ou Dono","Visitante","Ninguém"],answer:1},
{text:"Pergunta 3: quantas questões tem cada prova?",options:["5","8","10","20"],answer:2},
{text:"Pergunta 4: quem responde cada prova?",options:["Todos juntos","Cada membro individualmente","Somente dono","Somente bot"],answer:1},
{text:"Pergunta 5: quem pode alterar uma prova?",options:["Membro","Treinador ou Dono","Visitante","Qualquer pessoa"],answer:1},
{text:"Pergunta 6: o que define a liberação da prova?",options:["Nome","Level configurado","E-mail","Data de cadastro"],answer:1},
{text:"Pergunta 7: quem pode promover cargos?",options:["Membro","Treinador","Dono","Visitante"],answer:2},
{text:"Pergunta 8: o resultado é individual?",options:["Sim","Não","Somente para dono","Somente para treinador"],answer:0},
{text:"Pergunta 9: o que é contabilizado?",options:["Acertos, erros e pontos","Somente nome","Somente level","Nada"],answer:0},
{text:"Pergunta 10: qual é o total obrigatório de questões?",options:["6","8","10","12"],answer:2}
]}];
function readJSON(key){try{return JSON.parse(localStorage.getItem(key)||"null")}catch{return null}}
function loadDatabase(){
 const stored=readJSON(STORE);
 // Compatibilidade com a chave usada por versões mais antigas do protótipo.
 const legacy=readJSON("rng_provas");
 const data=stored||legacy||{};
 return {
   users:Array.isArray(data.users)?data.users:[],
   exams:Array.isArray(data.exams)&&data.exams.length?data.exams:seed,
   results:Array.isArray(data.results)?data.results:[]
 };
}
let db=loadDatabase(),current=readJSON(SESSION),currentExam=null,answers=[],qIndex=0,userRefreshTimer=null,examRefreshTimer=null;
function save(){localStorage.setItem(STORE,JSON.stringify(db))}
function normalizeRole(r){const role=String(r||"membro").toLowerCase();return ROLES.includes(role)?role:"membro"}
function roleLabel(r){return normalizeRole(r).toUpperCase()}
function isOwner(){return current&&normalizeRole(current.role)==="dono"}
function isTrainer(){return current&&["treinador","dono"].includes(normalizeRole(current.role))}
function normalizeUsers(){
 let changed=false;
 db.users.forEach(u=>{
   if(!u.id){u.id=crypto.randomUUID();changed=true}
   if(!u.name){u.name="Usuário sem nome";changed=true}
   if(!u.email){u.email=`sem-email-${u.id}@local`;changed=true}
   if(!u.createdAt){u.createdAt=new Date().toISOString();changed=true}
   if(!Number.isFinite(Number(u.loginCount))) {u.loginCount=0;changed=true}
   if(u.lastLogin===undefined){u.lastLogin=null;changed=true}
   const role=normalizeRole(u.role);if(u.role!==role){u.role=role;changed=true}
   if(!u.level){u.level=1;changed=true}
 });
 if(changed)save();
}
function refreshCurrent(){
 if(!current)return;
 const user=db.users.find(u=>u.id===current.id)||db.users.find(u=>String(u.email||"").toLowerCase()===String(current.email||"").toLowerCase());
 if(!user){current=null;localStorage.removeItem(SESSION);return}
 current={...user};localStorage.setItem(SESSION,JSON.stringify(current));
}
async function api(path,method="GET",data){
 const options={method,credentials:"same-origin",headers:{"Content-Type":"application/json"}};if(data)options.body=JSON.stringify(data);
 const response=await fetch(API+path,options);const result=await response.json();if(!response.ok)throw new Error(result.error||"Não foi possível acessar o banco de dados.");return result;
}
async function importLocalUsers(){
 // Migra contas desta versão local para o banco na primeira abertura pelo servidor.
 const legacyUsers=db.users.map(u=>({...u,pass:u.pass||u.password||u.senha})).filter(u=>u.name&&u.email&&u.pass);
 await api("/users/import","POST",{users:legacyUsers});
}
async function importLocalExams(){
 if(isTrainer())await api("/exams/import","POST",{exams:db.exams,results:db.results});
}
async function refreshExamsFromServer(render=true){
 const {exams,results}=await api("/exams");db.exams=exams;db.results=results;save();
 if(render&&current){renderExams();if(isTrainer()){renderAdmin();renderAllResults()}}
}
function syncUser(user){
 const i=db.users.findIndex(u=>u.id===user.id||String(u.email||"").toLowerCase()===String(user.email||"").toLowerCase());
 if(i>=0)db.users[i]={...db.users[i],...user};else db.users.push(user);
 save();current={...user};localStorage.setItem(SESSION,JSON.stringify(current));
}
async function restoreSession(){
 const {user}=await api("/auth/me");syncUser(user);
}
async function init(){
 normalizeUsers();bind();setupVisualEffects();
 try{await importLocalUsers()}catch{console.warn("Banco indisponível. Inicie o servidor para usar cadastros centralizados.")}
 try{await restoreSession()}catch{current=null;localStorage.removeItem(SESSION)}
 if(current){try{await importLocalExams();await refreshExamsFromServer(false)}catch{console.warn("Não foi possível sincronizar as provas agora.")}}
 current?showApp():showAuth()
}
function bind(){
 document.querySelectorAll(".tab").forEach(b=>b.onclick=()=>switchTab(b.dataset.tab));
 $("loginForm").onsubmit=e=>{e.preventDefault();login()};$("registerForm").onsubmit=e=>{e.preventDefault();register()};
 $("recoveryForm").onsubmit=e=>{e.preventDefault();requestPasswordReset()};$("confirmRecoveryBtn").onclick=confirmPasswordReset;
 $("logoutBtn").onclick=logout;$("backBtn").onclick=hideExam;$("prevBtn").onclick=()=>{if(qIndex){saveAnswer();qIndex--;renderQuestion()}};
 $("nextBtn").onclick=()=>{if(saveAnswer(true)){qIndex++;renderQuestion()}};$("finishBtn").onclick=finishExam;
 $("examForm").onsubmit=e=>{e.preventDefault();createExam()};$("promotionForm").onsubmit=e=>{e.preventDefault();promote()};$("resetPasswordBtn").onclick=resetMemberPassword;
 $("editExamForm").onsubmit=e=>{e.preventDefault();saveEditedExam()};$("cancelEditBtn").onclick=()=>cancelEdit();
}
function setupVisualEffects(){
 const glow=$("mouseGlow"),reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches,canHover=window.matchMedia("(hover: hover) and (pointer: fine)").matches;
 if(reduced||!canHover){glow?.remove();return}
 let lastSpark=0;
 window.addEventListener("pointermove",event=>{glow.style.left=`${event.clientX}px`;glow.style.top=`${event.clientY}px`;const now=performance.now();if(now-lastSpark<42)return;lastSpark=now;const spark=document.createElement("i");spark.className="mouse-spark";spark.style.left=`${event.clientX}px`;spark.style.top=`${event.clientY}px`;spark.style.setProperty("--spark-x",`${(Math.random()-.5)*42}px`);spark.style.setProperty("--spark-y",`${(Math.random()-.5)*42}px`);document.body.appendChild(spark);spark.addEventListener("animationend",()=>spark.remove(),{once:true})});
 window.addEventListener("pointerdown",event=>{const ripple=document.createElement("i");ripple.className="mouse-ripple";ripple.style.left=`${event.clientX}px`;ripple.style.top=`${event.clientY}px`;document.body.appendChild(ripple);ripple.addEventListener("animationend",()=>ripple.remove(),{once:true})});
}
function switchTab(t){document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("active",x.dataset.tab===t));$("loginForm").classList.toggle("hidden",t!=="login");$("registerForm").classList.toggle("hidden",t!=="register");$("recoveryForm").classList.toggle("hidden",t!=="recovery");const card=document.querySelector(".auth-card");card.classList.remove("tab-swap");requestAnimationFrame(()=>card.classList.add("tab-swap"))}
async function register(){
 const name=$("regName").value.trim(),email=$("regEmail").value.trim().toLowerCase(),pass=$("regPass").value;
 try{const {user}=await api("/auth/register","POST",{name,email,pass});syncUser(user);await refreshExamsFromServer(false);$("registerForm").reset();msg("registerMsg","");showApp()}catch(e){msg("registerMsg",e.message)}
}
async function login(){
 const login=$("loginUser").value.trim(),pass=$("loginPass").value;
 try{const {user}=await api("/auth/login","POST",{login,pass});syncUser(user);await importLocalExams();await refreshExamsFromServer(false);$("loginForm").reset();msg("loginMsg","");showApp()}catch(e){msg("loginMsg",e.message)}
}
async function requestPasswordReset(){
 const email=$("recoveryEmail").value.trim().toLowerCase();
 try{const result=await api("/auth/password-reset/request","POST",{email});$("recoveryConfirmFields").classList.remove("hidden");msg("recoveryMsg",result.message||"Código enviado. Verifique seu Gmail.");$("recoveryCode").focus()}catch(e){msg("recoveryMsg",e.message)}
}
async function confirmPasswordReset(){
 const email=$("recoveryEmail").value.trim().toLowerCase(),code=$("recoveryCode").value.trim(),newPass=$("recoveryPass").value;
 try{const result=await api("/auth/password-reset/confirm","POST",{email,code,newPass});$("recoveryForm").reset();$("recoveryConfirmFields").classList.add("hidden");switchTab("login");$("loginUser").value=email;msg("loginMsg",result.message||"Senha alterada. Faça login.")}catch(e){msg("recoveryMsg",e.message)}
}
async function logout(){try{await api("/auth/logout","POST")}catch{}current=null;localStorage.removeItem(SESSION);showAuth()}
function msg(id,t){$(id).textContent=t}
function stopMemberRefresh(){if(userRefreshTimer){clearInterval(userRefreshTimer);userRefreshTimer=null}}
function startMemberRefresh(){if(userRefreshTimer)return;userRefreshTimer=setInterval(()=>{if(isTrainer())renderUsers()},15000)}
function stopExamRefresh(){if(examRefreshTimer){clearInterval(examRefreshTimer);examRefreshTimer=null}}
function startExamRefresh(){if(examRefreshTimer)return;examRefreshTimer=setInterval(()=>{refreshExamsFromServer().catch(()=>{})},15000)}
function showAuth(){stopMemberRefresh();stopExamRefresh();$("authView").classList.remove("hidden");$("appView").classList.add("hidden");$("logoutBtn").classList.add("hidden")}
function showApp(){$("authView").classList.add("hidden");$("appView").classList.remove("hidden");$("logoutBtn").classList.remove("hidden");$("sessionInfo").textContent=current.name;$("welcome").textContent=`Olá, ${current.name}`;$("roleValue").textContent=normalizeRole(current.role).toUpperCase();$("levelValue").textContent=current.level;renderExams();$("staffPanel").classList.toggle("hidden",!isTrainer());$("promotionPanel").classList.toggle("hidden",!isTrainer());if(isTrainer()){renderAdmin();renderQuestionBuilder("questionBuilder",Array.from({length:10},(_,i)=>defaultQuestion(i+1)));$("resultsPanel").classList.remove("hidden");$("passwordResetField").classList.toggle("hidden",!isOwner());$("resetPasswordBtn").classList.toggle("hidden",!isOwner());renderAllResults();renderUsers();startMemberRefresh()}else{$("resultsPanel").classList.add("hidden");stopMemberRefresh()}startExamRefresh()}
window.addEventListener("focus",()=>{if(isTrainer())renderUsers();if(current)refreshExamsFromServer().catch(()=>{})});
function hasCompleted(examId){
 return !!db.results.find(r=>r.userId===current.id&&r.examId===examId);
}
function renderExams(){
 let list=db.exams.filter(e=>e.published!==false&&(isTrainer()||Number(current.level||1)>=Number(e.level||1)));
 $("examList").innerHTML=list.length?list.map(e=>{
   const done=hasCompleted(e.id);
   return `<article class="exam-card"><h4>${esc(e.title)}</h4>
   <p>Level ${e.level} · 10 questões · ${e.points} pts/acerto</p>
   ${done?`<span class="exam-status">✓ Já realizada</span><button class="ghost" disabled>Prova concluída</button>`:`<button class="primary" onclick="startExam('${e.id}')">Iniciar prova</button>`}
   </article>`;
 }).join(""):"<p>Nenhuma prova publicada.";
}
function startExam(id){
 currentExam=db.exams.find(e=>e.id===id);
 if(!currentExam)return;
 if(!isTrainer()&&Number(current.level||1)<Number(currentExam.level||1)){
   alert("Seu level ainda não libera esta prova.");currentExam=null;return;
 }
 if(hasCompleted(currentExam.id)){
   alert("Você já realizou esta prova. Só um Treinador ou Dono pode permitir uma nova tentativa.");
   return;
 }
 qIndex=0;answers=[];
 $("memberPanel").classList.add("hidden");$("staffPanel").classList.add("hidden");$("promotionPanel").classList.add("hidden");$("resultPanel").classList.add("hidden");
 $("examPanel").classList.remove("hidden");$("examTitle").textContent=currentExam.title;$("examLevel").textContent="LEVEL "+currentExam.level;renderQuestion();
}
function renderQuestion(){let q=currentExam.questions[qIndex];$("questionArea").innerHTML=`<div class="question"><strong>${qIndex+1}.</strong> ${esc(q.text)}</div><div class="options">${q.options.map((o,i)=>`<label class="option"><input type="radio" name="opt" value="${i}" ${answers[qIndex]===i?"checked":""}>${esc(o)}</label>`).join("")}</div>`;$("progress").textContent=`${qIndex+1} / ${currentExam.questions.length}`;$("prevBtn").classList.toggle("hidden",qIndex===0);$("nextBtn").classList.toggle("hidden",qIndex===currentExam.questions.length-1);$("finishBtn").classList.toggle("hidden",qIndex!==currentExam.questions.length-1)}
function saveAnswer(required=false){let r=document.querySelector('input[name="opt"]:checked');if(!r){if(required)alert("Selecione uma alternativa antes de continuar.");return false}answers[qIndex]=Number(r.value);return true}
async function finishExam(){
 if(!currentExam||hasCompleted(currentExam.id)){
   alert("Esta prova já foi realizada por este membro.");
   return;
 }
 if(!saveAnswer(true))return;
 let result;
 try{({result}=await api(`/exams/${encodeURIComponent(currentExam.id)}/grade`,"POST",{answers}))}catch(e){alert(e.message);return}
 db.results=db.results.filter(r=>!(r.userId===current.id&&r.examId===currentExam.id));db.results.push(result);save();
 $("examPanel").classList.add("hidden");$("resultPanel").classList.remove("hidden");
 $("resultPanel").innerHTML=`<p class="eyebrow">RESULTADO</p><h3>${esc(currentExam.title)}</h3><div class="score">${result.score} pontos</div>
 <div class="result-grid"><div class="stat">Acertos<br><strong>${result.correct}</strong></div><div class="stat">Erros<br><strong>${result.errors}</strong></div><div class="stat">Questões<br><strong>${currentExam.questions.length}</strong></div><div class="stat">Level<br><strong>${currentExam.level}</strong></div></div>
 <div class="result-note">✓ Esta prova foi registrada como concluída. Você não poderá refazê-la, a menos que um Treinador ou Dono libere uma nova tentativa.</div><br><button class="primary" onclick="backHome()">Voltar às provas</button>`;
}
function backHome(){$("resultPanel").classList.add("hidden");$("memberPanel").classList.remove("hidden");showApp()}
function hideExam(){$("examPanel").classList.add("hidden");backHome()}
function defaultQuestion(n){return {number:n,text:"",options:["","","",""],answer:0}}
function questionDataFromBuilder(containerId){
 const boxes=[...document.querySelectorAll(`#${containerId} .builder-question`)];
 if(boxes.length!==10)throw 1;
 return boxes.map((box,i)=>{
   const text=box.querySelector(".q-text").value.trim();
   const opts=[...box.querySelectorAll(".choice-text")].map(x=>x.value.trim());
   const selected=box.querySelector('input[type="radio"]:checked');
   if(!text||opts.some(x=>!x)||!selected)throw 1;
   return {number:i+1,text,options:opts,answer:Number(selected.value)};
 });
}
function renderQuestionBuilder(containerId,questions){
 const qs=questions&&questions.length===10?questions:Array.from({length:10},(_,i)=>defaultQuestion(i+1));
 $(containerId).innerHTML=qs.map((q,i)=>`
 <div class="builder-question">
   <h4>Questão ${i+1}</h4>
   <label>Enunciado<input class="q-text" value="${esc(q.text||"")}" required></label>
   <div class="field-note">Marque abaixo a alternativa que é a resposta correta:</div>
   ${["A","B","C","D"].map((letter,j)=>`
     <label class="answer-choice">
       <input type="radio" name="${containerId}-q${i}" value="${j}" ${Number(q.answer)===j?"checked":""}>
       <span class="choice-letter">${letter}</span>
       <input class="choice-text" value="${esc((q.options||["","","",""])[j]||"")}" placeholder="Alternativa ${letter}" required>
     </label>`).join("")}
 </div>`).join("");
}
async function createExam(){
 if(!isTrainer())return;
 try{
   const qs=questionDataFromBuilder("questionBuilder");
   await api("/exams","POST",{title:$("newTitle").value.trim(),level:Number($("newLevel").value),points:Number($("newPoints").value),questions:qs});
   await refreshExamsFromServer();msg("staffMsg","Prova criada e publicada para todos os membros liberados pelo level.");
   $("examForm").reset();renderQuestionBuilder("questionBuilder",Array.from({length:10},(_,i)=>defaultQuestion(i+1)));
 }catch(e){msg("staffMsg",e?.message||"Preencha as 10 questões, as alternativas A-D e marque uma resposta correta em cada questão.")}
}
function renderAdmin(){
 $("adminExamList").innerHTML=db.exams.map(e=>{
   const results=db.results.filter(r=>r.examId===e.id);
   return `<article class="exam-card"><h4>${esc(e.title)}</h4><p>Level ${e.level} · 10 questões · ${e.points} pts/acerto · ${results.length} tentativa(s)</p>
   <div class="edit-actions"><button class="ghost" onclick="editExam('${e.id}')">Alterar prova</button><button class="ghost" onclick="deleteExam('${e.id}')">Excluir</button></div>
   <div class="field-note">Liberar nova tentativa para um membro:</div>
   <select id="retry-${e.id}"><option value="">Selecione um membro</option>${db.users.map(u=>`<option value="${u.id}">${esc(u.name)} — ${esc(u.email)}</option>`).join("")}</select>
   <button class="primary" onclick="allowRetry('${e.id}')">Permitir refazer</button>
   </article>`;
 }).join("");
}
async function allowRetry(examId){
 if(!isTrainer())return;
 const sel=$(`retry-${examId}`),userId=sel.value;
 if(!userId){alert("Selecione um membro.");return}
 try{await api(`/exams/${encodeURIComponent(examId)}/results/${encodeURIComponent(userId)}`,"DELETE");await refreshExamsFromServer();msg("staffMsg","Nova tentativa liberada para o membro selecionado.")}catch(e){msg("staffMsg",e.message)}
}
function editExam(id){
 if(!isTrainer())return;
 const e=db.exams.find(x=>x.id===id);if(!e)return;
 $("editId").value=e.id;$("editTitle").value=e.title;$("editLevel").value=e.level;$("editPoints").value=e.points;
 renderQuestionBuilder("editQuestionBuilder",e.questions);
 $("editPanel").classList.remove("hidden");
 window.scrollTo({top:$("editPanel").offsetTop-80,behavior:"smooth"});
}
function cancelEdit(){$("editPanel").classList.add("hidden")}
async function saveEditedExam(){
 if(!isTrainer())return;
 try{
   const e=db.exams.find(x=>x.id===$("editId").value);if(!e)throw 1;
   const qs=questionDataFromBuilder("editQuestionBuilder");
   await api(`/exams/${encodeURIComponent(e.id)}`,"PUT",{title:$("editTitle").value.trim(),level:Number($("editLevel").value),points:Number($("editPoints").value),questions:qs});
   await refreshExamsFromServer();cancelEdit();msg("staffMsg","Prova alterada com sucesso para todos os membros.");
 }catch(e){msg("editMsg",e?.message||"Preencha as 10 questões e marque A, B, C ou D como correta em todas elas.")}
}
async function removeExamAndResults(examId){
 if(!isTrainer())return;
 const exam=db.exams.find(x=>x.id===examId);if(!exam)return alert("Esta prova já foi removida.");
 const attempts=db.results.filter(x=>x.examId===examId).length;
 const detail=attempts===1?"1 resultado de aluno também será apagado.":`${attempts} resultados de alunos também serão apagados.`;
 if(!confirm(`Apagar a prova "${exam.title}"?\n\n${detail}\n\nEsta ação não pode ser desfeita.`))return;
 try{await api(`/exams/${encodeURIComponent(examId)}`,"DELETE");await refreshExamsFromServer();msg("staffMsg",`Prova removida com ${attempts} resultado(s) vinculado(s).`)}catch(e){msg("staffMsg",e.message)}
}
function deleteExam(id){removeExamAndResults(id)}
function renderAllResults(){
 if(!isTrainer())return;
 const rows=db.results.map(r=>({r,u:db.users.find(x=>x.id===r.userId),e:db.exams.find(x=>x.id===r.examId)}));
 if(!rows.length){$("allResults").innerHTML="<p class='hint'>Nenhum resultado registrado ainda.</p>";return}
 $("allResults").innerHTML=`<div class="result-filter"><label>Filtrar por prova<select id="resultExamFilter"><option value="">Todas as provas</option>${db.exams.map(e=>`<option value="${e.id}">${esc(e.title)}</option>`).join("")}</select></label></div><div style="overflow:auto"><table class="results-table"><thead><tr><th>Membro</th><th>Prova</th><th>Level</th><th>Acertos</th><th>Erros</th><th>Pontos</th><th>Data</th><th>Ação</th></tr></thead><tbody id="resultsBody"></tbody></table></div>`;
 $("resultExamFilter").onchange=()=>renderResultsRows($("resultExamFilter").value);renderResultsRows("");
}
function renderResultsRows(filterId){
 if(!isTrainer())return;
 const rows=db.results.map(r=>({r,u:db.users.find(x=>x.id===r.userId),e:db.exams.find(x=>x.id===r.examId)})).filter(x=>!filterId||x.r.examId===filterId).sort((a,b)=>String(b.r.date).localeCompare(String(a.r.date)));
 $("resultsBody").innerHTML=rows.map(x=>`<tr><td>${esc(x.u?.name||x.r.userName||"Usuário removido")}</td><td>${esc(x.e?.title||x.r.examTitle||"Prova removida")}</td><td>${x.e?.level??x.r.examLevel??"-"}</td><td class="result-good">${x.r.correct}</td><td class="result-bad">${x.r.errors}</td><td>${x.r.score}</td><td>${new Date(x.r.date).toLocaleString("pt-BR")}</td><td><button class="ghost danger" onclick="deleteExamWithResults('${x.r.examId}')">Apagar prova</button></td></tr>`).join("")||`<tr><td colspan="8">Nenhum resultado para este filtro.</td></tr>`;
}
function deleteExamWithResults(examId){removeExamAndResults(examId)}
async function renderUsers(){
 if(!isTrainer())return;
 let users,summary;
 try{const response=await api("/users");users=response.users;summary=response.summary;users.forEach(user=>{const i=db.users.findIndex(u=>u.id===user.id||String(u.email||"").toLowerCase()===user.email);if(i>=0)db.users[i]={...db.users[i],...user};else db.users.push(user)});save()}catch(e){msg("promotionMsg",e.message);return}
 $("promoteUser").innerHTML=users.length?users.map(u=>`<option value="${u.id}">${esc(u.name)} — ${esc(u.email)} — ${normalizeRole(u.role)}</option>`).join(""):"<option value=''>Nenhuma conta cadastrada</option>";
 $("promoteRole").innerHTML=isOwner()?`<option value="membro">Membro</option><option value="treinador">Treinador</option><option value="dono">Dono</option>`:`<option value="treinador">Treinador</option>`;
 const total=Number(summary?.total);const loggedIn=Number(summary?.loggedIn);
 $("accountCount").textContent=`${Number.isFinite(total)?total:users.length} pessoa(s) cadastrada(s) · ${Number.isFinite(loggedIn)?loggedIn:users.filter(u=>u.lastLogin).length} já fez/fizeram login`;
 $("userList").innerHTML=users.map(u=>{
   const registrationText=`Cadastro: ${new Date(u.createdAt).toLocaleString("pt-BR")}`;
   const loginText=u.lastLogin?`Último login: ${new Date(u.lastLogin).toLocaleString("pt-BR")} · ${Number(u.loginCount||0)} login(s)`:"Ainda não fez login";
   return `<div class="user-row"><div class="user-meta"><strong>${esc(u.name)}</strong><span class="user-email">${esc(u.email)}</span><span class="user-login">${registrationText} · ${loginText} · Level ${Number(u.level||1)}</span></div><b class="user-role">${normalizeRole(u.role).toUpperCase()}</b></div>`;
 }).join("");
 renderAdmin();
}
async function promote(){
 if(!isTrainer())return;
 const u=db.users.find(x=>x.id===$("promoteUser").value),r=$("promoteRole").value;if(!u)return;
 if(u.email===OWNER_EMAIL)return msg("promotionMsg","O Dono Principal não pode ter o cargo alterado.");
 if(!isOwner()&&r!=="treinador")return msg("promotionMsg","Treinador só pode dar o cargo de Treinador.");
 if(!isOwner()&&normalizeRole(u.role)==="dono")return msg("promotionMsg","Treinador não pode alterar um Dono.");
 try{const {user}=await api(`/users/${encodeURIComponent(u.id)}/role`,"PUT",{role:r});Object.assign(u,user);save();if(current.id===user.id)syncUser(user);await renderUsers();msg("promotionMsg",`Cargo de ${u.name} alterado para ${roleLabel(user.role)}.`)}catch(e){msg("promotionMsg",e.message)}
}
async function resetMemberPassword(){
 if(!isOwner())return;
 const u=db.users.find(x=>x.id===$("promoteUser").value),newPass=$("resetPass").value;
 if(!u)return msg("promotionMsg","Selecione a pessoa que precisa recuperar o acesso.");
 if(newPass.length<4)return msg("promotionMsg","Defina uma senha temporária com pelo menos 4 caracteres.");
 if(!confirm(`Redefinir a senha de ${u.name}? A pessoa precisará entrar com a nova senha.`))return;
 try{const {user}=await api(`/users/${encodeURIComponent(u.id)}/password`,"PUT",{newPass});$("resetPass").value="";if(current.id===user.id)syncUser(user);msg("promotionMsg",`Senha de ${u.name} redefinida. Informe a nova senha temporária para a pessoa.`)}catch(e){msg("promotionMsg",e.message)}
}
function esc(s){return String(s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#039;"}[c]))}
init();
