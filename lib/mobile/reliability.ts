import {randomUUID} from "node:crypto"

// Keep work bounded on accounts with many plants.
export async function batch<T,R>(rows:T[],fn:(row:T)=>Promise<R>){
  const out:R[]=[]
  for(let i=0;i<rows.length;i+=6)out.push(...await Promise.all(rows.slice(i,i+6).map(row=>fn(row))))
  return out
}

// Single flight on a warm instance. Storage uniqueness remains authoritative
// across instances. Do not retain response bodies or user tokens in a cache.
const pending=new Map<string,Promise<Response>>()
export async function once(key:string,work:()=>Promise<Response>){
  const running=pending.get(key)
  if(running)return (await running).clone()
  const next=work()
  pending.set(key,next)
  try{return await next}finally{pending.delete(key)}
}
export async function observed(req:Request,parts:string[],work:()=>Promise<Response>){
  const start=Date.now(),requestId=randomUUID()
  const write=req.method==="POST"
  const photo=write&&(parts[0]==="analyses"&&parts.length===1||parts[2]==="check-ins")
  const limit=photo?4400000:16384
  const size=Number(req.headers.get("content-length")||0)
  const reject=()=>Response.json({error:"payload_too_large"},{status:413,headers:{"Cache-Control":"private, no-store"}})
  let res:Response
  if(write&&size>limit)res=reject()
  else res=await work()
  res.headers.set("X-Request-Id",requestId)
  res.headers.set("X-Content-Type-Options","nosniff")
  res.headers.set("Cache-Control","private, no-store")
  if(res.status===503)res.headers.set("Retry-After","5")
  if(process.env.VERCEL_ENV==="preview"&&process.env.VERCEL==="1"){
    const label=parts[2]||parts[0]
    const op=["home","homes","plants","analyses","cancel","check-ins","soil-check","water","answers","photos","history","devices","notifications","preferences"].includes(label)?label:"other"
    console.info(JSON.stringify({event:"mobile_v1",op,write,status:res.status,ms:Date.now()-start,requestId}))
  }
  return res
}
