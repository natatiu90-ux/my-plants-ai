// Reversible offline migration for an owner-scoped export of mobile State[].
// Run with node --import ./tests/register-hooks.mjs scripts/mobile-staging/care-migration.mjs up input.json new.json 2027-01-01T10:00:00Z
// Never connect to shared SQL or upload a user export to Git.
import {readFileSync,writeFileSync} from "node:fs"
import {pathToFileURL} from "node:url"
import {createHash} from "node:crypto"
import {legacyTest} from "../../lib/mobile/cohort.ts"
import {calendar,detail} from "../../lib/mobile/care.ts"
import {soilView} from "../../lib/mobile/policy.ts"
import {toDateKey} from "../../lib/date-format.ts"
const digest=value=>createHash("sha256").update(JSON.stringify(value)).digest("hex")
export function up(rows,at){
  if(!Array.isArray(rows)||new Set(rows.map(s=>s.plant.id)).size!==rows.length)throw Error("Expected unique plants")
  const data=rows.map(s=>{
    if(!s.plant.id||!Array.isArray(s.events)||!Array.isArray(s.analyses))throw Error("Invalid snapshot")
    const {card}=detail(s,at)
    const day=toDateKey(calendar(at,s.zone))
    const {plant,resolutions}=soilView(s,day)
    const before={plant:s.plant,resolutions:s.resolutions,followUps:s.followUps}
    const next={...s,plant,resolutions}
    if(card.recoveryPhase==="archived"){
      next.followUps=s.followUps.map(f=>f.taskType==="add_photo"&&["scheduled","due"].includes(f.status)&&
        ["after_repotting","after_pruning","recovery_monitoring"].includes(f.reason)?{...f,status:"skipped"}:f)
    }
    const last=detail(s,at).lastSoilCheck
    if(last&&!next.events.some(e=>e.type==="soil_checked"&&e.date===last.date)){
      // Preserve readings without corresponding events. Never invent history.
      next.plant={...plant,lastSoilCheckedAt:s.plant.lastSoilCheckedAt,lastSoilResult:s.plant.lastSoilResult}
    }
    return {group:legacyTest(s.plant.id)?"qa":"personal",before,next}
  })
  const payload={version:1,asOf:at.toISOString(),data}
  return {...payload,checksum:digest(payload)}
}
export function down(bundle){
  const {checksum,...payload}=bundle
  if(payload.version!==1||digest(payload)!==checksum)throw Error("Snapshot has changed. Refusing rollback.")
  return payload.data.map(({before,next})=>({...next,...before}))
}
if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url){
  const [mode,input,output,instant]=process.argv.slice(2)
  if(!['up','down'].includes(mode)||!input||!output)throw Error("Expected up or down and two file names")
  const source=JSON.parse(readFileSync(input,"utf8"))
  const result=mode==='up'?up(source,instant?new Date(instant):new Date()):down(source)
  writeFileSync(output,JSON.stringify(result),{flag:'wx',mode:0o600})
}
