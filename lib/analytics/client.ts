"use client"
import {supabase} from "@/lib/supabase/client"
const live=process.env.NEXT_PUBLIC_ANALYTICS_PREVIEW==="1"
const key="my-plants:analytics:v2"
export function optIn(owner:string|null){
  try{
    if(!owner||sessionStorage.getItem(key)!==owner)sessionStorage.removeItem(key+":last")
    if(owner)sessionStorage.setItem(key,owner)
    else sessionStorage.removeItem(key)
  }catch{}
}
function allowed(owner?:string|null){
  try{return !!(live&&owner&&sessionStorage.getItem(key)===owner)}catch{return false}
}
export function flow(owner?:string|null){
  return allowed(owner)?crypto.randomUUID():null
}
export function track(owner:string|null|undefined,name:string,flowId:string|null,props:Record<string,unknown>={},savedId?:string){
  if(!allowed(owner)||!supabase)return
  try{
    const client=supabase
    const last=Number(sessionStorage.getItem(key+":last"))
    sessionStorage.setItem(key+":last",String(Date.now()))
    if(!last||Date.now()-last>=1800000)track(owner,"session_started",null)
    const body=JSON.stringify({name,flowId,platform:"web",eventId:crypto.randomUUID(),at:new Date().toISOString(),props,savedId})
    void client.auth.getSession().then(({data})=>{
      if(!data.session||data.session.user.id!==owner||!allowed(owner))return
      return fetch("/api/analytics/events",{method:"POST",headers:{Authorization:"Bearer "+data.session.access_token,
        "Content-Type":"application/json"},body,keepalive:true,redirect:"error"})
    }).catch(()=>{})
  }catch{}
}
