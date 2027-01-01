import {getUserFromRequest} from "@/lib/supabase/server"
import {collection} from "@/lib/mobile-read"

export const runtime="nodejs"
export const dynamic="force-dynamic"
const reply=(body:unknown,status:number)=>Response.json(body,{status,headers:{
  "Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff"}})

export async function GET(req:Request,{params}:{params:{path:string[]}}){
  const [route,id,kind]=params.path
  if(params.path.length!==3||route!=="plants"||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(id)||
    (kind!=="history"&&kind!=="photos"))return reply({error:"unknown_route"},404)
  const token=req.headers.get("authorization")??""
  if(!/^Bearer \S+$/i.test(token))return reply({error:"unauthorized"},401)
  try{
    const user=await getUserFromRequest(req)
    if(!user)return reply({error:"unauthorized"},401)
    const page=await collection(token,user.id,id,kind,new URL(req.url).searchParams)
    return reply(page.body,page.status)
  }catch{return reply({error:"unavailable"},503)}
}
