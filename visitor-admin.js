(() => {
"use strict";
const $ = id => document.getElementById(id);
const panel = $("visitorStatsPanel");
const button = $("reloadVisitorStats");
const status = $("visitorStatsStatus");
const summary = $("visitorStatsSummary");
const list = $("visitorStatsList");
if(!panel || !button || !status || !summary || !list)return;

let generation=0;
function tag(name,css,text){
 const el=document.createElement(name);
 if(css)el.className=css;
 if(text!==undefined)el.textContent=String(text);
 return el;
}
function number(value){
 return Number(value||0).toLocaleString("ko-KR");
}
function isAdmin(){
 return Boolean(window.SIA_IDENTITY?.admin);
}
function reset(){
 generation++;
 list.replaceChildren();
 summary.replaceChildren();
 status.textContent="관리자 로그인 후 확인할 수 있습니다.";
}
function metric(title,value){
 const box=tag("div","visitor-stat-metric");
 box.append(tag("span","visitor-stat-metric-label",title));
 box.append(tag("strong","visitor-stat-metric-value",number(value)));
 return box;
}
function visitorRow(record){
 const card=tag("div","visitor-stat-row");
 const first=tag("div","visitor-stat-identity");
 const identifier=tag("strong","","익명 브라우저 #"+String(record.visitor_key||"").slice(0,8).toUpperCase());
 first.append(identifier);
 first.append(tag("span","","처음 방문: "+String(record.first_seen||"-")));
 const sessions=tag("div","visitor-stat-cell");
 sessions.append(tag("span","visitor-stat-cell-label","방문 횟수"));
 sessions.append(tag("strong","",number(record.visit_sessions)+"회"));
 const days=tag("div","visitor-stat-cell");
 days.append(tag("span","visitor-stat-cell-label","방문 일수"));
 days.append(tag("strong","",number(record.visit_days)+"일"));
 const latest=tag("div","visitor-stat-cell");
 latest.append(tag("span","visitor-stat-cell-label","최근 방문"));
 latest.append(tag("strong","",String(record.last_seen||"-")));
 card.append(first,sessions,days,latest);
 return card;
}
async function refresh(){
 if(!isAdmin()){
  reset();
  return;
 }
 const client=window.SIA_SUPABASE;
 if(!client){
  status.textContent="방문자 통계를 불러오려면 Supabase 연결이 필요합니다.";
  return;
 }
 const ticket=++generation;
 button.disabled=true;
 status.textContent="익명 방문자 통계를 조회하는 중입니다…";
 try{
  // The database allows SELECT only if this session is a site administrator.
  const {data,error}=await client.from("site_visitor_stats")
   .select("visitor_key,first_seen,last_seen,visit_days,visit_sessions,updated_at")
   .order("updated_at",{ascending:false}).limit(200);
  if(ticket!==generation||!isAdmin())return;
  if(error)throw error;
  const rows=Array.isArray(data)?data:[];
  const days=rows.reduce((sum,row)=>sum+Number(row.visit_days||0),0);
  const sessions=rows.reduce((sum,row)=>sum+Number(row.visit_sessions||0),0);
  summary.replaceChildren(
   metric("확인된 익명 브라우저",rows.length),
   metric("연결된 방문 일수",days),
   metric("방문 횟수 (기능 도입 후)",sessions)
  );
  list.replaceChildren();
  if(!rows.length){
   list.append(tag("p","visitor-stats-empty",
    "아직 식별된 익명 브라우저가 없습니다. 방문자가 다시 접속하면 이곳에 표시됩니다."));
  }else{
   for(const row of rows)list.append(visitorRow(row));
  }
  status.textContent="통계를 갱신했습니다. 최근 방문순으로 최대 200개 브라우저를 표시합니다.";
 }catch(error){
  if(ticket!==generation)return;
  status.textContent="통계를 불러오지 못했습니다: "+String(error.message||error);
  console.warn("Visitor admin statistics error:",error);
 }finally{
  if(ticket===generation)button.disabled=false;
 }
}
button.addEventListener("click",refresh);
document.addEventListener("sia:auth",refresh);
if(isAdmin())refresh();
window.SIA_VISITOR_ADMIN={refresh};
})();