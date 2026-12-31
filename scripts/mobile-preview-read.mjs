import {pathToFileURL} from 'node:url'
const base='https://my-plants-ai-git-preview-mobile-care-p0-wardrobe1.vercel.app/api/v1/'
export async function inspectPreview(token,request=fetch){
  if(!token||/\s/.test(token))throw Error('Missing session')
  const requireOk=(ok,label)=>{if(!ok)throw Error(label)}
  async function get(path){
    const res=await request(base+path,{method:'GET',redirect:'error',cache:'no-store',
      headers:{authorization:'Bearer '+token},signal:AbortSignal.timeout(20000)})
    requireOk(res.status===200,'HTTP '+res.status)
    requireOk(res.headers.get('cache-control')?.includes('no-store')&&res.headers.has('x-request-id'),'Missing response protection')
    return res.json()
  }
  const home=await get('home'),loc=await get('homes')
  requireOk(Array.isArray(home.plants)&&Array.isArray(loc.homes)&&Array.isArray(loc.rooms),'Invalid listing')
  const prefs=await get('preferences'),plan=await get('notifications')
  requireOk(plan.dryRun===true&&plan.zone===prefs.zone&&plan.enabled===prefs.enabled,'Notification mismatch')
  requireOk(prefs.enabled||(!plan.ready&&!plan.items.length),'Mute mismatch')
  let count=0,total=0
  for(const row of home.plants){
    requireOk(/^[a-f0-9-]{36}$/i.test(row.id),'Bad card id')
    const path='plants/'+row.id
    const {card}=await get(path)
    for(const field of ['id','revision','tasks','status','primaryAction','recoveryActive','nextPhoto','nextSoil','coverId']){
      requireOk(JSON.stringify(row[field])===JSON.stringify(card[field]),'Card mismatch '+field)
    }
    const gallery=await get(path+'/photos')
    requireOk((gallery.coverId??null)===card.coverId,'Cover mismatch')
    requireOk(!gallery.baselineId||gallery.photos.some(p=>p.id===gallery.baselineId),'Comparison mismatch')
    requireOk(gallery.photos.every(p=>!('path' in p)),'Storage path exposed')
    count+=Number(row.tasks.length>0)
    total+=row.tasks.length
  }
  requireOk(home.total===total&&home.count===count,'Task totals mismatch')
  return {plants:home.plants.length,tasks:total}
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  try{console.log(await inspectPreview(process.env.MOBILE_PREVIEW_ACCESS_TOKEN))}
  catch{console.error('Preview read check failed. Verify session and deployment.');process.exitCode=1}
}
