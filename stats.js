(() => {
"use strict";
const header = document.getElementById("siteViewCountTop");
const footer = document.getElementById("siteViewCountFooter");
const config = window.SIA_CONFIG || {};

function render(message, detail = "") {
  if (header) {
    header.textContent = message;
    header.title = detail || "동일 브라우저에서는 하루 한 번 집계합니다.";
  }
  if (footer) {
    footer.textContent = message;
    footer.title = detail || "같은 브라우저에서 하루 한 번 집계되는 참고용 조회수입니다.";
  }
}

function visitorId() {
  const storageKey = "sia-space-visitor-id-v1";
  try {
    let value = localStorage.getItem(storageKey);
    if (value && /^[\da-f-]{36}$/i.test(value)) return value;
    value = crypto.randomUUID();
    localStorage.setItem(storageKey, value);
    return value;
  } catch {
    return crypto.randomUUID();
  }
}



// Record a source at domain level only; no URL paths or search queries.
function referralInfo(){
 let referrerHost="";
 try{
  const url=new URL(document.referrer);
  if(url.protocol==="https:"||url.protocol==="http:"){
   const host=url.hostname.toLowerCase().replace(/^www\./,"");
   if(host!==location.hostname.toLowerCase().replace(/^www\./,""))referrerHost=host.slice(0,100);
  }
 }catch{}
 let utmSource="";
 try{
  utmSource=(new URLSearchParams(location.search).get("utm_source")||"")
   .trim().toLowerCase().slice(0,45);
 }catch{}
 return {referrerHost,utmSource};
}

const sentModes=new Set();
let recording=false;
let retryNeeded=false;
async function countVisit(allowUnknown=false) {
 if(recording)return;
 if(!config.supabaseUrl || !config.supabasePublishableKey){
  render("조회수 준비 중");return;
 }
 const identity=window.SIA_IDENTITY;
 if(!identity&&!allowUnknown)return; // Avoid mislabeling slow auth as guest.
 const mode=!identity?"unknown":identity.user?.id?"member":"guest";
 const key=mode==="member" ? "member:"+identity.user.id : mode;
 if(sentModes.has(key))return;
 const auth=window.SIA_SUPABASE?.auth;
 let token="";
 if(mode==="member"){
  try{
   const {data,error}=await auth.getSession();
   if(error || !data.session?.access_token){
    console.warn("Member visit tracking skipped: session token unavailable.");
    retryNeeded=true;return;
   }
   token=data.session.access_token;
  }catch(error){
   console.warn("Member visit tracking session error:",error);
   retryNeeded=true;return;
  }
 }
 if(recording)return;
 recording=true;
 const controller=new AbortController();
 const timer=setTimeout(()=>controller.abort(),12000);
 try{
  const response=await fetch(config.supabaseUrl.replace(/\/$/,"")+"/functions/v1/site-visits",{
   method:"POST",
   headers:{
    "content-type":"application/json",
    "apikey":config.supabasePublishableKey,
    ...(token?{authorization:"Bearer "+token}:{})
   },
   body:JSON.stringify({visitorId:visitorId(),visitMode:mode,...referralInfo()}),
   signal:controller.signal
  });
  if(!response.ok)throw Error("HTTP "+response.status);
  const result=await response.json();
  if(!Number.isSafeInteger(result.total)||!Number.isSafeInteger(result.today)){
   throw Error("잘못된 조회수 응답");
  }
  sentModes.add(key);
  retryNeeded=false;
  const total=result.total.toLocaleString("ko-KR");
  const today=result.today.toLocaleString("ko-KR");
  render("누적 조회수 "+total,"오늘 "+today+"회 · 같은 브라우저 하루 한 번 집계");
  if(footer)footer.textContent="누적 조회수 "+total+" · 오늘 "+today;
  document.dispatchEvent(new Event("sia:visitor-counted"));
 }catch(error){
  retryNeeded=true;
  render("조회수 일시 중단","조회수 서버에 연결할 수 없습니다.");
  console.warn("SIA SPACE 조회수 오류:",error);
 }finally{
  recording=false;clearTimeout(timer);
 }
}

document.addEventListener("sia:auth",()=>{void countVisit();});
window.addEventListener("focus",()=>{
 if(retryNeeded&&window.SIA_IDENTITY)void countVisit();
});
if(window.SIA_IDENTITY)void countVisit();
// If authentication is unavailable, preserve the public counter without
// guessing that the visitor is signed out. These requests remain unclassified.
setTimeout(()=>{if(!window.SIA_IDENTITY)void countVisit(true);},7000);
})();