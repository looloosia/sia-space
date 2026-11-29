(() => {
"use strict";
const $=id=>document.getElementById(id);
const panel=$("visitorStatsPanel"),button=$("reloadVisitorStats"),status=$("visitorStatsStatus");
const overview=$("visitorStatsOverview"),historical=$("visitorLegacySummary");
const guest={tab:$("visitorGuestTab"),panel:$("visitorGuestPanel"),summary:$("visitorStatsSummary"),list:$("visitorStatsList"),sources:$("visitorGuestSources")};
const member={tab:$("visitorMemberTab"),panel:$("visitorMemberPanel"),summary:$("visitorMemberSummary"),list:$("visitorMemberList"),sources:$("visitorMemberSources")};
if(!panel||!button||!status||!overview||!historical||Object.values(guest).some(x=>!x)||Object.values(member).some(x=>!x))return;
let generation=0;
const isAdmin=()=>Boolean(window.SIA_IDENTITY?.admin),fmt=n=>Number(n||0).toLocaleString("ko-KR");
function el(tag,cls,text){
 const e=document.createElement(tag);if(cls)e.className=cls;
 if(text!==undefined)e.textContent=String(text);return e;
}
function metric(label,count){
 const box=el("div","visitor-stat-metric");
 box.append(el("span","visitor-stat-metric-label",label),el("strong","visitor-stat-metric-value",fmt(count)));
 return box;
}
function cell(label,text){
 const box=el("div","visitor-stat-cell");
 box.append(el("span","visitor-stat-cell-label",label),el("strong","",text));
 return box;
}
function row(data,type,profiles){
 const r=el("div","visitor-stat-row"),identity=el("div","visitor-stat-identity");
 if(type==="member"){
  const profile=profiles.get(data.member_id)||{};
  identity.append(el("strong","",profile.display_name||"회원"));
  const role=profile.is_admin?"관리자":(profile.member_level?profile.member_level+"등급 회원":"회원");
  identity.append(el("span","",role+" · 계정 #"+String(data.member_id).slice(0,8)));
 }else{
  identity.append(el("strong","","익명 브라우저 #"+String(data.visitor_key).slice(0,8).toUpperCase()));
 }
 identity.append(el("span","","최초 방문 "+String(data.first_seen||"-")));
 r.append(identity,cell("방문 횟수",fmt(data.visit_sessions)+"회"),
  cell("방문 일수",fmt(data.visit_days)+"일"),cell("최근 방문",String(data.last_seen||"-")));
 const source=el("div","visitor-stat-sources");
 source.append(
  el("span","","첫 유입: "+String(data.first_source&&data.first_source!=="기록 없음"?data.first_source:"기록 없음")),
  el("span","","최근 유입: "+String(data.last_source&&data.last_source!=="기록 없음"?data.last_source:"기록 없음"))
 );
 r.append(source);
 return r;
}
function selectTab(name){
 for(const [key,t] of Object.entries({guest,member})){
  const active=key===name;
  t.panel.hidden=!active;t.tab.classList.toggle("active",active);
  t.tab.setAttribute("aria-selected",String(active));
  t.tab.tabIndex=active?0:-1;
 }
}
function clear(){
 generation++;button.disabled=false;
 for(const t of [guest,member]){t.summary.replaceChildren();t.list.replaceChildren();t.sources.replaceChildren();}
 overview.replaceChildren();
 historical.textContent="관리자 로그인 후 확인할 수 있습니다.";
 status.textContent="관리자 로그인 후 확인할 수 있습니다.";
}
function renderSources(target,items,type){
 const rows=items.filter(row=>row.visitor_type===type).sort((a,b)=>Number(b.visits)-Number(a.visits));
 target.replaceChildren();
 if(!rows.length){
  target.append(el("p","visitor-stats-empty","아직 유입 경로가 기록되지 않았습니다. 새 방문부터 집계됩니다."));
  return;
 }
 const max=Math.max(1,Number(rows[0].visits||1));
 for(const row of rows){
  const item=el("div","visitor-source-row");
  const title=el("div","visitor-source-label");
  title.append(el("span","",row.source_label||"직접 방문·출처 불명"),
   el("strong","",fmt(row.visits)+"회"));
  const track=el("div","visitor-source-track");
  const fill=el("div","visitor-source-fill");
  fill.style.width=Math.max(2,Math.min(100,Number(row.visits||0)/max*100)).toFixed(1)+"%";
  track.append(fill);item.append(title,track);target.append(item);
 }
}

function renderGroup(target,rows,profiles,label){
 const days=rows.reduce((sum,r)=>sum+Number(r.visit_days||0),0);
 const visits=rows.reduce((sum,r)=>sum+Number(r.visit_sessions||0),0);
 target.summary.replaceChildren(metric(label,rows.length),metric("방문 일수 합계",days),metric("방문 횟수 합계",visits));
 target.list.replaceChildren();
 if(!rows.length)target.list.append(el("p","visitor-stats-empty","해당 유형의 새 방문 기록이 아직 없습니다."));
 else for(const record of rows)target.list.append(row(record,target===member?"member":"guest",profiles));
}
async function refresh(){
 if(!isAdmin()){clear();return;}
 const client=window.SIA_SUPABASE;
 if(!client){status.textContent="서버 연결이 없어 통계를 조회할 수 없습니다.";return;}
 const id=++generation;button.disabled=true;
 status.textContent="회원·비회원 방문 통계를 확인하는 중입니다…";
 try{
  const [members,guests,profiles,legacy,referrers]=await Promise.all([
   client.from("site_member_visit_stats")
    .select("member_id,first_seen,last_seen,visit_days,visit_sessions,first_source,last_source,updated_at")
    .order("updated_at",{ascending:false}).limit(200),
   client.from("site_visitor_stats")
    .select("visitor_key,first_seen,last_seen,visit_days,visit_sessions,first_source,last_source,guest_confirmed,updated_at")
    .order("updated_at",{ascending:false}).limit(200),
   client.from("member_profiles").select("id,display_name,member_level,is_admin").limit(500),
   client.from("site_visit_legacy_summary")
    .select("first_day,last_day,unclassified_daily_visits").eq("id",1).maybeSingle(),
   client.from("site_visit_source_summary")
    .select("visitor_type,source_label,visits").order("visits",{ascending:false}).limit(100)
  ]);
  if(id!==generation||!isAdmin())return;
  if(members.error)throw Error("회원 통계: "+members.error.message);
  if(guests.error)throw Error("비회원 통계: "+guests.error.message);
  const membersAll=members.data||[],guestAll=guests.data||[];
  const verifiedGuests=guestAll.filter(x=>x.guest_confirmed===true);
  const unknown=guestAll.length-verifiedGuests.length;
  const names=new Map((profiles.data||[]).map(x=>[x.id,x]));
  overview.replaceChildren(metric("회원 방문 계정",membersAll.length),metric("비회원 방문 브라우저",verifiedGuests.length));
  renderGroup(member,membersAll,names,"로그인 회원");
  renderGroup(guest,verifiedGuests,names,"익명 브라우저");
  if(referrers.error){
   guest.sources.replaceChildren(el("p","visitor-stats-empty","유입 경로 통계를 불러오지 못했습니다."));
   member.sources.replaceChildren(el("p","visitor-stats-empty","유입 경로 통계를 불러오지 못했습니다."));
   console.warn("SIA SPACE referral summary error",referrers.error);
  }else{
   const referralRows=Array.isArray(referrers.data)?referrers.data:[];
   renderSources(guest.sources,referralRows,"guest");
   renderSources(member.sources,referralRows,"member");
  }
  historical.replaceChildren(
   el("strong","","과거 방문 기록 (로그인 여부 미분류)"),
   el("p","","기존 "+fmt(legacy.data?.unclassified_daily_visits||0)+"건 ("+
    String(legacy.data?.first_day||"-")+" ~ "+String(legacy.data?.last_day||"-")+
    ")은 당시 로그인 상태를 수집하지 않아 회원·비회원으로 분리할 수 없습니다."),
   el("p","",unknown?"기존 방식으로 연결된 브라우저 "+fmt(unknown)+"개도 회원 여부가 확인되지 않아 별도 보관합니다.":"기존 브라우저가 다시 방문하면 일부 과거 방문 날짜를 연결할 수 있습니다."),
   el("p","","과거 기록과 신규 방문 통계는 중복될 수 있으므로 단순 합산하지 않습니다.")
  );
  status.textContent="갱신 완료 · 회원 "+fmt(membersAll.length)+"계정 · 비회원 "+
   fmt(verifiedGuests.length)+"브라우저 (최근 각 200건까지)";
 }catch(error){
  if(id!==generation)return;
  status.textContent="통계 조회 실패: "+String(error.message||error)+" · 관리자 계정을 확인하고 다시 시도해 주세요.";
  console.warn("SIA SPACE visitor dashboard error",error);
 }finally{if(id===generation)button.disabled=false;}
}
guest.tab.addEventListener("click",()=>selectTab("guest"));
member.tab.addEventListener("click",()=>selectTab("member"));
button.addEventListener("click",refresh);
document.addEventListener("sia:auth",refresh);
document.addEventListener("sia:visitor-counted",()=>{if(isAdmin())void refresh();});
selectTab("guest");
if(isAdmin())refresh();
window.SIA_VISITOR_ADMIN={refresh,selectTab};
})();